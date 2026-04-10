from __future__ import annotations

from pathlib import Path
import numpy as np
from PIL import Image

from .models import FitOutputs


EXPECTED_KEYS = ("light_gray", "dark_gray", "green", "pink")


def srgb_to_linear(x: np.ndarray) -> np.ndarray:
    x = x / 255.0
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def border_mask(h: int, w: int) -> np.ndarray:
    m = np.zeros((h, w), dtype=bool)
    m[: h // 8, :] = True
    m[: 7 * h // 8, : w // 10] = True
    m[: 7 * h // 8, -w // 10 :] = True
    m[-h // 8 :, :] = False
    m[-h // 4 :, -w // 6 :] = False
    return m


def make_checkerboard(h: int, w: int, size: int = 32) -> np.ndarray:
    yy, xx = np.indices((h, w))
    board = ((xx // size + yy // size) % 2).astype(np.uint8)
    c1 = np.array([230, 230, 230], dtype=np.uint8)
    c2 = np.array([185, 185, 185], dtype=np.uint8)
    return np.where(board[..., None] == 0, c1, c2)


def composite_rgba_over_bg(rgba: np.ndarray, bg_rgb: list[int] | tuple[int, int, int]) -> np.ndarray:
    rgb = rgba[..., :3].astype(np.float32) / 255.0
    a = rgba[..., 3:4].astype(np.float32) / 255.0
    bg = np.asarray(bg_rgb, dtype=np.float32).reshape(1, 1, 3) / 255.0
    out = rgb * a + bg * (1 - a)
    return (np.clip(out, 0, 1) * 255).astype(np.uint8)


def fit_from_images(
    image_paths: dict[str, Path],
    save_dir: Path,
    output_stem: str,
    save_checker_preview: bool = True,
    save_blue_preview: bool = True,
    save_fit_error_map: bool = True,
) -> FitOutputs:
    missing = [k for k in EXPECTED_KEYS if k not in image_paths]
    if missing:
        raise ValueError(f"Missing required recolor images: {missing}")

    images = []
    keys = []
    sizes = []
    for key in EXPECTED_KEYS:
        img = Image.open(image_paths[key]).convert("RGB")
        images.append(np.array(img))
        keys.append(key)
        sizes.append(img.size)

    target_w, target_h = sizes[0]
    resized = []
    for im in images:
        pil = Image.fromarray(im)
        if pil.size != (target_w, target_h):
            pil = pil.resize((target_w, target_h), Image.Resampling.LANCZOS)
        resized.append(np.array(pil))

    imgs = np.stack(resized, axis=0)
    k_count, h, w, _ = imgs.shape

    mask = border_mask(h, w)
    bg_rgb = np.array([np.median(im[mask], axis=0) for im in imgs], dtype=np.float64)

    imgs_lin = srgb_to_linear(imgs.astype(np.float64))
    bg_lin = srgb_to_linear(bg_rgb)

    rows = []
    for k in range(k_count):
        for c in range(3):
            row = np.zeros(4, dtype=np.float64)
            row[c] = 1.0
            row[3] = -bg_lin[k, c]
            rows.append(row)
    a_matrix = np.array(rows, dtype=np.float64)
    pinv = np.linalg.pinv(a_matrix)

    flat = imgs_lin.transpose(1, 2, 0, 3).reshape(-1, k_count, 3)
    y = np.empty((h * w, k_count * 3), dtype=np.float64)
    for k in range(k_count):
        for c in range(3):
            y[:, k * 3 + c] = flat[:, k, c] - bg_lin[k, c]

    x = y @ pinv.T
    c_premul = x[:, :3]
    alpha = x[:, 3]

    alpha_clipped = np.clip(alpha, 0.0, 1.0)
    eps = 1e-6
    f_rgb = np.zeros_like(c_premul)
    valid = alpha > eps
    f_rgb[valid] = c_premul[valid] / alpha[valid, None]
    f_rgb = np.clip(f_rgb, 0.0, 1.0)

    y_hat = x @ a_matrix.T
    residual = np.sqrt(np.mean((y - y_hat) ** 2, axis=1)).reshape(h, w)

    rgba = np.dstack([
        linear_to_srgb(f_rgb).reshape(h, w, 3),
        alpha_clipped.reshape(h, w, 1),
    ])
    rgba8 = (np.clip(rgba, 0, 1) * 255).astype(np.uint8)

    save_dir.mkdir(parents=True, exist_ok=True)

    rgba_path = save_dir / f"{output_stem}.png"
    alpha_path = save_dir / f"{output_stem}__alpha.png"
    checker_path = save_dir / f"{output_stem}__checker.png" if save_checker_preview else None
    blue_path = save_dir / f"{output_stem}__blue.png" if save_blue_preview else None
    fit_error_path = save_dir / f"{output_stem}__fit_error.png" if save_fit_error_map else None

    Image.fromarray(rgba8, "RGBA").save(rgba_path)
    Image.fromarray((alpha_clipped.reshape(h, w) * 255).astype(np.uint8), "L").save(alpha_path)

    if checker_path is not None:
        checker = make_checkerboard(h, w, size=32)
        rgb = rgba8[..., :3].astype(np.float32) / 255.0
        a = rgba8[..., 3:4].astype(np.float32) / 255.0
        checker_preview = rgb * a + (checker.astype(np.float32) / 255.0) * (1 - a)
        checker_preview = (np.clip(checker_preview, 0, 1) * 255).astype(np.uint8)
        Image.fromarray(checker_preview, "RGB").save(checker_path)

    if blue_path is not None:
        blue_preview = composite_rgba_over_bg(rgba8, [85, 135, 230])
        Image.fromarray(blue_preview, "RGB").save(blue_path)

    if fit_error_path is not None:
        res_norm = residual / max(float(residual.max()), 1e-9)
        Image.fromarray((res_norm * 255).astype(np.uint8), "L").save(fit_error_path)

    estimated_backgrounds = {
        key: [int(v) for v in bg_rgb[idx].tolist()]
        for idx, key in enumerate(keys)
    }

    return FitOutputs(
        rgba_path=rgba_path,
        alpha_path=alpha_path,
        checker_preview_path=checker_path,
        blue_preview_path=blue_path,
        fit_error_map_path=fit_error_path,
        estimated_backgrounds=estimated_backgrounds,
    )
