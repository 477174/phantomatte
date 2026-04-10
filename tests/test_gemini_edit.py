from __future__ import annotations

from unittest.mock import patch

import pytest
from PIL import Image

from phantomatte.gemini_edit import (
    ILLUSTRATION_PROMPT_TEMPLATE,
    PRE_WHITEN_PROMPT,
    PROMPT_TEMPLATE,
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
        assert PROMPT_TEMPLATE == "Mude a {predominant_color} desse design para {current_color}. "

    def test_illustration_prompt_template_exists(self) -> None:
        assert ILLUSTRATION_PROMPT_TEMPLATE == (
            "Mude o background desse design de {predominant_color} para {current_color}. "
        )

    def test_pre_whiten_prompt_exists(self) -> None:
        assert PRE_WHITEN_PROMPT == "change the background to white"


class TestBuildPrompt:
    def test_build_prompt_default_uses_standard_template(self, app_config) -> None:
        editor = _make_editor(app_config)
        result = editor.build_prompt("azul", "light_gray (#d8d8d8)")
        assert result.startswith("Mude a azul")

    def test_build_prompt_illustration_uses_illustration_template(self, app_config) -> None:
        editor = _make_editor(app_config)
        result = editor.build_prompt("branco", "light_gray (#d8d8d8)", is_illustration=True)
        assert result.startswith("Mude o background desse design de branco")

    def test_build_prompt_is_illustration_false_explicit(self, app_config) -> None:
        editor = _make_editor(app_config)
        result = editor.build_prompt("azul", "light_gray (#d8d8d8)", is_illustration=False)
        assert result.startswith("Mude a azul")


class TestEditIsIllustration:
    def test_edit_passes_is_illustration_to_build_prompt(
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
                is_illustration=True,
            )
            spy.assert_called_once()
            _, kwargs = spy.call_args
            assert kwargs.get("is_illustration") is True

    def test_edit_default_is_illustration_false(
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
            assert kwargs.get("is_illustration") is False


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
            isinstance(c, str) and c == "change the background to white"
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
