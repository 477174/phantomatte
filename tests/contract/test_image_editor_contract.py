"""D1 — ImageEditorPort contract (real Gemini adapter w/ stubbed SDK + fake).

Includes the M1 prompt-string assertions (prompt assembly now lives in the
editor adapter) and the branch-1 guard: predominant_color MUST reach the
non-design prompt.
"""

from __future__ import annotations

import io

import numpy as np
import pytest
from PIL import Image

from phantomatte.adapters.outbound.gemini_editor import GeminiImageEditor
from phantomatte.adapters.outbound import prompts
from phantomatte.domain.errors import EditError
from phantomatte.domain.models import ColorTarget, PreWhitenResult, RasterImage, RecolorResult
from phantomatte.testing import DeterministicEditor


def _raster(mode_alpha=False):
    if mode_alpha:
        return RasterImage(pixels=np.zeros((4, 4, 4), dtype=np.uint8))
    return RasterImage(pixels=np.zeros((4, 4, 3), dtype=np.uint8))


# ---------- stubbed genai SDK ----------


class _Part:
    def __init__(self, image=None):
        self.inline_data = object() if image is not None else None
        self._image = image

    def as_image(self):
        return self._image


class _GenaiImageWrapper:
    """Mimics genai.types.Image: NOT directly numpy-convertible; carries bytes."""

    def __init__(self, pil_image):
        buf = io.BytesIO()
        pil_image.save(buf, format="PNG")
        self.image_bytes = buf.getvalue()


class _WrapperInline:
    def __init__(self, pil_image):
        buf = io.BytesIO()
        pil_image.save(buf, format="PNG")
        self.data = buf.getvalue()


class _WrapperPart:
    """Part whose as_image() returns a genai-style wrapper (regression: live bug)."""

    def __init__(self, pil_image):
        self.inline_data = _WrapperInline(pil_image)
        self._wrapper = _GenaiImageWrapper(pil_image)

    def as_image(self):
        return self._wrapper


class _Resp:
    def __init__(self, parts):
        self.parts = parts


class _Models:
    def __init__(self, resp):
        self._resp = resp
        self.last_contents = None

    def generate_content(self, *, model, contents):
        self.last_contents = contents
        if isinstance(self._resp, Exception):
            raise self._resp
        return self._resp


class _StubClient:
    def __init__(self, resp):
        self.models = _Models(resp)


def _editor_with(resp):
    ed = GeminiImageEditor(api_key="k", model="gemini-test")
    ed.client = _StubClient(resp)
    return ed


def _ok_resp():
    return _Resp([_Part(Image.new("RGB", (4, 4), (10, 20, 30)))])


# ---------- recolor ----------


def test_recolor_handles_genai_image_wrapper():
    """Regression: real google-genai returns a types.Image wrapper (not a PIL
    image) that numpy cannot convert directly. Caught by the I1 live run."""
    ed = GeminiImageEditor(api_key="k", model="gemini-test")
    ed.client = _StubClient(_Resp([_WrapperPart(Image.new("RGB", (4, 4), (1, 2, 3)))]))
    out = ed.recolor(
        _raster(), predominant_color="x", target=ColorTarget("green", "#00b45a"), is_design=False
    )
    assert isinstance(out.image, RasterImage)
    assert out.image.pixels.shape[:2] == (4, 4)


def test_recolor_returns_recolorresult_with_prompt():
    ed = _editor_with(_ok_resp())
    out = ed.recolor(
        _raster(), predominant_color="azul", target=ColorTarget("green", "#00b45a"), is_design=False
    )
    assert isinstance(out, RecolorResult)
    assert isinstance(out.image, RasterImage)
    assert out.color_key == "green" and out.color_hex == "#00b45a"


def test_recolor_non_design_prompt_keeps_predominant_color():
    ed = _editor_with(_ok_resp())
    out = ed.recolor(
        _raster(), predominant_color="azul", target=ColorTarget("green", "#00b45a"), is_design=False
    )
    assert "azul" in out.prompt and "#00b45a" in out.prompt
    assert out.prompt == prompts.PROMPT_TEMPLATE.format(predominant_color="azul", current_color="#00b45a")


def test_recolor_design_prompt_drops_predominant_color():
    ed = _editor_with(_ok_resp())
    out = ed.recolor(
        _raster(), predominant_color="azul", target=ColorTarget("pink", "#f26fb0"), is_design=True
    )
    assert "azul" not in out.prompt and "#f26fb0" in out.prompt


def test_recolor_no_image_part_raises_edit_error():
    ed = _editor_with(_Resp([_Part(None)]))
    with pytest.raises(EditError):
        ed.recolor(_raster(), predominant_color="x", target=ColorTarget("green", "#00b45a"), is_design=False)


def test_recolor_sdk_failure_wrapped():
    ed = _editor_with(RuntimeError("boom"))
    with pytest.raises(EditError):
        ed.recolor(_raster(), predominant_color="x", target=ColorTarget("green", "#00b45a"), is_design=False)


# ---------- pre_whiten ----------


def test_pre_whiten_returns_prewhitenresult():
    ed = _editor_with(_ok_resp())
    out = ed.pre_whiten(_raster(), has_translucid_object=False, is_graphic_design=True)
    assert isinstance(out, PreWhitenResult)
    assert isinstance(out.image, RasterImage)


def test_pre_whiten_skips_translucidness_for_opaque_design():
    ed = _editor_with(_ok_resp())
    out = ed.pre_whiten(_raster(), has_translucid_object=False, is_graphic_design=True)
    assert out.prompt == prompts.PRE_WHITEN_PROMPT


def test_pre_whiten_appends_translucidness_otherwise():
    ed = _editor_with(_ok_resp())
    out = ed.pre_whiten(_raster(), has_translucid_object=True, is_graphic_design=False)
    assert out.prompt == prompts.PRE_WHITEN_PROMPT + prompts.TRANSLUCIDNESS_PROMPT


def test_pre_whiten_no_image_raises():
    ed = _editor_with(_Resp([_Part(None)]))
    with pytest.raises(EditError):
        ed.pre_whiten(_raster(), has_translucid_object=False, is_graphic_design=True)


# ---------- fake honors the same contract ----------


def test_fake_editor_recolor_and_prewhiten():
    fake = DeterministicEditor()
    rc = fake.recolor(
        _raster(True), predominant_color="x", target=ColorTarget("green", "#00b45a"), is_design=False
    )
    assert isinstance(rc, RecolorResult)
    pw = fake.pre_whiten(_raster(True), has_translucid_object=False, is_graphic_design=False)
    assert isinstance(pw, PreWhitenResult)
    assert pw.image.has_alpha  # pre_whiten preserves/produces alpha
