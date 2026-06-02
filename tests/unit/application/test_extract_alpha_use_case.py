"""F1/F3 — ExtractAlphaUseCase truth table at the use-case layer.

Mirrors the A3 legacy characterization (tests/regression/test_branching_truth_table.py):
the use case must reproduce (effective_color, is_design, pre_whiten?) and the
editor call args for every classification-flag combination.
"""
from __future__ import annotations

import itertools

import numpy as np
import pytest

from phantomatte.application.settings import PipelineSettings
from phantomatte.application.use_cases import ExtractAlphaUseCase
from phantomatte.domain.models import (
    ColorClassification,
    ColorTarget,
    ExtractionResult,
    RasterImage,
)
from phantomatte.testing import DeterministicEditor, FakeSink, ScriptedClassifier


CUBE = list(itertools.product([True, False], repeat=3))  # design, solid, translucid
COLOR_NAMES = ["azul", "vermelho"]


class RecordingEditor:
    """Wraps DeterministicEditor, recording calls for assertions."""

    def __init__(self):
        self._inner = DeterministicEditor()
        self.recolor_calls = []
        self.prewhiten_calls = []

    def pre_whiten(self, image, *, has_translucid_object, is_graphic_design):
        self.prewhiten_calls.append(
            dict(has_translucid_object=has_translucid_object, is_graphic_design=is_graphic_design)
        )
        return self._inner.pre_whiten(
            image, has_translucid_object=has_translucid_object, is_graphic_design=is_graphic_design
        )

    def recolor(self, image, *, predominant_color, target, is_design):
        self.recolor_calls.append(
            dict(predominant_color=predominant_color, target=target, is_design=is_design)
        )
        return self._inner.recolor(
            image, predominant_color=predominant_color, target=target, is_design=is_design
        )


def _truth_raster():
    """RGBA truth with a clean zero-alpha border (so the solver can estimate the
    backgrounds) and a varied non-trivial interior alpha (N4)."""
    h = w = 48
    px = np.zeros((h, w, 4), dtype=np.uint8)
    xx = np.linspace(0, 255, w)[None, :] * np.ones((h, 1))
    yy = np.linspace(0, 255, h)[:, None] * np.ones((1, w))
    px[..., 0] = xx.astype(np.uint8)
    px[..., 1] = yy.astype(np.uint8)
    px[..., 2] = 128
    inner = slice(12, 36)
    alpha = np.zeros((h, w), dtype=np.float64)
    ramp = np.linspace(0.25, 1.0, 24)[None, :] * np.ones((24, 1))
    alpha[inner, inner] = ramp
    alpha[20:30, 20:30] = 0.5  # translucent patch
    px[..., 3] = (np.clip(alpha, 0, 1) * 255).astype(np.uint8)
    return RasterImage(pixels=px)


def _expected(color_name, is_design, is_solid, has_translucid):
    branch1 = is_design and not is_solid
    if branch1:
        return dict(effective_color=color_name, is_design=False, pre_whiten=False)
    return dict(effective_color="branco", is_design=True, pre_whiten=True)


@pytest.mark.parametrize("color_name", COLOR_NAMES)
@pytest.mark.parametrize("is_design,is_solid,has_translucid", CUBE)
def test_use_case_truth_table(color_name, is_design, is_solid, has_translucid):
    classifier = ScriptedClassifier(
        ColorClassification(
            color_name=color_name,
            is_graphic_design=is_design,
            is_background_a_solid_color=is_solid,
            has_translucid_object=has_translucid,
        )
    )
    editor = RecordingEditor()
    uc = ExtractAlphaUseCase(classifier, editor, PipelineSettings())

    result = uc.execute(_truth_raster())
    assert isinstance(result, ExtractionResult)

    exp = _expected(color_name, is_design, is_solid, has_translucid)

    # pre_whiten iff branch 2, with the right flags
    assert (len(editor.prewhiten_calls) == 1) is exp["pre_whiten"]
    if exp["pre_whiten"]:
        assert editor.prewhiten_calls[0]["has_translucid_object"] is has_translucid
        assert editor.prewhiten_calls[0]["is_graphic_design"] is is_design

    # exactly 4 recolor calls, targets in order, with effective color + is_design
    assert len(editor.recolor_calls) == 4
    keys = [c["target"].key for c in editor.recolor_calls]
    assert keys == [t.key for t in PipelineSettings().color_targets]
    for c in editor.recolor_calls:
        assert c["predominant_color"] == exp["effective_color"]
        assert c["is_design"] is exp["is_design"]


def test_noop_sink_default_no_crash_and_recovers_alpha():
    classifier = ScriptedClassifier(
        ColorClassification(color_name="azul", is_graphic_design=True, is_background_a_solid_color=False)
    )
    uc = ExtractAlphaUseCase(classifier, DeterministicEditor(), PipelineSettings())
    # Branch 1 (design + non-solid) so source keeps the input RGBA alpha truth.
    truth = _truth_raster()
    result = uc.execute(truth)
    recovered = result.alpha.pixels.astype(np.float64) / 255.0
    want = truth.pixels[..., 3].astype(np.float64) / 255.0
    inner = (slice(12, 36), slice(12, 36))
    assert np.abs(recovered[inner] - want[inner]).mean() < 0.08


def test_sink_records_classification_when_provided():
    classifier = ScriptedClassifier(ColorClassification(color_name="azul", is_graphic_design=True))
    sink = FakeSink()
    uc = ExtractAlphaUseCase(classifier, DeterministicEditor(), PipelineSettings(), sink=sink)
    uc.execute(_truth_raster())
    assert any(k == "classification" for k, _ in sink.json_calls)


def test_previews_gated_by_settings():
    classifier = ScriptedClassifier(ColorClassification(color_name="azul", is_graphic_design=True))
    settings = PipelineSettings(save_blue_preview=False, save_checker_preview=False, save_fit_error_map=False)
    uc = ExtractAlphaUseCase(classifier, DeterministicEditor(), settings)
    result = uc.execute(_truth_raster())
    assert result.blue_preview is None
    assert result.checker_preview is None
    assert result.fit_error_map is None
