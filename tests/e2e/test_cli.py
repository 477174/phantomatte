"""H1/H2 — CLI e2e via subprocess with the fake provider."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]


def _png(path: Path):
    px = np.zeros((32, 32, 4), dtype=np.uint8)
    px[..., 0] = (np.linspace(0, 255, 32)[None, :] * np.ones((32, 1))).astype(np.uint8)
    px[..., 3] = 255
    px[8:24, 8:24, 3] = (np.linspace(60, 255, 16)[None, :] * np.ones((16, 1))).astype(np.uint8)
    Image.fromarray(px, "RGBA").save(path)


def _run(args, env_extra=None, cwd=None):
    env = dict(os.environ)
    env["PHANTOMATTE_PROVIDER"] = "fake"
    env["OPENAI_API_KEY"] = "x"
    env["GEMINI_API_KEY"] = "x"
    env["PYTHONPATH"] = str(ROOT / "src")
    if env_extra:
        env.update(env_extra)
    return subprocess.run(
        [sys.executable, "-m", "phantomatte", *args],
        capture_output=True,
        text=True,
        env=env,
        cwd=cwd or ROOT,
    )


def test_run_single_image_default_rgba(tmp_path):
    img = tmp_path / "photo.png"
    _png(img)
    before = img.read_bytes()
    r = _run(["run", str(img)])
    assert r.returncode == 0, r.stderr
    out = tmp_path / "photo_rgba.png"
    assert out.exists()
    assert Image.open(out).mode == "RGBA"
    assert img.read_bytes() == before  # input untouched


def test_run_single_image_output_override(tmp_path):
    img = tmp_path / "photo.png"
    _png(img)
    dst = tmp_path / "result.png"
    r = _run(["run", str(img), "-o", str(dst)])
    assert r.returncode == 0, r.stderr
    assert dst.exists()


def test_run_single_image_extras_flags(tmp_path):
    img = tmp_path / "photo.png"
    _png(img)
    r = _run(["run", str(img), "--alpha", "--previews", "--manifest"])
    assert r.returncode == 0, r.stderr
    assert (tmp_path / "photo_alpha.png").exists()
    assert (tmp_path / "photo_checker.png").exists()
    assert (tmp_path / "photo_blue.png").exists()
    assert (tmp_path / "photo_fit_error.png").exists()
    assert (tmp_path / "photo_manifest.json").exists()


def test_run_single_image_extras_track_output_path(tmp_path):
    """With -o, extras live next to the OUTPUT and share its stem (regression:
    I1 live run revealed extras splitting across input/output locations)."""
    img = tmp_path / "photo.png"
    _png(img)
    outdir = tmp_path / "results"
    outdir.mkdir()
    dst = outdir / "cut.png"
    r = _run(["run", str(img), "-o", str(dst), "--alpha", "--previews", "--manifest"])
    assert r.returncode == 0, r.stderr
    assert dst.exists()
    assert (outdir / "cut_alpha.png").exists()
    assert (outdir / "cut_checker.png").exists()
    assert (outdir / "cut_manifest.json").exists()
    # nothing leaked next to the input
    assert not (tmp_path / "photo_alpha.png").exists()


def test_run_single_image_refuses_to_clobber_input(tmp_path):
    img = tmp_path / "photo.png"
    _png(img)
    r = _run(["run", str(img), "-o", str(img)])
    assert r.returncode == 2
    assert "input" in (r.stderr + r.stdout).lower()


def test_run_nonexistent_path_exit_2(tmp_path):
    r = _run(["run", str(tmp_path / "nope.png")])
    assert r.returncode == 2


def test_run_dir_batch(tmp_path):
    in_dir = tmp_path / "imgs"
    in_dir.mkdir()
    _png(in_dir / "a.png")
    _png(in_dir / "b.png")
    out_dir = tmp_path / "out"
    tmp_dir = tmp_path / "tmp"
    r = _run(
        ["run", str(in_dir)],
        env_extra={
            "OUTPUT_DIR": str(out_dir),
            "TMP_DIR": str(tmp_dir),
        },
    )
    assert r.returncode == 0, r.stderr
    # final RGBA outputs for both images
    assert (out_dir / "final_rgba" / "a.png").exists()
    assert (out_dir / "final_rgba" / "b.png").exists()
    # run manifest somewhere under tmp
    manifests = list(tmp_dir.rglob("run_manifest.json"))
    assert manifests, "run_manifest.json not found"


def test_bare_run_defaults_to_input_dir(tmp_path):
    in_dir = tmp_path / "input_images"
    in_dir.mkdir()
    _png(in_dir / "a.png")
    out_dir = tmp_path / "out"
    tmp_dir = tmp_path / "tmp"
    r = _run(
        ["run"],
        env_extra={
            "INPUT_DIR": str(in_dir),
            "OUTPUT_DIR": str(out_dir),
            "TMP_DIR": str(tmp_dir),
        },
    )
    assert r.returncode == 0, r.stderr
    assert (out_dir / "final_rgba" / "a.png").exists()
