from __future__ import annotations

import base64
import json
from pathlib import Path

from openai import OpenAI

from .config import AppConfig
from .models import ColorDetectionResult
from .utils import mime_type_for, read_bytes, write_json


DEVELOPER_PROMPT = (
    "Analise a imagem e me diga a cor predominante percebida por um humano, "
    "classificando em cores simples. A cor predominante se dá pela cor em maior área da imagem. "
    "Defina essa cor na variável 'color_name'. "
    "Defina com valor booleano a variável 'is_graphic_design' se a imagem for uma design gráfico ou não."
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
                    "description": "Retorne a cor predominante simples para a imagem.",
                    "strict": True,
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "justificative_for_color_name": {
                                "type": "string",
                                "description": "Uma justificativa curta explicando por que a cor foi classificada como predominante",
                            },
                            "color_name": {
                                "type": "string",
                                "description": "O nome da cor predominante, em português, simples e curto",
                            },
                            "justificative_for_is_graphic_design": {
                                "type": "string",
                                "description": "Uma justificativa curta explicando por que a imagem foi classificada como design gráfico ou não",
                            },
                            "is_graphic_design": {
                                "type": "boolean",
                                "description": "Indica se a imagem é uma design gráfico ou não",
                            },
                        },
                        "required": ["justificative_for_color_name", "color_name", "is_graphic_design", "justificative_for_is_graphic_design"],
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

        tool_json_path = save_dir / "predominant_color_tool.json"
        write_json(tool_json_path, {"color_name": color_name, "is_graphic_design": is_graphic_design})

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
            response_id=getattr(response, "id", None),
        )
