"""Tests for pipeline graphic design branching logic."""
from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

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


class TestDesignPath:
    """When is_graphic_design=True (it IS a design), normal flow — no pre-whitening."""

    def test_pre_whiten_not_called(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(True))
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mock_pre_whiten = mocker.patch.object(pipeline.image_editor, "pre_whiten")
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pre_whiten.assert_not_called()
        assert manifest["pre_whitening"] is None

    def test_edit_uses_original_image_and_detected_color(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(True, "azul"))
        mock_edit = mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten")
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        pipeline._process_single_image(sample_image_path, run_dir)

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            assert call.kwargs.get("predominant_color", call.args[1] if len(call.args) > 1 else None) == "azul" or call[1].get("predominant_color") == "azul"
            assert call.kwargs.get("is_design", False) is False


class TestNonDesignPath:
    """When is_graphic_design=False (NOT a design, e.g. photo), pre-whiten flow."""

    def test_pre_whiten_called_with_correct_args(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)
        pre_whitened = gemini_dir / f"{slug}__pre_whitened.png"

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(False, "vermelho"))
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mock_pw = mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        call_kwargs = mock_pw.call_args
        assert "pre_whitened" in str(call_kwargs)

    def test_edit_uses_whitened_image_branco_and_design_flag(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(False, "vermelho"))
        mock_edit = mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            _, kwargs = call
            assert kwargs["predominant_color"] == "branco"
            assert kwargs["is_design"] is True
            assert "pre_whitened" in str(kwargs["image_path"])

        assert manifest["pre_whitening"] is not None
        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

    def test_pre_whiten_failure_aborts_pipeline(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(False))
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=RuntimeError("Gemini did not return a pre-whitened image"))
        mock_edit = mocker.patch.object(pipeline.image_editor, "edit")
        mocker.patch("phantomatte.pipeline.fit_from_images")

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["status"] == "error"
        assert "pre-whitened" in manifest["error"]
        mock_edit.assert_not_called()


class TestDesignSolidBackgroundPath:
    """When is_graphic_design=True AND is_background_a_solid_color=True, Branch 2 triggers."""

    def test_pre_whiten_called_when_design_with_solid_bg(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(is_design=True, is_solid=True))
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mock_pw = mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None

    def test_edit_uses_branco_and_design_flag_for_design_with_solid_bg(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(is_design=True, is_solid=True))
        mock_edit = mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        pipeline._process_single_image(sample_image_path, run_dir)

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            _, kwargs = call
            assert kwargs["predominant_color"] == "branco"
            assert kwargs["is_design"] is True
            assert "pre_whitened" in str(kwargs["image_path"])


class TestPhotoSolidBackgroundPath:
    """When is_graphic_design=False AND is_background_a_solid_color=True, Branch 2 triggers."""

    def test_pre_whiten_called_when_photo_with_solid_bg(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(is_design=False, is_solid=True))
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mock_pw = mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None


class TestPhotoNonSolidBackgroundPath:
    """When is_graphic_design=False AND is_background_a_solid_color=False, Branch 2 triggers."""

    def test_pre_whiten_called_when_photo_with_non_solid_bg(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(is_design=False, is_solid=False))
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mock_pw = mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None


class TestTranslucidPromptInManifest:
    """Manifest records the effective prompt based on translucid/design flags."""

    def test_manifest_prompt_includes_translucidness_for_photo(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(is_design=False, is_solid=False, has_translucid=False))
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

    def test_manifest_prompt_excludes_translucidness_for_design_no_translucid(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(is_design=True, is_solid=True, has_translucid=False))
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT

    def test_manifest_prompt_includes_translucidness_for_design_with_translucid(self, pipeline, run_dir, sample_image_path, mocker):
        slug = slugify_filename(sample_image_path)
        image_dir = run_dir / slug
        fit_dir = image_dir / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = image_dir / "gemini"
        gemini_dir.mkdir(parents=True)

        def pre_whiten_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(pipeline.color_detector, "detect", return_value=_make_color_result(is_design=True, is_solid=True, has_translucid=True))
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=pre_whiten_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", return_value=_make_fit_outputs(fit_dir, slug))

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
