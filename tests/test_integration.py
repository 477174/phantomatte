"""Integration tests: full pipeline flow with mocked external services."""
from __future__ import annotations

from pathlib import Path

import pytest
from PIL import Image

from phantomatte.config import DEFAULT_COLOR_TARGETS
from phantomatte.gemini_edit import PRE_WHITEN_PROMPT, TRANSLUCIDNESS_PROMPT
from phantomatte.models import ColorDetectionResult, FitOutputs, GeminiEditResult
from phantomatte.pipeline import RecolorExtractionPipeline
from phantomatte.utils import slugify_filename


# ---------- helpers ----------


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


def _edit_side_effect(image_path, predominant_color, color_key, color_hex, output_path, is_design=False):
    Image.new("RGB", (4, 4)).save(output_path)
    return GeminiEditResult(
        color_key=color_key,
        color_hex=color_hex,
        prompt=f"recolor prompt for {color_key}",
        output_path=output_path,
        model="test-model",
    )


def _pre_whiten_side_effect(image_path, output_path, **kwargs):
    Image.new("RGB", (4, 4), (255, 255, 255)).save(output_path)
    return output_path


def _fit_side_effect(image_paths, save_dir, output_stem, **kwargs):
    rgba = save_dir / f"{output_stem}_rgba.png"
    alpha = save_dir / f"{output_stem}_alpha.png"
    checker = save_dir / f"{output_stem}_checker.png"
    blue = save_dir / f"{output_stem}_blue.png"
    error = save_dir / f"{output_stem}_error.png"
    for p in (rgba, alpha, checker, blue, error):
        Image.new("RGBA", (4, 4)).save(p)
    return FitOutputs(
        rgba_path=rgba,
        alpha_path=alpha,
        checker_preview_path=checker,
        blue_preview_path=blue,
        fit_error_map_path=error,
        estimated_backgrounds={},
    )


# ---------- fixtures ----------


@pytest.fixture
def pipeline(app_config):
    return RecolorExtractionPipeline(app_config)


@pytest.fixture
def run_dir(tmp_path):
    d = tmp_path / "run"
    d.mkdir()
    return d


# ---------- integration tests ----------


class TestDesignFullFlow:

    def test_complete_manifest_and_outputs(self, pipeline, run_dir, sample_image_path, mocker):
        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(True, "azul"),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit",
            side_effect=_edit_side_effect,
        )
        mock_pre_whiten = mocker.patch.object(pipeline.image_editor, "pre_whiten")
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["status"] == "ok"
        assert manifest["pre_whitening"] is None
        assert len(manifest["gemini_results"]) == 4
        assert "fit_outputs" in manifest
        assert "final_outputs" in manifest

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            kw = call.kwargs
            assert "original" in str(kw["image_path"])
            assert kw["predominant_color"] == "azul"
            assert kw["is_design"] is False

        mock_pre_whiten.assert_not_called()

        assert Path(manifest["final_outputs"]["rgba"]).exists()
        assert Path(manifest["final_outputs"]["alpha"]).exists()


class TestNonDesignFullFlow:

    def test_pre_whitening_and_branco_recolor(self, pipeline, run_dir, sample_image_path, mocker):
        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(False, "vermelho"),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit",
            side_effect=_edit_side_effect,
        )
        mock_pw = mocker.patch.object(
            pipeline.image_editor, "pre_whiten",
            side_effect=_pre_whiten_side_effect,
        )
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        mock_pw.assert_called_once()
        pw_kw = mock_pw.call_args.kwargs
        assert "original" in str(pw_kw["image_path"])
        assert "pre_whitened" in str(pw_kw["output_path"])

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            kw = call.kwargs
            assert "pre_whitened" in str(kw["image_path"])
            assert kw["predominant_color"] == "branco"
            assert kw["is_design"] is True

        assert manifest["pre_whitening"] is not None
        assert "path" in manifest["pre_whitening"]
        assert "prompt" in manifest["pre_whitening"]
        # Photo (non-design) with no translucid → append TRANSLUCIDNESS_PROMPT
        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

        assert manifest["status"] == "ok"
        assert len(manifest["gemini_results"]) == 4


class TestMultiImageMixedRun:

    def test_mixed_types_in_single_run(self, pipeline, app_config, mocker):
        img_a = app_config.input_dir / "alpha.png"
        img_b = app_config.input_dir / "beta.png"
        Image.new("RGB", (4, 4), (200, 0, 0)).save(img_a)
        Image.new("RGB", (4, 4), (0, 0, 200)).save(img_b)

        detect_results = [
            _make_color_result(False, "vermelho"),
            _make_color_result(True, "azul"),
        ]
        mocker.patch.object(pipeline.color_detector, "detect", side_effect=detect_results)
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=_pre_whiten_side_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        run_manifest = pipeline.run()

        assert run_manifest["image_count"] == 2
        assert len(run_manifest["images"]) == 2

        first, second = run_manifest["images"]

        assert first["status"] == "ok"
        assert first["pre_whitening"] is not None
        # Photo (non-design) with no translucid → append TRANSLUCIDNESS_PROMPT
        assert first["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

        assert second["status"] == "ok"
        assert second["pre_whitening"] is None


class TestDesignSolidFullFlow:
    """Integration: design + solid background → Branch 2 (pre-whiten)."""

    def test_pre_whitening_when_design_has_solid_bg(self, pipeline, run_dir, sample_image_path, mocker):
        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=True, color_name="azul", is_solid=True),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit",
            side_effect=_edit_side_effect,
        )
        mock_pw = mocker.patch.object(
            pipeline.image_editor, "pre_whiten",
            side_effect=_pre_whiten_side_effect,
        )
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["status"] == "ok"
        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None
        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            kw = call.kwargs
            assert "pre_whitened" in str(kw["image_path"])
            assert kw["predominant_color"] == "branco"
            assert kw["is_design"] is True

        assert len(manifest["gemini_results"]) == 4
        assert "fit_outputs" in manifest
        assert "final_outputs" in manifest


class TestPhotoSolidFullFlow:
    """Integration: photo + solid background → Branch 2 (pre-whiten)."""

    def test_pre_whitening_when_photo_has_solid_bg(self, pipeline, run_dir, sample_image_path, mocker):
        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=False, color_name="vermelho", is_solid=True),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit",
            side_effect=_edit_side_effect,
        )
        mock_pw = mocker.patch.object(
            pipeline.image_editor, "pre_whiten",
            side_effect=_pre_whiten_side_effect,
        )
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["status"] == "ok"
        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            kw = call.kwargs
            assert kw["predominant_color"] == "branco"
            assert kw["is_design"] is True


class TestThreeImageMixedRun:
    """Integration: 3 images with different truth table combinations in one run."""

    def test_mixed_design_solid_photo_in_single_run(self, pipeline, app_config, mocker):
        img_a = app_config.input_dir / "alpha.png"
        img_b = app_config.input_dir / "beta.png"
        img_c = app_config.input_dir / "gamma.png"
        Image.new("RGB", (4, 4), (200, 0, 0)).save(img_a)
        Image.new("RGB", (4, 4), (0, 0, 200)).save(img_b)
        Image.new("RGB", (4, 4), (0, 200, 0)).save(img_c)

        detect_results = [
            _make_color_result(is_design=True, color_name="vermelho", is_solid=False),   # Branch 1
            _make_color_result(is_design=True, color_name="azul", is_solid=True),         # Branch 2
            _make_color_result(is_design=False, color_name="verde", is_solid=True),        # Branch 2
        ]
        mocker.patch.object(pipeline.color_detector, "detect", side_effect=detect_results)
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=_pre_whiten_side_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        run_manifest = pipeline.run()

        assert run_manifest["image_count"] == 3
        first, second, third = run_manifest["images"]

        # Branch 1: design + non-solid
        assert first["status"] == "ok"
        assert first["pre_whitening"] is None

        # Branch 2: design + solid
        assert second["status"] == "ok"
        assert second["pre_whitening"] is not None

        # Branch 2: photo + solid
        assert third["status"] == "ok"
        assert third["pre_whitening"] is not None


class TestTranslucidDesignSolidFullFlow:
    """Integration: design + solid + translucid → Branch 2 with TRANSLUCIDNESS_PROMPT appended."""

    def test_translucid_design_appends_translucidness_prompt(self, pipeline, run_dir, sample_image_path, mocker):
        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=True, color_name="azul", is_solid=True, has_translucid=True),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit",
            side_effect=_edit_side_effect,
        )
        mock_pw = mocker.patch.object(
            pipeline.image_editor, "pre_whiten",
            side_effect=_pre_whiten_side_effect,
        )
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["status"] == "ok"
        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None
        # When has_translucid=True, effective_prompt = PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
        expected_prompt = PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
        assert manifest["pre_whitening"]["prompt"] == expected_prompt

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            kw = call.kwargs
            assert "pre_whitened" in str(kw["image_path"])
            assert kw["predominant_color"] == "branco"
            assert kw["is_design"] is True

        assert len(manifest["gemini_results"]) == 4
        assert "fit_outputs" in manifest
        assert "final_outputs" in manifest


class TestNonTranslucidDesignSolidFullFlow:
    """Integration: design + solid + non-translucid → Branch 2 with PRE_WHITEN_PROMPT only."""

    def test_non_translucid_design_skips_translucidness_prompt(self, pipeline, run_dir, sample_image_path, mocker):
        mocker.patch.object(
            pipeline.color_detector, "detect",
            return_value=_make_color_result(is_design=True, color_name="azul", is_solid=True, has_translucid=False),
        )
        mock_edit = mocker.patch.object(
            pipeline.image_editor, "edit",
            side_effect=_edit_side_effect,
        )
        mock_pw = mocker.patch.object(
            pipeline.image_editor, "pre_whiten",
            side_effect=_pre_whiten_side_effect,
        )
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        manifest = pipeline._process_single_image(sample_image_path, run_dir)

        assert manifest["status"] == "ok"
        mock_pw.assert_called_once()
        assert manifest["pre_whitening"] is not None
        # When has_translucid=False and is_design=True, effective_prompt = PRE_WHITEN_PROMPT only
        assert manifest["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT

        assert mock_edit.call_count == 4
        for call in mock_edit.call_args_list:
            kw = call.kwargs
            assert "pre_whitened" in str(kw["image_path"])
            assert kw["predominant_color"] == "branco"
            assert kw["is_design"] is True

        assert len(manifest["gemini_results"]) == 4
        assert "fit_outputs" in manifest
        assert "final_outputs" in manifest


class TestMixedTranslucidRun:
    """Integration: 3 images with different translucid combinations in one run."""

    def test_mixed_translucid_in_single_run(self, pipeline, app_config, mocker):
        img_a = app_config.input_dir / "alpha.png"
        img_b = app_config.input_dir / "beta.png"
        img_c = app_config.input_dir / "gamma.png"
        Image.new("RGB", (4, 4), (200, 0, 0)).save(img_a)
        Image.new("RGB", (4, 4), (0, 0, 200)).save(img_b)
        Image.new("RGB", (4, 4), (0, 200, 0)).save(img_c)

        detect_results = [
            _make_color_result(is_design=True, color_name="vermelho", is_solid=True, has_translucid=True),   # design + solid + translucid → append
            _make_color_result(is_design=True, color_name="azul", is_solid=True, has_translucid=False),      # design + solid + no_translucid → skip
            _make_color_result(is_design=False, color_name="verde", is_solid=False, has_translucid=False),   # photo + no_solid + no_translucid → append
        ]
        mocker.patch.object(pipeline.color_detector, "detect", side_effect=detect_results)
        mocker.patch.object(pipeline.image_editor, "edit", side_effect=_edit_side_effect)
        mocker.patch.object(pipeline.image_editor, "pre_whiten", side_effect=_pre_whiten_side_effect)
        mocker.patch("phantomatte.pipeline.fit_from_images", side_effect=_fit_side_effect)

        run_manifest = pipeline.run()

        assert run_manifest["image_count"] == 3
        first, second, third = run_manifest["images"]

        # Image 1: design + solid + translucid → effective_prompt = PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
        assert first["status"] == "ok"
        assert first["pre_whitening"] is not None
        assert first["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

        # Image 2: design + solid + no_translucid → effective_prompt = PRE_WHITEN_PROMPT only
        assert second["status"] == "ok"
        assert second["pre_whitening"] is not None
        assert second["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT

        # Image 3: photo + no_solid + no_translucid → effective_prompt = PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
        assert third["status"] == "ok"
        assert third["pre_whitening"] is not None
        assert third["pre_whitening"]["prompt"] == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
