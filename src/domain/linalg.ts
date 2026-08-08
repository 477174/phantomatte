// Pure linear algebra for the compositing solve. The band matrix A is 12x4
// (K*3 rows, 4 unknowns: premult RGB + alpha). We need its Moore-Penrose
// pseudo-inverse. A has full column rank (4), so pinv = (AᵀA)⁻¹Aᵀ — a 4x4
// inverse, computed via Gauss-Jordan. Pure typed arrays; no deps.

/** Row-major dense matrix. */
export interface Mat {
  rows: number;
  cols: number;
  data: Float64Array;
}

export function mat(rows: number, cols: number, data?: Float64Array): Mat {
  return { rows, cols, data: data ?? new Float64Array(rows * cols) };
}

export function at(m: Mat, r: number, c: number): number {
  return m.data[r * m.cols + c];
}

/** C = A · B */
export function matmul(a: Mat, b: Mat): Mat {
  if (a.cols !== b.rows) throw new Error(`matmul shape ${a.rows}x${a.cols} · ${b.rows}x${b.cols}`);
  const c = mat(a.rows, b.cols);
  for (let i = 0; i < a.rows; i++) {
    for (let k = 0; k < a.cols; k++) {
      const aik = a.data[i * a.cols + k];
      if (aik === 0) continue;
      for (let j = 0; j < b.cols; j++) {
        c.data[i * b.cols + j] += aik * b.data[k * b.cols + j];
      }
    }
  }
  return c;
}

export function transpose(m: Mat): Mat {
  const t = mat(m.cols, m.rows);
  for (let i = 0; i < m.rows; i++)
    for (let j = 0; j < m.cols; j++) t.data[j * m.rows + i] = m.data[i * m.cols + j];
  return t;
}

/** Invert a small square matrix via Gauss-Jordan with partial pivoting. */
export function inverse(m: Mat): Mat {
  const n = m.rows;
  if (m.cols !== n) throw new Error("inverse: not square");
  // augmented [m | I]
  const a = new Float64Array(n * 2 * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) a[i * 2 * n + j] = m.data[i * n + j];
    a[i * 2 * n + (n + i)] = 1;
  }
  for (let col = 0; col < n; col++) {
    // pivot
    let piv = col;
    let best = Math.abs(a[col * 2 * n + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(a[r * 2 * n + col]);
      if (v > best) {
        best = v;
        piv = r;
      }
    }
    if (best < 1e-12) throw new Error("inverse: singular matrix");
    if (piv !== col) {
      for (let j = 0; j < 2 * n; j++) {
        const tmp = a[col * 2 * n + j];
        a[col * 2 * n + j] = a[piv * 2 * n + j];
        a[piv * 2 * n + j] = tmp;
      }
    }
    const pivVal = a[col * 2 * n + col];
    for (let j = 0; j < 2 * n; j++) a[col * 2 * n + j] /= pivVal;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = a[r * 2 * n + col];
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j++) a[r * 2 * n + j] -= factor * a[col * 2 * n + j];
    }
  }
  const inv = mat(n, n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) inv.data[i * n + j] = a[i * 2 * n + (n + j)];
  return inv;
}

/** Moore-Penrose pseudo-inverse for a full-column-rank matrix: (AᵀA)⁻¹Aᵀ. */
export function pinv(a: Mat): Mat {
  const at = transpose(a);
  const ata = matmul(at, a);
  try {
    return matmul(inverse(ata), at);
  } catch {
    // Rank-deficient AᵀA (e.g. degenerate all-opaque input where numpy's SVD
    // pinv would also be ill-conditioned). Add a tiny Tikhonov ridge so the app
    // never crashes; real images (with a visible background border) never hit
    // this path — the golden-fixture tests exercise the exact (ridge-free) path.
    const n = ata.rows;
    for (let i = 0; i < n; i++) ata.data[i * n + i] += 1e-8;
    return matmul(inverse(ata), at);
  }
}
