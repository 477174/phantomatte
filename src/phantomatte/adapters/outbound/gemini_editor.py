"""GeminiImageEditor — ImageEditorPort backed by google-genai.

RasterImage in / RasterImage out; prompt assembly lives here (prompts.py).
Never leaks SDK/PIL exceptions: raises EditError instead.
"""

from __future__ import annotations

import io
from typing import Any

import numpy as np
from PIL import Image

from ...domain.errors import EditError
from ...domain.models import ColorTarget, PreWhitenResult, RasterImage, RecolorResult
from . import prompts


class GeminiImageEditor:
    def __init__(self, api_key: str, model: str, client: Any | None = None) -> None:
        self.model = model
        if client is not None:
            self.client = client
        else:
            from google import genai

            self.client = genai.Client(api_key=api_key)

    # ----- helpers -----

    @staticmethod
    def _to_pil(image: RasterImage) -> Image.Image:
        mode = "RGBA" if image.has_alpha else "RGB"
        return Image.fromarray(np.ascontiguousarray(image.pixels), mode)

    @staticmethod
    def _coerce_to_array(generated: Any, inline_data: Any) -> np.ndarray:
        """Normalize whatever Gemini returns into an (H,W,C) uint8 array.

        ``part.as_image()`` may return a PIL image OR a ``genai.types.Image``
        wrapper (which numpy cannot convert directly). Handle both, with a raw
        ``inline_data.data`` bytes fallback.
        """
        # 1) genai Image wrapper carrying raw bytes.
        raw = getattr(generated, "image_bytes", None)
        if raw is None and inline_data is not None:
            raw = getattr(inline_data, "data", None)
        if isinstance(raw, (bytes, bytearray)):
            with Image.open(io.BytesIO(bytes(raw))) as im:
                return np.asarray(im.convert("RGBA" if im.mode in ("RGBA", "LA") else "RGB"), np.uint8)
        # 2) PIL image (or anything PIL-like / array-like).
        try:
            return np.asarray(generated, dtype=np.uint8)
        except (TypeError, ValueError) as exc:
            raise EditError(f"could not read Gemini image payload: {exc}") from exc

    def _extract_image(self, response: Any, error_msg: str) -> RasterImage:
        parts = getattr(response, "parts", None) or []
        for part in parts:
            if getattr(part, "inline_data", None) is not None:
                generated = part.as_image()
                arr = self._coerce_to_array(generated, part.inline_data).copy()
                return RasterImage(pixels=arr)
        raise EditError(error_msg)

    def _generate(self, prompt: str, image: RasterImage, error_msg: str) -> RasterImage:
        try:
            response = self.client.models.generate_content(
                model=self.model, contents=[prompt, self._to_pil(image)]
            )
        except EditError:
            raise
        except Exception as exc:  # SDK/network error → typed boundary error
            raise EditError(f"Gemini call failed: {exc}") from exc
        return self._extract_image(response, error_msg)

    # ----- port methods -----

    def recolor(
        self,
        image: RasterImage,
        *,
        predominant_color: str,
        target: ColorTarget,
        is_design: bool,
    ) -> RecolorResult:
        prompt = prompts.build_recolor_prompt(predominant_color, target.hex, is_design)
        out = self._generate(prompt, image, f"Gemini did not return an image for {target.key}")
        return RecolorResult(
            image=out,
            prompt=prompt,
            color_key=target.key,
            color_hex=target.hex,
            model=self.model,
        )

    def pre_whiten(
        self,
        image: RasterImage,
        *,
        has_translucid_object: bool,
        is_graphic_design: bool,
    ) -> PreWhitenResult:
        prompt = prompts.build_pre_whiten_prompt(has_translucid_object, is_graphic_design)
        out = self._generate(prompt, image, "Gemini did not return a pre-whitened image")
        return PreWhitenResult(image=out, prompt=prompt, model=self.model)
