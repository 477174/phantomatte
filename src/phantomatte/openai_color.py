from __future__ import annotations

import base64
import json
from pathlib import Path

from openai import OpenAI

from .config import AppConfig
from .models import ColorDetectionResult
from .utils import mime_type_for, read_bytes, write_json


DEVELOPER_PROMPT = (
    "Analyze the image and tell me the predominant color perceived by a human, "
    "classificando em cores simples. A cor predominante se dá pela cor em maior área da imagem. "
    "classifying the predominant color in simple color names. The predominant color is the one that occupies the largest area of the image. "
    "Define this color in the variable 'color_name'. "
    "Define with a boolean value the variable 'is_graphic_design' if the image is a graphic design or not. "
    "Define with a boolean value the variable 'is_background_a_solid_color' if the background of the image is a solid color or not. "
    "Define with a boolean value the variable 'has_translucid_object' if the image contains any translucid or semi-transparent object. "
)

TOOL_NAME = "submit_predominant_color"


class OpenAIColorDetector:
    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self.client = OpenAI(api_key=config.openai_api_key, timeout=config.openai_timeout_seconds)

    def detect(self, image_path: Path, save_dir: Path) -> ColorDetectionResult:
        image_bytes = read_bytes(image_path)
        mime_type = mime_type_for(image_path)
        image_b64 = base64.b64encode(image_bytes).decode("utf-8")
        data_uri = f"data:{mime_type};base64,{image_b64}"

        response = self.client.responses.create(
            model=self.config.openai_model_color,
            instructions=DEVELOPER_PROMPT,
            input=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "input_image",
                            "image_url": data_uri,
                            "detail": self.config.openai_image_detail,
                        },
                    ],
                }
            ],
            tools=[
                {
                    "type": "function",
                    "name": TOOL_NAME,
                    "description": "Return the predominant color in the image and if it's a graphic design or not",
                    "strict": True,
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "justificative_for_color_name": {
                                "type": "string",
                                "description": "A short justificative explaining why the color was classified as predominant",
                            },
                            "color_name": {
                                "type": "string",
                                "description": "The name of the predominant color, in English, simple and short",
                            },
                            "justificative_for_is_graphic_design": {
                                "type": "string",
                                "description": "A short justificative explaining why the image was classified as a graphic design or not",
                            },
                            "is_graphic_design": {
                                "type": "boolean",
                                "description": "Indicates if the image is a graphic design or not",
                            },
                            "justificative_for_is_background_a_solid_color": {
                                "type": "string",
                                "description": "A short justificative explaining why the background was classified as solid color or not",
                            },
                            "is_background_a_solid_color": {
                                "type": "boolean",
                                "description": "Indicates if the background of the image is a solid color or not",
                            },
                            "justificative_for_has_translucid_object": {
                                "type": "string",
                                "description": "A short justificative explaining why the image was classified as having translucid objects or not",
                            },
                            "has_translucid_object": {
                                "type": "boolean",
                                "description": "Indicates if the image contains any translucid or semi-transparent object",
                            },
                        },
                        "required": ["justificative_for_color_name", "color_name", "is_graphic_design", "justificative_for_is_graphic_design", "is_background_a_solid_color", "justificative_for_is_background_a_solid_color", "has_translucid_object", "justificative_for_has_translucid_object"],
                        "additionalProperties": False,
                    },
                }
            ],
            tool_choice={"type": "function", "name": TOOL_NAME},
        )

        function_call = None
        for item in getattr(response, "output", []) or []:
            if getattr(item, "type", None) == "function_call" and getattr(item, "name", None) == TOOL_NAME:
                function_call = item
                break

        if function_call is None:
            raise RuntimeError("OpenAI did not return the required function call")

        raw_arguments = json.loads(function_call.arguments)
        color_name = str(raw_arguments["color_name"]).strip().lower()
        is_graphic_design = bool(raw_arguments.get("is_graphic_design", False))
        is_background_a_solid_color = bool(raw_arguments.get("is_background_a_solid_color", False))
        has_translucid_object = bool(raw_arguments.get("has_translucid_object", False))

        tool_json_path = save_dir / "predominant_color_tool.json"
        write_json(tool_json_path, {"color_name": color_name, "is_graphic_design": is_graphic_design, "is_background_a_solid_color": is_background_a_solid_color, "has_translucid_object": has_translucid_object})

        response_json_path = save_dir / "openai_response_summary.json"
        write_json(
            response_json_path,
            {
                "response_id": getattr(response, "id", None),
                "model": self.config.openai_model_color,
                "tool_name": TOOL_NAME,
                "raw_arguments": raw_arguments,
                "developer_prompt": DEVELOPER_PROMPT,
                "image_path": str(image_path),
            },
        )

        return ColorDetectionResult(
            color_name=color_name,
            model=self.config.openai_model_color,
            prompt=DEVELOPER_PROMPT,
            tool_name=TOOL_NAME,
            raw_arguments=raw_arguments,
            is_graphic_design=is_graphic_design,
            is_background_a_solid_color=is_background_a_solid_color,
            has_translucid_object=has_translucid_object,
            response_id=getattr(response, "id", None),
        )
