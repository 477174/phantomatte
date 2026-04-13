from phantomatte.models import ColorDetectionResult


class TestColorDetectionResult:
    """Tests for ColorDetectionResult dataclass."""

    def test_color_detection_result_has_is_graphic_design_field(self):
        """Test that is_graphic_design field exists and can be set to True."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
            is_graphic_design=True,
        )
        assert result.is_graphic_design is True

    def test_color_detection_result_is_graphic_design_defaults_false(self):
        """Test that is_graphic_design defaults to False when not provided."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
        )
        assert result.is_graphic_design is False

    def test_color_detection_result_to_dict_includes_is_graphic_design(self):
        """Test that to_dict() includes the is_graphic_design field."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
            is_graphic_design=True,
        )
        result_dict = result.to_dict()
        assert "is_graphic_design" in result_dict
        assert result_dict["is_graphic_design"] is True

    def test_color_detection_result_backward_compatibility(self):
        """Test backward compatibility: old code without is_graphic_design still works."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
        )
        assert result.is_graphic_design is False
        result_dict = result.to_dict()
        assert result_dict["is_graphic_design"] is False

    def test_color_detection_result_has_is_background_a_solid_color_field(self):
        """Test that is_background_a_solid_color field exists and can be set to True."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
            is_background_a_solid_color=True,
        )
        assert result.is_background_a_solid_color is True

    def test_color_detection_result_is_background_a_solid_color_defaults_false(self):
        """Test that is_background_a_solid_color defaults to False when not provided."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
        )
        assert result.is_background_a_solid_color is False

    def test_color_detection_result_to_dict_includes_is_background_a_solid_color(self):
        """Test that to_dict() includes the is_background_a_solid_color field."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
            is_background_a_solid_color=True,
        )
        result_dict = result.to_dict()
        assert "is_background_a_solid_color" in result_dict
        assert result_dict["is_background_a_solid_color"] is True

    def test_color_detection_result_backward_compatibility_with_solid_color(self):
        """Test backward compatibility: old code without is_background_a_solid_color still works."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
        )
        assert result.is_graphic_design is False
        assert result.is_background_a_solid_color is False

    def test_color_detection_result_has_has_translucid_object_field(self):
        """Test that has_translucid_object field exists and can be set to True."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
            has_translucid_object=True,
        )
        assert result.has_translucid_object is True

    def test_color_detection_result_has_translucid_object_defaults_false(self):
        """Test that has_translucid_object defaults to False when not provided."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
        )
        assert result.has_translucid_object is False

    def test_color_detection_result_to_dict_includes_has_translucid_object(self):
        """Test that to_dict() includes the has_translucid_object field."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
            has_translucid_object=True,
        )
        result_dict = result.to_dict()
        assert "has_translucid_object" in result_dict
        assert result_dict["has_translucid_object"] is True

    def test_color_detection_result_backward_compatibility_with_translucid_object(self):
        """Test backward compatibility: old code without has_translucid_object still works."""
        result = ColorDetectionResult(
            color_name="azul",
            model="gpt-5-nano",
            prompt="detect color",
            tool_name="submit_predominant_color",
            raw_arguments={},
        )
        assert result.is_graphic_design is False
        assert result.is_background_a_solid_color is False
        assert result.has_translucid_object is False
