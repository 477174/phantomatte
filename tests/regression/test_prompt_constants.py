"""A2 — frozen prompt strings, tool name, color targets, AND the OpenAI tool schema.

These strings/structures are the contract with the LLM providers; silent edits
degrade output quality without any code-level failure. The schema is captured
from the actual payload sent to the SDK (openai_color.py:58-99) so a refactor
that moves prompt assembly into adapters cannot silently change it.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

from phantomatte.config import DEFAULT_COLOR_TARGETS
from phantomatte.gemini_edit import (
    PROMPT_TEMPLATE,
    DESIGN_PROMPT_TEMPLATE,
    PRE_WHITEN_PROMPT,
    TRANSLUCIDNESS_PROMPT,
)
from phantomatte.openai_color import DEVELOPER_PROMPT, TOOL_NAME, OpenAIColorDetector


# ---------- Gemini prompt constants ----------


def test_prompt_template_exact():
    assert PROMPT_TEMPLATE == (
        "In this design change the color {predominant_color} to {current_color}."
    )


def test_design_prompt_template_exact():
    assert DESIGN_PROMPT_TEMPLATE == "Change the background to {current_color} opaque. "


def test_pre_whiten_prompt_exact():
    assert PRE_WHITEN_PROMPT == (
        "Remove the background and let a png checkered background remain. "
    )


def test_translucidness_prompt_exact():
    assert TRANSLUCIDNESS_PROMPT == (
        "Consider making it realistic for objects that aren't totally opaque or translucid, "
        "be loyal to them translucidness but also keep the shadows and lighting as realistic as possible. "
    )


def test_non_design_prompt_keeps_predominant_color():
    """Guards the branch-1 contract: predominant_color MUST reach the prompt."""
    out = PROMPT_TEMPLATE.format(predominant_color="azul", current_color="#d8d8d8")
    assert "azul" in out and "#d8d8d8" in out


def test_design_prompt_drops_predominant_color():
    out = DESIGN_PROMPT_TEMPLATE.format(current_color="#d8d8d8")
    assert "#d8d8d8" in out and "{predominant_color}" not in out


# ---------- OpenAI developer prompt + tool name ----------


def test_developer_prompt_exact():
    assert DEVELOPER_PROMPT == (
        "Analyze the image and tell me the predominant color perceived by a human, "
        "classifying the predominant color in simple color names. The predominant color is the one that occupies the largest area of the image. "
        "Define this color in the variable 'color_name'. "
        "Define with a boolean value the variable 'is_graphic_design' if the image is a graphic design or not. "
        "Define with a boolean value the variable 'is_background_a_solid_color' if the background of the image is a solid color or not. "
        "Define with a boolean value the variable 'has_translucid_object' if the image contains any translucid or semi-transparent object. "
    )


def test_tool_name_exact():
    assert TOOL_NAME == "submit_predominant_color"


# ---------- color targets ----------


def test_default_color_targets_exact_and_ordered():
    assert DEFAULT_COLOR_TARGETS == (
        ("light_gray", "#d8d8d8"),
        ("dark_gray", "#2A2A2A"),
        ("green", "#00b45a"),
        ("pink", "#f26fb0"),
    )


# ---------- OpenAI tool schema (captured from the actual SDK payload) ----------


class _CapturingResponses:
    def __init__(self, sink):
        self._sink = sink

    def create(self, **kwargs):
        self._sink["kwargs"] = kwargs
        raise RuntimeError("stop-after-capture")


class _CapturingClient:
    def __init__(self, sink):
        self.responses = _CapturingResponses(sink)


def _capture_tool_schema(tmp_path, app_config):
    detector = OpenAIColorDetector(app_config)
    sink: dict = {}
    detector.client = _CapturingClient(sink)
    img = tmp_path / "x.png"
    Image.fromarray(np.zeros((2, 2, 3), dtype=np.uint8)).save(img)
    try:
        detector.detect(img, tmp_path)
    except RuntimeError:
        pass
    tools = sink["kwargs"]["tools"]
    assert len(tools) == 1
    return tools[0]


def test_tool_schema_property_names(tmp_path, app_config):
    tool = _capture_tool_schema(tmp_path, app_config)
    assert tool["name"] == "submit_predominant_color"
    props = tool["parameters"]["properties"]
    assert set(props.keys()) == {
        "justificative_for_color_name",
        "color_name",
        "justificative_for_is_graphic_design",
        "is_graphic_design",
        "justificative_for_is_background_a_solid_color",
        "is_background_a_solid_color",
        "justificative_for_has_translucid_object",
        "has_translucid_object",
    }


def test_tool_schema_required_list_and_order(tmp_path, app_config):
    tool = _capture_tool_schema(tmp_path, app_config)
    assert tool["parameters"]["required"] == [
        "justificative_for_color_name",
        "color_name",
        "is_graphic_design",
        "justificative_for_is_graphic_design",
        "is_background_a_solid_color",
        "justificative_for_is_background_a_solid_color",
        "has_translucid_object",
        "justificative_for_has_translucid_object",
    ]


def test_tool_schema_additional_properties_false_and_boolean_types(tmp_path, app_config):
    tool = _capture_tool_schema(tmp_path, app_config)
    params = tool["parameters"]
    assert params["additionalProperties"] is False
    props = params["properties"]
    for flag in ("is_graphic_design", "is_background_a_solid_color", "has_translucid_object"):
        assert props[flag]["type"] == "boolean"
