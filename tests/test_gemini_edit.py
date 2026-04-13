from __future__ import annotations

from unittest.mock import patch

import pytest
from PIL import Image

from phantomatte.gemini_edit import (
    DESIGN_PROMPT_TEMPLATE,
    PRE_WHITEN_PROMPT,
    PROMPT_TEMPLATE,
    TRANSLUCIDNESS_PROMPT,
    GeminiImageEditor,
)


class MockPart:
    def __init__(self, has_inline_data: bool = True) -> None:
        self.inline_data = "data" if has_inline_data else None

    def as_image(self) -> Image.Image:
        return Image.new("RGB", (4, 4), (255, 255, 255))


class MockResponse:
    def __init__(self, parts: list | None = None) -> None:
        self.parts = parts or []


def _make_editor(app_config) -> GeminiImageEditor:
    with patch("phantomatte.gemini_edit.genai.Client"):
        return GeminiImageEditor(app_config)


class TestConstants:
    def test_prompt_template_unchanged(self) -> None:
        assert PROMPT_TEMPLATE == (
            "Adapt the design to make the predominant color be {current_color} instead of {predominant_color}. "
            "Do not distort the design, keep the same shapes and details, only change the colors. "
        )

    def test_design_prompt_template_exists(self) -> None:
        assert DESIGN_PROMPT_TEMPLATE == "Change the background to {current_color} opaque. "

    def test_pre_whiten_prompt_exists(self) -> None:
        assert PRE_WHITEN_PROMPT == (
            "Remove the background and let a png checkered background remain. "
        )

    def test_translucidness_prompt_exists(self) -> None:
        assert TRANSLUCIDNESS_PROMPT == (
            "Consider making it realistic for objects that aren't totally opaque or translucid, "
            "be loyal to them translucidness but also keep the shadows and lighting as realistic as possible. "
        )


class TestBuildPrompt:
    def test_build_prompt_default_uses_standard_template(self, app_config) -> None:
        editor = _make_editor(app_config)
        result = editor.build_prompt("azul", "light_gray (#d8d8d8)")
        assert result.startswith("Adapt the design")

    def test_build_prompt_design_uses_design_template(self, app_config) -> None:
        editor = _make_editor(app_config)
        result = editor.build_prompt("branco", "light_gray (#d8d8d8)", is_design=True)
        assert result.startswith("Change the background to")

    def test_build_prompt_is_design_false_explicit(self, app_config) -> None:
        editor = _make_editor(app_config)
        result = editor.build_prompt("azul", "light_gray (#d8d8d8)", is_design=False)
        assert result.startswith("Adapt the design")


class TestEditIsDesign:
    def test_edit_passes_is_design_to_build_prompt(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse([MockPart()])

        with patch.object(editor, "build_prompt", wraps=editor.build_prompt) as spy:
            editor.edit(
                image_path=sample_image_path,
                predominant_color="branco",
                color_key="light_gray",
                color_hex="#d8d8d8",
                output_path=tmp_path / "out.png",
                is_design=True,
            )
            spy.assert_called_once()
            _, kwargs = spy.call_args
            assert kwargs.get("is_design") is True

    def test_edit_default_is_design_false(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse([MockPart()])

        with patch.object(editor, "build_prompt", wraps=editor.build_prompt) as spy:
            editor.edit(
                image_path=sample_image_path,
                predominant_color="branco",
                color_key="light_gray",
                color_hex="#d8d8d8",
                output_path=tmp_path / "out.png",
            )
            spy.assert_called_once()
            _, kwargs = spy.call_args
            assert kwargs.get("is_design") is False


class TestPreWhiten:
    def test_pre_whiten_calls_gemini_with_correct_prompt(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse([MockPart()])

        output = tmp_path / "whitened.png"
        editor.pre_whiten(sample_image_path, output)

        call_args = editor.client.models.generate_content.call_args
        assert call_args is not None
        _, kwargs = call_args
        contents = kwargs.get("contents") or call_args[1].get("contents")
        assert any(
            isinstance(c, str) and c == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
            for c in contents
        )

    def test_pre_whiten_saves_image_and_returns_path(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse([MockPart()])

        output = tmp_path / "subdir" / "whitened.png"
        result = editor.pre_whiten(sample_image_path, output)

        assert result == output
        assert output.exists()

    def test_pre_whiten_raises_on_no_image(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse(
            [MockPart(has_inline_data=False)]
        )

        with pytest.raises(RuntimeError, match="Gemini did not return a pre-whitened image"):
            editor.pre_whiten(sample_image_path, tmp_path / "whitened.png")


class TestPreWhitenTranslucidnessPrompt:
    def test_appends_translucidness_when_translucid_and_design(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse([MockPart()])

        editor.pre_whiten(
            sample_image_path, tmp_path / "out.png",
            has_translucid_object=True, is_graphic_design=True,
        )

        call_args = editor.client.models.generate_content.call_args
        _, kwargs = call_args
        contents = kwargs.get("contents") or call_args[1].get("contents")
        prompt = next(c for c in contents if isinstance(c, str))
        assert prompt == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

    def test_appends_translucidness_when_translucid_and_photo(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse([MockPart()])

        editor.pre_whiten(
            sample_image_path, tmp_path / "out.png",
            has_translucid_object=True, is_graphic_design=False,
        )

        call_args = editor.client.models.generate_content.call_args
        _, kwargs = call_args
        contents = kwargs.get("contents") or call_args[1].get("contents")
        prompt = next(c for c in contents if isinstance(c, str))
        assert prompt == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

    def test_appends_translucidness_when_no_translucid_and_photo(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse([MockPart()])

        editor.pre_whiten(
            sample_image_path, tmp_path / "out.png",
            has_translucid_object=False, is_graphic_design=False,
        )

        call_args = editor.client.models.generate_content.call_args
        _, kwargs = call_args
        contents = kwargs.get("contents") or call_args[1].get("contents")
        prompt = next(c for c in contents if isinstance(c, str))
        assert prompt == PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

    def test_skips_translucidness_when_no_translucid_and_design(
        self, app_config, sample_image_path, tmp_path
    ) -> None:
        editor = _make_editor(app_config)
        editor.client.models.generate_content.return_value = MockResponse([MockPart()])

        editor.pre_whiten(
            sample_image_path, tmp_path / "out.png",
            has_translucid_object=False, is_graphic_design=True,
        )

        call_args = editor.client.models.generate_content.call_args
        _, kwargs = call_args
        contents = kwargs.get("contents") or call_args[1].get("contents")
        prompt = next(c for c in contents if isinstance(c, str))
        assert prompt == PRE_WHITEN_PROMPT
