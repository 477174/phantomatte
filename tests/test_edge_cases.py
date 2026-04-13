"""Edge case tests: failure scenarios and boundary conditions."""
from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from PIL import Image

from phantomatte.gemini_edit import TRANSLUCIDNESS_PROMPT
from phantomatte.models import ColorDetectionResult, FitOutputs, GeminiEditResult
from phantomatte.openai_color import OpenAIColorDetector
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


def _mock_openai_response(arguments: dict) -> MagicMock:
    func_call = MagicMock()
    func_call.type = "function_call"
    func_call.name = "submit_predominant_color"
    func_call.arguments = json.dumps(arguments)

    resp = MagicMock()
    resp.output = [func_call]
    resp.id = "test-resp-id"
    return resp


class TestPreWhitenErrors:
    """Pre-whitening failure scenarios at pipeline level."""

    def test_error_manifest_includes_traceback_and_omits_downstream_keys(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(False),
        )
        mocker.patch.object(
            pipeline.image_editor, "pre_whiten",
            side_effect=RuntimeError("Gemini did not return a pre-whitened image"),
        )
        mocker.patch.object(pipeline.image_editor, "edit")
        mocker.patch("phantomatte.pipeline.fit_from_images")

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["status"] == "error"
        assert "Gemini did not return a pre-whitened image" in manifest["error"]
        assert "traceback" in manifest
        assert "RuntimeError" in manifest["traceback"]
        assert "gemini_results" not in manifest
        assert "fit_outputs" not in manifest
        assert "final_outputs" not in manifest

    def test_pre_whiten_success_but_edit_fails(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(False),
        )
        mocker.patch.object(
            pipeline.image_editor, "pre_whiten", side_effect=pw_effect
        )
        mocker.patch.object(
            pipeline.image_editor, "edit",
            side_effect=RuntimeError("Gemini edit failed"),
        )
        mocker.patch("phantomatte.pipeline.fit_from_images")

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["status"] == "error"
        assert "Gemini edit failed" in manifest["error"]
        assert manifest.get("pre_whitening") is not None

    def test_pre_whiten_failure_prevents_fit_and_edit(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(False),
        )
        mocker.patch.object(
            pipeline.image_editor, "pre_whiten",
            side_effect=RuntimeError("pre-whiten failed"),
        )
        mock_edit = mocker.patch.object(pipeline.image_editor, "edit")
        mock_fit = mocker.patch("phantomatte.pipeline.fit_from_images")

        pipeline._process_single_image(sample_image_path, run_dir)

        mock_edit.assert_not_called()
        mock_fit.assert_not_called()


class TestPreWhitenBoundaryConditions:
    """Edge cases for pre-whiten path boundary conditions."""

    def test_branco_background_still_pre_whitens(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(False, "branco"),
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
        for call_obj in mock_edit.call_args_list:
            _, kwargs = call_obj
            assert kwargs["predominant_color"] == "branco"
            assert kwargs["is_design"] is True
        assert manifest["pre_whitening"] is not None

    def test_empty_color_name_non_design_still_uses_branco(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(False, ""),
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

        pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        for call_obj in mock_edit.call_args_list:
            _, kwargs = call_obj
            assert kwargs["predominant_color"] == "branco"


class TestOpenAIParsingEdgeCases:
    """Edge cases for OpenAI response parsing at openai_color.py level."""

    def test_missing_is_graphic_design_defaults_false(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        detector = OpenAIColorDetector(app_config)
        save_dir = tmp_path / "openai_save"
        save_dir.mkdir()

        mock_response = _mock_openai_response({"color_name": "azul"})
        mock_client = MagicMock()
        mock_client.responses.create.return_value = mock_response
        mocker.patch.object(detector, "client", mock_client)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_graphic_design is False
        assert result.color_name == "azul"

    def test_string_is_graphic_design_is_truthy(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        detector = OpenAIColorDetector(app_config)
        save_dir = tmp_path / "openai_save"
        save_dir.mkdir()

        mock_response = _mock_openai_response({
            "color_name": "azul",
            "is_graphic_design": "true",
        })
        mock_client = MagicMock()
        mock_client.responses.create.return_value = mock_response
        mocker.patch.object(detector, "client", mock_client)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_graphic_design is True


class TestOpenAISolidColorParsingEdgeCases:
    """Edge cases for is_background_a_solid_color parsing."""

    def test_missing_is_background_a_solid_color_defaults_false(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        detector = OpenAIColorDetector(app_config)
        save_dir = tmp_path / "openai_save"
        save_dir.mkdir()

        mock_response = _mock_openai_response({"color_name": "azul"})
        mock_client = MagicMock()
        mock_client.responses.create.return_value = mock_response
        mocker.patch.object(detector, "client", mock_client)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_background_a_solid_color is False
        assert result.color_name == "azul"

    def test_string_is_background_a_solid_color_is_truthy(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        detector = OpenAIColorDetector(app_config)
        save_dir = tmp_path / "openai_save"
        save_dir.mkdir()

        mock_response = _mock_openai_response({
            "color_name": "azul",
            "is_background_a_solid_color": "true",
        })
        mock_client = MagicMock()
        mock_client.responses.create.return_value = mock_response
        mocker.patch.object(detector, "client", mock_client)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_background_a_solid_color is True

    def test_string_false_is_background_a_solid_color_is_truthy(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        """bool('false') == True — known quirk, replicated for consistency."""
        detector = OpenAIColorDetector(app_config)
        save_dir = tmp_path / "openai_save"
        save_dir.mkdir()

        mock_response = _mock_openai_response({
            "color_name": "azul",
            "is_background_a_solid_color": "false",
        })
        mock_client = MagicMock()
        mock_client.responses.create.return_value = mock_response
        mocker.patch.object(detector, "client", mock_client)

        result = detector.detect(sample_image_path, save_dir)

        # bool("false") == True — this is a known Python quirk
        assert result.is_background_a_solid_color is True


class TestSolidBackgroundBoundaryConditions:
    """Boundary conditions for solid background branching."""

    def test_design_with_solid_bg_still_pre_whitens(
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

    def test_photo_with_solid_bg_uses_branco(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)
        gemini_dir = run_dir / slug / "gemini"
        gemini_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=False, is_solid=True),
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

        pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        for call_obj in mock_edit.call_args_list:
            _, kwargs = call_obj
            assert kwargs["predominant_color"] == "branco"
            assert kwargs["is_design"] is True


class TestOpenAITranslucidObjectParsingEdgeCases:
    """Edge cases for has_translucid_object parsing."""

    def test_missing_has_translucid_object_defaults_false(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        detector = OpenAIColorDetector(app_config)
        save_dir = tmp_path / "openai_save"
        save_dir.mkdir()

        mock_response = _mock_openai_response({"color_name": "azul"})
        mock_client = MagicMock()
        mock_client.responses.create.return_value = mock_response
        mocker.patch.object(detector, "client", mock_client)

        result = detector.detect(sample_image_path, save_dir)

        assert result.has_translucid_object is False
        assert result.color_name == "azul"

    def test_string_has_translucid_object_is_truthy(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        detector = OpenAIColorDetector(app_config)
        save_dir = tmp_path / "openai_save"
        save_dir.mkdir()

        mock_response = _mock_openai_response({
            "color_name": "azul",
            "has_translucid_object": "true",
        })
        mock_client = MagicMock()
        mock_client.responses.create.return_value = mock_response
        mocker.patch.object(detector, "client", mock_client)

        result = detector.detect(sample_image_path, save_dir)

        assert result.has_translucid_object is True

    def test_string_false_has_translucid_object_is_truthy(
        self, app_config, sample_image_path, tmp_path, mocker
    ):
        """bool('false') == True — known quirk, replicated for consistency."""
        detector = OpenAIColorDetector(app_config)
        save_dir = tmp_path / "openai_save"
        save_dir.mkdir()

        mock_response = _mock_openai_response({
            "color_name": "azul",
            "has_translucid_object": "false",
        })
        mock_client = MagicMock()
        mock_client.responses.create.return_value = mock_response
        mocker.patch.object(detector, "client", mock_client)

        result = detector.detect(sample_image_path, save_dir)

        # bool("false") == True — this is a known Python quirk
        assert result.has_translucid_object is True


class TestTranslucidPromptBoundaryConditions:
    """Boundary conditions for translucid prompt appending."""

    def test_design_with_translucid_object_appends_translucidness(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=True, is_solid=True, has_translucid=True),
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

        # Verify pre_whiten was called with has_translucid_object=True
        mock_pw.assert_called_once()
        call_kwargs = mock_pw.call_args[1]
        assert call_kwargs.get("has_translucid_object") is True
        assert manifest["pre_whitening"] is not None

    def test_photo_without_translucid_object_appends_translucidness(
        self, pipeline, run_dir, sample_image_path, mocker
    ):
        slug = slugify_filename(sample_image_path)
        fit_dir = run_dir / slug / "fit"
        fit_dir.mkdir(parents=True)

        def pw_effect(image_path, output_path, **kwargs):
            Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
            return output_path

        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=False, is_solid=False, has_translucid=False),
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

        # Verify pre_whiten was called with has_translucid_object=False
        mock_pw.assert_called_once()
        call_kwargs = mock_pw.call_args[1]
        assert call_kwargs.get("has_translucid_object") is False
        assert manifest["pre_whitening"] is not None
