"""Frozen LLM prompt constants (guarded by tests/regression/test_prompt_constants.py).

Moved here from gemini_edit/openai_color during the hexagonal refactor; values
are byte-for-byte identical to the originals.
"""
from __future__ import annotations

# ---- Gemini image-edit prompts ----

PROMPT_TEMPLATE = (
    "In this design change the color {predominant_color} to {current_color}."
)

DESIGN_PROMPT_TEMPLATE = (
    "Change the background to {current_color} opaque. "
)

PRE_WHITEN_PROMPT = (
    "Remove the background and let a png checkered background remain. "
)

TRANSLUCIDNESS_PROMPT = (
    "Consider making it realistic for objects that aren't totally opaque or translucid, "
    "be loyal to them translucidness but also keep the shadows and lighting as realistic as possible. "
)

# ---- OpenAI classifier prompt + tool ----

DEVELOPER_PROMPT = (
    "Analyze the image and tell me the predominant color perceived by a human, "
    "classifying the predominant color in simple color names. The predominant color is the one that occupies the largest area of the image. "
    "Define this color in the variable 'color_name'. "
    "Define with a boolean value the variable 'is_graphic_design' if the image is a graphic design or not. "
    "Define with a boolean value the variable 'is_background_a_solid_color' if the background of the image is a solid color or not. "
    "Define with a boolean value the variable 'has_translucid_object' if the image contains any translucid or semi-transparent object. "
)

TOOL_NAME = "submit_predominant_color"


def build_recolor_prompt(predominant_color: str, current_color: str, is_design: bool) -> str:
    template = DESIGN_PROMPT_TEMPLATE if is_design else PROMPT_TEMPLATE
    return template.format(predominant_color=predominant_color, current_color=current_color)


def build_pre_whiten_prompt(has_translucid_object: bool, is_graphic_design: bool) -> str:
    skip_translucidness = not has_translucid_object and is_graphic_design
    return PRE_WHITEN_PROMPT if skip_translucidness else PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
