import { describe, it, expect } from "vitest";
import { mat, matmul, transpose, inverse, pinv, at } from "@/domain/linalg.ts";

describe("linalg", () => {
  it("inverts a 2x2", () => {
    const m = mat(2, 2, Float64Array.from([4, 7, 2, 6]));
    const inv = inverse(m);
    const id = matmul(m, inv);
    expect(at(id, 0, 0)).toBeCloseTo(1, 10);
    expect(at(id, 0, 1)).toBeCloseTo(0, 10);
    expect(at(id, 1, 0)).toBeCloseTo(0, 10);
    expect(at(id, 1, 1)).toBeCloseTo(1, 10);
  });

  it("pinv satisfies A·pinv·A ≈ A (overdetermined)", () => {
    // 6x2 full-column-rank
    const A = mat(6, 2, Float64Array.from([1, 0, 0, 1, 1, 1, 2, 1, 1, 3, 4, 2]));
    const p = pinv(A);
    const recon = matmul(matmul(A, p), A);
    for (let i = 0; i < A.data.length; i++) expect(recon.data[i]).toBeCloseTo(A.data[i], 8);
  });

  it("solves a known least-squares system", () => {
    // y = 2x + 1 with points -> overdetermined; recover [2,1]
    const A = mat(3, 2, Float64Array.from([0, 1, 1, 1, 2, 1]));
    const b = mat(3, 1, Float64Array.from([1, 3, 5]));
    const x = matmul(pinv(A), b);
    expect(at(x, 0, 0)).toBeCloseTo(2, 8);
    expect(at(x, 1, 0)).toBeCloseTo(1, 8);
  });

  it("throws on singular", () => {
    expect(() => inverse(mat(2, 2, Float64Array.from([1, 2, 2, 4])))).toThrow();
  });

  it("transpose", () => {
    const m = mat(2, 3, Float64Array.from([1, 2, 3, 4, 5, 6]));
    const t = transpose(m);
    expect(t.rows).toBe(3);
    expect(t.cols).toBe(2);
    expect(at(t, 0, 1)).toBe(4);
  });
});
