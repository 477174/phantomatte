"""G1 — BackgroundRemover facade + composition root (wired with fakes)."""

from __future__ import annotations

import io

import numpy as np
from PIL import Image

from phantomatte.adapters.inbound.api import BackgroundRemover
from phantomatte.composition import build_remover
from phantomatte.config.env import Secrets
from phantomatte.application.settings import PipelineSettings
from phantomatte.domain.models import ColorClassification, ExtractionResult, RasterImage
from phantomatte.testing import DeterministicEditor, ScriptedClassifier


def _truth_png_bytes():
    h = w = 48
    px = np.zeros((h, w, 4), dtype=np.uint8)
    px[..., 0] = (np.linspace(0, 255, w)[None, :] * np.ones((h, 1))).astype(np.uint8)
    px[..., 1] = (np.linspace(0, 255, h)[:, None] * np.ones((1, w))).astype(np.uint8)
    px[..., 2] = 128
    alpha = np.zeros((h, w))
    alpha[12:36, 12:36] = np.linspace(0.25, 1.0, 24)[None, :] * np.ones((24, 1))
    px[..., 3] = (np.clip(alpha, 0, 1) * 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(px, "RGBA").save(buf, format="PNG")
    return buf.getvalue()


def _fake_remover():
    classifier = ScriptedClassifier(
        ColorClassification(color_name="azul", is_graphic_design=True, is_background_a_solid_color=False)
    )
    return BackgroundRemover.from_components(classifier, DeterministicEditor(), PipelineSettings())


def test_remove_background_returns_rgba_result():
    remover = _fake_remover()
    result = remover.remove_background(_truth_png_bytes())
    assert isinstance(result, ExtractionResult)
    assert isinstance(result.rgba, RasterImage)
    assert result.rgba.pixels.shape == (48, 48, 4)
    assert result.rgba.pixels.dtype == np.uint8


def test_save_writes_valid_png(tmp_path):
    remover = _fake_remover()
    result = remover.remove_background(_truth_png_bytes())
    out = tmp_path / "out.png"
    remover.save(result, out)
    assert out.exists()
    reopened = Image.open(out)
    assert reopened.mode == "RGBA"
    assert reopened.size == (48, 48)


def test_remove_background_file_roundtrip(tmp_path):
    src = tmp_path / "in.png"
    src.write_bytes(_truth_png_bytes())
    remover = _fake_remover()
    result = remover.remove_background_file(src)
    assert result.rgba.pixels.shape[-1] == 4


def test_build_remover_with_fake_provider(monkeypatch):
    monkeypatch.setenv("PHANTOMATTE_PROVIDER", "fake")
    secrets = Secrets(
        openai_api_key="x",
        gemini_api_key="x",
        openai_model_color="m",
        openai_image_detail="high",
        openai_timeout_seconds=1,
        gemini_model_image_edit="m",
        gemini_timeout_seconds=1,
        input_dir=__import__("pathlib").Path("."),
        output_dir=__import__("pathlib").Path("."),
        tmp_dir=__import__("pathlib").Path("."),
    )
    remover = build_remover(PipelineSettings(), secrets)
    result = remover.remove_background(_truth_png_bytes())
    assert result.rgba.pixels.shape[-1] == 4


def test_create_with_explicit_keys_no_env():
    # Should construct without reading .env (real adapters, not called here).
    remover = BackgroundRemover.create(openai_api_key="o", gemini_api_key="g")
    assert isinstance(remover, BackgroundRemover)
