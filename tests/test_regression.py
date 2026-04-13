"""Regression tests: design path (normal flow) produces identical behavior to pre-feature code."""
from __future__ import annotations

from pathlib import Path

import pytest
from PIL import Image

from phantomatte.config import DEFAULT_COLOR_TARGETS
from phantomatte.gemini_edit import GeminiImageEditor, PROMPT_TEMPLATE, PRE_WHITEN_PROMPT, TRANSLUCIDNESS_PROMPT
from phantomatte.models import ColorDetectionResult, FitOutputs, GeminiEditResult
from phantomatte.pipeline import RecolorExtractionPipeline
from phantomatte.utils import slugify_filename


@pytest.fixture
def pipeline(app_config):
    return RecolorExtractionPipeline(app_config)


@pytest.fixture
def run_dir(tmp_path):
    d = tmp_path / "run"
    d.mkdir()
    return d


def _make_color_result(is_design: bool, color_name: str = "azul", is_solid: bool = False, has_translucid: bool = False) -> ColorDetectionResult:
    return ColorDetectionResult(
        color_name=color_name,
        model="test-model",
        prompt="test-prompt",
        tool_name="submit_predominant_color",
        raw_arguments={"color_name": color_name, "is_graphic_design": is_design, "is_background_a_solid_color": is_solid, "has_translucid_object": has_translucid},
        is_graphic_design=is_design,
        is_background_a_solid_color=is_solid,
        has_translucid_object=has_translucid,
    )


def _make_fit_outputs(fit_dir: Path, slug: str) -> FitOutputs:
    rgba = fit_dir / f"{slug}_rgba.png"
    alpha = fit_dir / f"{slug}_alpha.png"
    checker = fit_dir / f"{slug}_checker.png"
    blue = fit_dir / f"{slug}_blue.png"
    error = fit_dir / f"{slug}_error.png"
    for p in [rgba, alpha, checker, blue, error]:
        Image.new("RGBA", (4, 4)).save(p)
    return FitOutputs(
        rgba_path=rgba,
        alpha_path=alpha,
        checker_preview_path=checker,
        blue_preview_path=blue,
        fit_error_map_path=error,
        estimated_backgrounds={},
    )


def _edit_side_effect(image_path, predominant_color, color_key, color_hex, output_path, is_design=False):
    Image.new("RGB", (4, 4)).save(output_path)
    return GeminiEditResult(
        color_key=color_key,
        color_hex=color_hex,
        prompt=f"test prompt for {color_key}",
        output_path=output_path,
        model="test-model",
    )


class TestPromptTemplateRegression:
    """PROMPT_TEMPLATE value must remain unchanged from pre-feature code."""

    def test_exact_value(self):
        assert PROMPT_TEMPLATE == (
            "Adapt the design to make the predominant color be {current_color} instead of {predominant_color}. "
            "Do not distort the design, keep the same shapes and details, only change the colors. "
        )

    def test_format_placeholders_produce_expected_output(self):
        result = PROMPT_TEMPLATE.format(
            predominant_color="azul", current_color="light_gray (#d8d8d8)"
        )
        expected = (
            "Adapt the design to make the predominant color be light_gray (#d8d8d8) instead of azul. "
            "Do not distort the design, keep the same shapes and details, only change the colors. "
        )
        assert result == expected


class TestDefaultColorTargetsRegression:
    """DEFAULT_COLOR_TARGETS tuple must remain unchanged."""

    def test_exact_value_and_order(self):
        assert DEFAULT_COLOR_TARGETS == (
            ("light_gray", "#d8d8d8"),
            ("dark_gray", "#2A2A2A"),
            ("green", "#00b45a"),
            ("pink", "#f26fb0"),
        )


class TestDesignEditCallSignature:
    """Design path must call edit() with original image, detected color, is_design=False."""

    def test_edit_receives_original_image_detected_color_no_design(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(True, "azul"),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit", side_effect=_edit_side_effect
        )
        mocker.patch.object(pipeline.image_editor, "pre_whiten")
        mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(fit_dir, slug),
        )

        pipeline._process_single_image(sample_image_path, run_dir)

        assert mock_edit.call_count == len(DEFAULT_COLOR_TARGETS)
        for call_obj in mock_edit.call_args_list:
            _, kwargs = call_obj
            assert "original" in str(kwargs["image_path"])
            assert "pre_whitened" not in str(kwargs["image_path"])
            assert kwargs["predominant_color"] == "azul"
            assert kwargs["is_design"] is False


class TestDesignManifest:
    """Design path manifest must have no pre_whitening and standard keys."""

    def test_no_truthy_pre_whitening_and_expected_keys(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(True),
        )
        mocker.patch.object(
            pipeline.image_editor, "edit", side_effect=_edit_side_effect
        )
        mocker.patch.object(pipeline.image_editor, "pre_whiten")
        mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(fit_dir, slug),
        )

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["pre_whitening"] is None
        assert manifest["status"] == "ok"
        for key in ("predominant_color", "gemini_results", "fit_outputs", "final_outputs"):
            assert key in manifest, f"Expected key '{key}' in manifest"


class TestFitFromImagesIdenticalParams:
    """fit_from_images params (except image_paths values) must be identical for both paths."""

    def test_non_image_params_match_between_paths(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        slug = slugify_filename(sample_image_path)

        pipeline_a = RecolorExtractionPipeline(app_config)
        run_a = tmp_path / "run_a"
        run_a.mkdir()
        (run_a / slug / "fit").mkdir(parents=True)

        mocker.patch.object(
            pipeline_a.color_detector, "detect",
            return_value=_make_color_result(True),
        )
        mocker.patch.object(
            pipeline_a.image_editor, "edit", side_effect=_edit_side_effect
        )
        mocker.patch.object(pipeline_a.image_editor, "pre_whiten")
        mock_fit_a = mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(run_a / slug / "fit", slug),
        )
        pipeline_a._process_single_image(sample_image_path, run_a)
        kwargs_a = mock_fit_a.call_args[1]

        pipeline_b = RecolorExtractionPipeline(app_config)
        run_b = tmp_path / "run_b"
        run_b.mkdir()
        (run_b / slug / "fit").mkdir(parents=True)

        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline_b.color_detector, "detect",
            return_value=_make_color_result(False),
        )
        mocker.patch.object(
            pipeline_b.image_editor, "edit", side_effect=_edit_side_effect
        )
        mocker.patch.object(
            pipeline_b.image_editor, "pre_whiten", side_effect=pw_effect
        )
        mock_fit_b = mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(run_b / slug / "fit", slug),
        )
        pipeline_b._process_single_image(sample_image_path, run_b)
        kwargs_b = mock_fit_b.call_args[1]

        assert kwargs_a["output_stem"] == kwargs_b["output_stem"]
        assert kwargs_a["save_checker_preview"] == kwargs_b["save_checker_preview"]
        assert kwargs_a["save_blue_preview"] == kwargs_b["save_blue_preview"]
        assert kwargs_a["save_fit_error_map"] == kwargs_b["save_fit_error_map"]
        assert set(kwargs_a["image_paths"].keys()) == set(kwargs_b["image_paths"].keys())


class TestBuildPromptRegression:
    """build_prompt() default (non-design) must use PROMPT_TEMPLATE."""

    def test_non_design_uses_prompt_template(self, app_config):
        editor = GeminiImageEditor(app_config)
        result = editor.build_prompt("azul", "light_gray (#d8d8d8)")
        expected = PROMPT_TEMPLATE.format(
            predominant_color="azul", current_color="light_gray (#d8d8d8)"
        )
        assert result == expected

    def test_non_design_differs_from_design(self, app_config):
        editor = GeminiImageEditor(app_config)
        non_design = editor.build_prompt("azul", "light_gray (#d8d8d8)")
        design_prompt = editor.build_prompt("azul", "light_gray (#d8d8d8)", is_design=True)
        assert non_design != design_prompt


class TestBackwardCompatibilityRegression:
    """Verify that omitting is_background_a_solid_color preserves existing behavior."""

    def test_default_false_preserves_design_path(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        """Old-style ColorDetectionResult (no is_solid) still routes to Branch 1."""
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=True, color_name="azul"),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit", side_effect=_edit_side_effect
        )
        mock_pw = mocker.patch.object(pipeline.image_editor, "pre_whiten")
        mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(fit_dir, slug),
        )

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_not_called()
        assert manifest["pre_whitening"] is None
        for call_obj in mock_edit.call_args_list:
            _, kwargs = call_obj
            assert kwargs["predominant_color"] == "azul"
            assert kwargs["is_design"] is False

    def test_default_false_preserves_non_design_path(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        """Old-style ColorDetectionResult (no is_solid) still routes to Branch 2."""
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = run_dir / slug / "gemini"
        gemini_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=False, color_name="vermelho"),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit", side_effect=_edit_side_effect
        )
        mock_pw = mocker.patch.object(
            pipeline.image_editor, "pre_whiten", side_effect=pw_effect
        )
        mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(fit_dir, slug),
        )

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None
        for call_obj in mock_edit.call_args_list:
            _, kwargs = call_obj
            assert kwargs["predominant_color"] == "branco"
            assert kwargs["is_design"] is True


class TestSolidBackgroundManifest:
    """Regression: solid background manifest entries match expected format."""

    def test_design_solid_bg_manifest_has_pre_whitening(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = run_dir / slug / "gemini"
        gemini_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=True, is_solid=True),
        )
        mocker.patch.object(
            pipeline.image_editor, "edit", side_effect=_edit_side_effect
        )
        mocker.patch.object(
            pipeline.image_editor, "pre_whiten", side_effect=pw_effect
        )
        mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(fit_dir, slug),
        )

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["pre_whitening"] is not None
        assert "path" in manifest["pre_whitening"]
        assert "prompt" in manifest["pre_whitening"]
        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT

    def test_design_solid_bg_edit_call_signature(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = run_dir / slug / "gemini"
        gemini_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=True, is_solid=True),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit", side_effect=_edit_side_effect
        )
        mocker.patch.object(
            pipeline.image_editor, "pre_whiten", side_effect=pw_effect
        )
        mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(fit_dir, slug),
        )

        pipeline._process_single_image(sample_image_path, run_dir)

        assert mock_edit.call_count == 4
        for call_obj in mock_edit.call_args_list:
            _, kwargs = call_obj
            assert kwargs["predominant_color"] == "branco"
            assert kwargs["is_design"] is True
            assert "pre_whitened" in str(kwargs["image_path"])


class TestTranslucidPromptConstantsRegression:
    """TRANSLUCIDNESS_PROMPT and PRE_WHITEN_PROMPT values must remain unchanged."""

    def test_pre_whiten_prompt_exact_value(self):
        assert PRE_WHITEN_PROMPT == "Remove the background and let a png checkered background remain. "

    def test_translucidness_prompt_exact_value(self):
        assert TRANSLUCIDNESS_PROMPT == (
            "Consider making it realistic for objects that aren't totally opaque or translucid, "
            "be loyal to them translucidness but also keep the shadows and lighting as realistic as possible. "
        )


class TestTranslucidPromptBackwardCompat:
    """Verify that omitting has_translucid preserves existing behavior."""

    def test_default_false_preserves_design_path_prompt(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        """Old-style ColorDetectionResult (no has_translucid) still routes to Branch 1 (design + non-solid = no pre_whiten)."""
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=True, is_solid=False),
        )
        mocker.patch.object(
            pipeline.image_editor, "edit", side_effect=_edit_side_effect
        )
        mocker.patch.object(pipeline.image_editor, "pre_whiten")
        mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(fit_dir, slug),
        )

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["pre_whitening"] is None

    def test_default_false_preserves_non_design_path_prompt(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        """Old-style ColorDetectionResult (no has_translucid) still routes to Branch 2 (non-design = append TRANSLUCIDNESS_PROMPT)."""
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = run_dir / slug / "gemini"
        gemini_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=False),
        )
        mocker.patch.object(
            pipeline.image_editor, "edit", side_effect=_edit_side_effect
        )
        mock_pw = mocker.patch.object(
            pipeline.image_editor, "pre_whiten", side_effect=pw_effect
        )
        mocker.patch(
            "phantomatte.pipeline.fit_from_images",
            return_value=_make_fit_outputs(fit_dir, slug),
        )

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None
        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
