"""A3 — branching truth table characterization (against the CURRENT pipeline).

The real control flow (pipeline.py:75) is a SINGLE 2-way branch gated on:
    is_graphic_design and not is_background_a_solid_color
  - Branch 1 (TRUE): no pre-whiten; is_design=False; effective_color = color_name (VARIABLE)
  - Branch 2 (else): pre-whiten;    is_design=True;  effective_color = "branco"
    has_translucid_object only mutates the prompt INSIDE branch 2:
      skip_translucidness = not has_translucid_object and is_graphic_design

This is the behavioral spec the new ExtractAlphaUseCase (Phase F / F1) must
reproduce. F1 re-asserts the same (effective_color, is_design, pre_whiten?) and
editor call args at the use-case layer; the assembled prompt is asserted here at
the legacy layer and at the editor-contract layer post-refactor.
"""
from __future__ import annotations

import itertools
from pathlib import Path

import pytest
from PIL import Image

from phantomatte.config import DEFAULT_COLOR_TARGETS
from phantomatte.gemini_edit import PRE_WHITEN_PROMPT, TRANSLUCIDNESS_PROMPT
from phantomatte.models import ColorDetectionResult, FitOutputs, GeminiEditResult
from phantomatte.pipeline import RecolorExtractionPipeline
from phantomatte.utils import slugify_filename


@pytest.fixture
def pipeline(app_config):
    return RecolorExtractionPipeline(app_config)


def _color_result(color_name, is_design, is_solid, has_translucid):
    return ColorDetectionResult(
        color_name=color_name,
        model="test-model",
        prompt="p",
        tool_name="submit_predominant_color",
        raw_arguments={},
        is_graphic_design=is_design,
        is_background_a_solid_color=is_solid,
        has_translucid_object=has_translucid,
    )


def _edit_side_effect(image_path, predominant_color, color_key, color_hex, output_path, is_design=False):
    Image.new("RGB", (4, 4)).save(output_path)
    return GeminiEditResult(
        color_key=color_key, color_hex=color_hex, prompt=f"p-{color_key}",
        output_path=output_path, model="test-model",
    )


def _fit_outputs(fit_dir: Path, slug: str) -> FitOutputs:
    fit_dir.mkdir(parents=True, exist_ok=True)
    rgba = fit_dir / f"{slug}.png"
    alpha = fit_dir / f"{slug}__alpha.png"
    for p in (rgba, alpha):
        Image.new("RGBA", (4, 4)).save(p)
    return FitOutputs(rgba, alpha, None, None, None, {})


def _expected(color_name, is_design, is_solid, has_translucid):
    """The reference spec, computed independently of pipeline.py."""
    branch1 = is_design and not is_solid
    if branch1:
        return dict(effective_color=color_name, is_design=False, pre_whiten=False, prompt=None)
    skip_translucidness = (not has_translucid) and is_design
    prompt = PRE_WHITEN_PROMPT if skip_translucidness else PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
    return dict(effective_color="branco", is_design=True, pre_whiten=True, prompt=prompt)


CUBE = list(itertools.product([True, False], repeat=3))  # (is_design, is_solid, has_translucid)
COLOR_NAMES = ["azul", "vermelho"]


@pytest.mark.parametrize("color_name", COLOR_NAMES)
@pytest.mark.parametrize("is_design,is_solid,has_translucid", CUBE)
def test_truth_table(pipeline, sample_image_path, tmp_path, mocker,
                     color_name, is_design, is_solid, has_translucid):
    run_dir = tmp_path / "run"
    run_dir.mkdir()
    slug = slugify_filename(sample_image_path)

    mocker.patch.object(pipeline.color_detector, "detect",
                        return_value=_color_result(color_name, is_design, is_solid, has_translucid))
    mock_edit = mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)

    def pre_whiten_effect(image_path, output_path, **kwargs):
        Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
        return output_path

    mock_pw = mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
    mocker.patch("phantomatte.pipeline.fit_from_images",
                 side_effect=lambda **kw: _fit_outputs(kw["save_dir"], kw["output_stem"]))

    manifest = pipeline._process_single_image(sample_image_path, run_dir)
    assert manifest["status"] == "ok", manifest.get("error")

    exp = _expected(color_name, is_design, is_solid, has_translucid)

    # pre_whiten called iff branch 2
    assert (mock_pw.call_count == 1) is exp["pre_whiten"]
    assert (manifest["pre_whitening"] is not None) is exp["pre_whiten"]

    # exactly 4 recolor (edit) calls, in DEFAULT_COLOR_TARGETS order
    assert mock_edit.call_count == 4
    keys = [c.kwargs["color_key"] for c in mock_edit.call_args_list]
    assert keys == [k for k, _ in DEFAULT_COLOR_TARGETS]

    # effective_color + is_design propagated into every recolor call
    for c in mock_edit.call_args_list:
        assert c.kwargs["predominant_color"] == exp["effective_color"]
        assert c.kwargs["is_design"] is exp["is_design"]

    # pre-whiten prompt recorded in the manifest matches the spec (branch 2 only)
    if exp["pre_whiten"]:
        assert manifest["pre_whitening"]["prompt"] == exp["prompt"]
        pw_kwargs = mock_pw.call_args.kwargs
        assert pw_kwargs["has_translucid_object"] is has_translucid
        assert pw_kwargs["is_graphic_design"] is is_design
