from __future__ import annotations

from pathlib import Path

from google import genai
from PIL import Image

from .config import AppConfig
from .models import GeminiEditResult


PROMPT_TEMPLATE = (
    "Mude a {predominant_color} desse design para {current_color}. "
)


class GeminiImageEditor:
    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self.client = genai.Client(api_key=config.gemini_api_key)

    def build_prompt(self, predominant_color: str, current_color: str) -> str:
        return PROMPT_TEMPLATE.format(
            predominant_color=predominant_color,
            current_color=current_color,
        )

    def edit(
        self,
        image_path: Path,
        predominant_color: str,
        color_key: str,
        color_hex: str,
        output_path: Path,
    ) -> GeminiEditResult:
        prompt = self.build_prompt(predominant_color, f"{color_key} ({color_hex})")
        image = Image.open(image_path)

        response = self.client.models.generate_content(
            model=self.config.gemini_model_image_edit,
            contents=[prompt, image],
        )

        saved = False
        for part in response.parts:
            if getattr(part, "inline_data", None) is not None:
                generated = part.as_image()
                output_path.parent.mkdir(parents=True, exist_ok=True)
                generated.save(output_path)
                saved = True
                break

        if not saved:
            raise RuntimeError(f"Gemini did not return an image for {color_key}")

        return GeminiEditResult(
            color_key=color_key,
            color_hex=color_hex,
            prompt=prompt,
            output_path=output_path,
            model=self.config.gemini_model_image_edit,
        )
