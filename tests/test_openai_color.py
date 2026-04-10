from __future__ import annotations

import inspect
import json
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from phantomatte.openai_color import DEVELOPER_PROMPT, OpenAIColorDetector


class MockFunctionCall:
    def __init__(self, arguments: str) -> None:
        self.type = "function_call"
        self.name = "submit_predominant_color"
        self.arguments = arguments


class MockResponse:
    def __init__(self, arguments: str) -> None:
        self.output = [MockFunctionCall(arguments)]
        self.id = "test-response-id"


class TestDeveloperPrompt:
    def test_includes_illustration_context(self) -> None:
        assert "ilustração gráfica" in DEVELOPER_PROMPT

    def test_preserves_original_color_instruction(self) -> None:
        assert "cor predominante" in DEVELOPER_PROMPT


class TestToolSchema:
    def test_has_is_graphic_illustration_property(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        assert "is_graphic_illustration" in source

    def test_is_graphic_illustration_is_boolean(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        idx = source.find("is_graphic_illustration")
        assert idx != -1, "is_graphic_illustration not found in detect source"
        nearby = source[idx : idx + 200]
        assert "boolean" in nearby, f"'boolean' type not found near is_graphic_illustration. Found: {nearby}"


class TestDetect:
    @pytest.fixture()
    def detector(self, app_config) -> OpenAIColorDetector:
        with patch("phantomatte.openai_color.OpenAI"):
            detector = OpenAIColorDetector(app_config)
        return detector

    @pytest.fixture()
    def save_dir(self, tmp_path) -> Path:
        d = tmp_path / "save"
        d.mkdir()
        return d

    def test_returns_is_graphic_illustration_true(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_illustration": true}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_graphic_illustration is True
        assert result.color_name == "azul"

    def test_returns_is_graphic_illustration_false(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "vermelho", "is_graphic_illustration": false}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_graphic_illustration is False
        assert result.color_name == "vermelho"

    def test_saves_is_graphic_illustration_in_json(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_illustration": true}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        detector.detect(sample_image_path, save_dir)

        tool_json = save_dir / "predominant_color_tool.json"
        assert tool_json.exists()
        data = json.loads(tool_json.read_text())
        assert "is_graphic_illustration" in data
        assert data["is_graphic_illustration"] is True

    def test_handles_missing_is_graphic_illustration(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul"}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_graphic_illustration is False
