from __future__ import annotations

from pathlib import Path
from typing import Any

from google import genai
from PIL import Image

from .config import AppConfig
from .models import GeminiEditResult


PROMPT_TEMPLATE = (
    "Mude a {predominant_color} desse design para {current_color}. "
)

ILLUSTRATION_PROMPT_TEMPLATE = (
    "Mude o background desse design de {predominant_color} para {current_color}. "
)

PRE_WHITEN_PROMPT = "change the background to white"


class GeminiImageEditor:
    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self.client = genai.Client(api_key=config.gemini_api_key)

    def build_prompt(
        self,
        predominant_color: str,
        current_color: str,
        is_illustration: bool = False,
    ) -> str:
        template = ILLUSTRATION_PROMPT_TEMPLATE if is_illustration else PROMPT_TEMPLATE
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
        is_illustration: bool = False,
    ) -> GeminiEditResult:
        prompt = self.build_prompt(
            predominant_color,
            f"{color_key} ({color_hex})",
            is_illustration=is_illustration,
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

    def pre_whiten(self, image_path: Path, output_path: Path) -> Path:
        image = Image.open(image_path)

        response = self.client.models.generate_content(
            model=self.config.gemini_model_image_edit,
            contents=[PRE_WHITEN_PROMPT, image],
        )

        self._save_response_image(
            response, output_path, "Gemini did not return a pre-whitened image"
        )

        return output_path
