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
    def test_includes_design_context(self) -> None:
        assert "graphic design" in DEVELOPER_PROMPT

    def test_preserves_original_color_instruction(self) -> None:
        assert "predominant color" in DEVELOPER_PROMPT

    def test_includes_solid_color_context(self) -> None:
        assert "is_background_a_solid_color" in DEVELOPER_PROMPT

    def test_includes_translucid_object_context(self) -> None:
        assert "has_translucid_object" in DEVELOPER_PROMPT


class TestToolSchema:
    def test_has_is_graphic_design_property(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        assert "is_graphic_design" in source

    def test_is_graphic_design_is_boolean(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        idx = source.find('"is_graphic_design"')
        assert idx != -1, "is_graphic_design not found in detect source"
        nearby = source[idx : idx + 200]
        assert "boolean" in nearby, f"'boolean' type not found near is_graphic_design. Found: {nearby}"

    def test_has_is_background_a_solid_color_property(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        assert "is_background_a_solid_color" in source

    def test_is_background_a_solid_color_is_boolean(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        idx = source.find('"is_background_a_solid_color"')
        assert idx != -1, "is_background_a_solid_color not found in detect source"
        nearby = source[idx : idx + 200]
        assert "boolean" in nearby, f"'boolean' type not found near is_background_a_solid_color. Found: {nearby}"

    def test_has_justificative_for_solid_color_property(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        assert "justificative_for_is_background_a_solid_color" in source

    def test_schema_required_includes_solid_color_fields(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        req_start = source.find('"required"')
        assert req_start != -1, "required array not found in detect source"
        req_section = source[req_start : req_start + 500]
        assert "is_background_a_solid_color" in req_section, "is_background_a_solid_color not in required"
        assert "justificative_for_is_background_a_solid_color" in req_section, "justificative not in required"

    def test_has_has_translucid_object_property(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        assert "has_translucid_object" in source

    def test_has_translucid_object_is_boolean(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        idx = source.find('"has_translucid_object"')
        assert idx != -1, "has_translucid_object not found in detect source"
        nearby = source[idx : idx + 200]
        assert "boolean" in nearby, f"'boolean' type not found near has_translucid_object. Found: {nearby}"

    def test_has_justificative_for_translucid_object_property(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        assert "justificative_for_has_translucid_object" in source

    def test_schema_required_includes_translucid_object_fields(self) -> None:
        source = inspect.getsource(OpenAIColorDetector.detect)
        req_start = source.find('"required"')
        assert req_start != -1, "required array not found in detect source"
        req_section = source[req_start : req_start + 500]
        assert "has_translucid_object" in req_section, "has_translucid_object not in required"
        assert "justificative_for_has_translucid_object" in req_section, "justificative not in required"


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

    def test_returns_is_graphic_design_true(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_design": true}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_graphic_design is True
        assert result.color_name == "azul"

    def test_returns_is_graphic_design_false(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "vermelho", "is_graphic_design": false}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_graphic_design is False
        assert result.color_name == "vermelho"

    def test_saves_is_graphic_design_in_json(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_design": true}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        detector.detect(sample_image_path, save_dir)

        tool_json = save_dir / "predominant_color_tool.json"
        assert tool_json.exists()
        data = json.loads(tool_json.read_text())
        assert "is_graphic_design" in data
        assert data["is_graphic_design"] is True

    def test_handles_missing_is_graphic_design(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul"}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_graphic_design is False

    def test_returns_is_background_a_solid_color_true(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_design": true, "is_background_a_solid_color": true}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_background_a_solid_color is True

    def test_returns_is_background_a_solid_color_false(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_design": true, "is_background_a_solid_color": false}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_background_a_solid_color is False

    def test_saves_is_background_a_solid_color_in_json(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_design": true, "is_background_a_solid_color": true}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        detector.detect(sample_image_path, save_dir)

        tool_json = save_dir / "predominant_color_tool.json"
        assert tool_json.exists()
        data = json.loads(tool_json.read_text())
        assert "is_background_a_solid_color" in data
        assert data["is_background_a_solid_color"] is True

    def test_handles_missing_is_background_a_solid_color(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul"}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.is_background_a_solid_color is False

    def test_returns_has_translucid_object_true(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_design": true, "is_background_a_solid_color": true, "has_translucid_object": true}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.has_translucid_object is True

    def test_returns_has_translucid_object_false(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_design": true, "is_background_a_solid_color": true, "has_translucid_object": false}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.has_translucid_object is False

    def test_saves_has_translucid_object_in_json(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul", "is_graphic_design": true, "is_background_a_solid_color": true, "has_translucid_object": true}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        detector.detect(sample_image_path, save_dir)

        tool_json = save_dir / "predominant_color_tool.json"
        assert tool_json.exists()
        data = json.loads(tool_json.read_text())
        assert "has_translucid_object" in data
        assert data["has_translucid_object"] is True

    def test_handles_missing_has_translucid_object(
        self, detector: OpenAIColorDetector, sample_image_path: Path, save_dir: Path
    ) -> None:
        mock_response = MockResponse('{"color_name": "azul"}')
        detector.client.responses.create = MagicMock(return_value=mock_response)

        result = detector.detect(sample_image_path, save_dir)

        assert result.has_translucid_object is False
