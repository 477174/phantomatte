from __future__ import annotations

from pathlib import Path
from typing import Any

from google import genai
from PIL import Image

from .config import AppConfig
from .models import GeminiEditResult


PROMPT_TEMPLATE = (
    "Adapt the design to make the predominant color be {current_color} instead of {predominant_color}. "
    "Do not distort the design, keep the same shapes and details, only change the colors. "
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

class GeminiImageEditor:
    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self.client = genai.Client(api_key=config.gemini_api_key)

    def build_prompt(
        self,
        predominant_color: str,
        current_color: str,
        is_design: bool = False,
    ) -> str:
        template = DESIGN_PROMPT_TEMPLATE if is_design else PROMPT_TEMPLATE
        return template.format(
            predominant_color=predominant_color,
            current_color=current_color,
        )

    def _save_response_image(
        self, response: Any, output_path: Path, error_msg: str
    ) -> None:
        for part in response.parts:
            if getattr(part, "inline_data", None) is not None:
                generated = part.as_image()
                output_path.parent.mkdir(parents=True, exist_ok=True)
                generated.save(output_path)
                return
        raise RuntimeError(error_msg)

    def edit(
        self,
        image_path: Path,
        predominant_color: str,
        color_key: str,
        color_hex: str,
        output_path: Path,
        is_design: bool = False,
    ) -> GeminiEditResult:
        prompt = self.build_prompt(
            predominant_color,
            f"{color_hex}",
            is_design=is_design,
        )
        image = Image.open(image_path)

        response = self.client.models.generate_content(
            model=self.config.gemini_model_image_edit,
            contents=[prompt, image],
        )

        self._save_response_image(
            response, output_path, f"Gemini did not return an image for {color_key}"
        )

        return GeminiEditResult(
            color_key=color_key,
            color_hex=color_hex,
            prompt=prompt,
            output_path=output_path,
            model=self.config.gemini_model_image_edit,
        )

    def pre_whiten(
        self,
        image_path: Path,
        output_path: Path,
        has_translucid_object: bool = False,
        is_graphic_design: bool = False,
    ) -> Path:
        image = Image.open(image_path)

        skip_translucidness = not has_translucid_object and is_graphic_design
        prompt = PRE_WHITEN_PROMPT if skip_translucidness else PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT

        response = self.client.models.generate_content(
            model=self.config.gemini_model_image_edit,
            contents=[prompt, image],
        )

        self._save_response_image(
            response, output_path, "Gemini did not return a pre-whitened image"
        )

        return output_path
