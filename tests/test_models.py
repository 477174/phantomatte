import pytest
from phantomatte.models import ColorDetectionResult


class TestColorDetectionResult:
    """Tests for ColorDetectionResult dataclass."""

    def test_color_detection_result_has_is_graphic_illustration_field(self):
        """Test that is_graphic_illustration field exists and can be set to True."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-4.1-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
            is_graphic_illustration=True,
        )
        assert result.is_graphic_illustration is True

    def test_color_detection_result_is_graphic_illustration_defaults_false(self):
        """Test that is_graphic_illustration defaults to False when not provided."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-4.1-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
        )
        assert result.is_graphic_illustration is False

    def test_color_detection_result_to_dict_includes_is_graphic_illustration(self):
        """Test that to_dict() includes the is_graphic_illustration field."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-4.1-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
            is_graphic_illustration=True,
        )
        result_dict = result.to_dict()
        assert "is_graphic_illustration" in result_dict
        assert result_dict["is_graphic_illustration"] is True

    def test_color_detection_result_backward_compatibility(self):
        """Test backward compatibility: old code without is_graphic_illustration still works."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-4.1-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
        )
        assert result.is_graphic_illustration is False
        result_dict = result.to_dict()
        assert result_dict["is_graphic_illustration"] is False
