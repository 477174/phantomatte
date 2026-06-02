"""OpenAIColorClassifier — ColorClassifierPort backed by the OpenAI Responses API.

RasterImage in / ColorClassification out. No disk writes (the use case records
artifacts via ArtifactSinkPort). Never leaks SDK exceptions: raises
ClassificationError.
"""
from __future__ import annotations

import base64
import io
import json
from typing import Any

import numpy as np
from PIL import Image

from ...domain.errors import ClassificationError
from ...domain.models import ColorClassification, RasterImage
from . import prompts

TOOL_NAME = prompts.TOOL_NAME

_TOOL_SCHEMA = {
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
        "required": [
            "justificative_for_color_name",
            "color_name",
            "is_graphic_design",
            "justificative_for_is_graphic_design",
            "is_background_a_solid_color",
            "justificative_for_is_background_a_solid_color",
            "has_translucid_object",
            "justificative_for_has_translucid_object",
        ],
        "additionalProperties": False,
    },
}


class OpenAIColorClassifier:
    def __init__(
        self,
        api_key: str,
        model: str,
        image_detail: str = "high",
        timeout_seconds: int = 120,
        client: Any | None = None,
    ) -> None:
        self.model = model
        self.image_detail = image_detail
        # raw arguments of the last successful call (for optional sink recording)
        self.last_raw_arguments: dict | None = None
        self.last_response_id: str | None = None
        if client is not None:
            self.client = client
        else:
            from openai import OpenAI

            self.client = OpenAI(api_key=api_key, timeout=timeout_seconds)

    @staticmethod
    def _data_uri(image: RasterImage) -> str:
        mode = "RGBA" if image.has_alpha else "RGB"
        pil = Image.fromarray(np.ascontiguousarray(image.pixels), mode)
        buf = io.BytesIO()
        pil.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode("utf-8")
        return f"data:image/png;base64,{b64}"

    def classify(self, image: RasterImage) -> ColorClassification:
        data_uri = self._data_uri(image)
        try:
            response = self.client.responses.create(
                model=self.model,
                instructions=prompts.DEVELOPER_PROMPT,
                input=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "input_image",
                                "image_url": data_uri,
                                "detail": self.image_detail,
                            }
                        ],
                    }
                ],
                tools=[_TOOL_SCHEMA],
                tool_choice={"type": "function", "name": TOOL_NAME},
            )
        except Exception as exc:
            raise ClassificationError(f"OpenAI call failed: {exc}") from exc

        function_call = None
        for item in getattr(response, "output", []) or []:
            if (
                getattr(item, "type", None) == "function_call"
                and getattr(item, "name", None) == TOOL_NAME
            ):
                function_call = item
                break
        if function_call is None:
            raise ClassificationError("OpenAI did not return the required function call")

        try:
            raw = json.loads(function_call.arguments)
        except (json.JSONDecodeError, TypeError) as exc:
            raise ClassificationError(f"could not parse tool arguments: {exc}") from exc

        self.last_raw_arguments = raw
        self.last_response_id = getattr(response, "id", None)

        return ColorClassification(
            color_name=str(raw["color_name"]).strip().lower(),
            is_graphic_design=bool(raw.get("is_graphic_design", False)),
            is_background_a_solid_color=bool(raw.get("is_background_a_solid_color", False)),
            has_translucid_object=bool(raw.get("has_translucid_object", False)),
        )
