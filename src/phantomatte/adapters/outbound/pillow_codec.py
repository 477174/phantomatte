"""PillowCodec — ImageCodecPort implementation backed by PIL.

Normalizes any decodable input to an RGB/RGBA uint8 RasterImage and never lets a
raw PIL exception cross the port boundary (raises CodecError instead).
"""

from __future__ import annotations

import io

import numpy as np
from PIL import Image, UnidentifiedImageError

from ...domain.errors import CodecError
from ...domain.models import RasterImage


class PillowCodec:
    def decode(self, data: bytes) -> RasterImage:
        if not data:
            raise CodecError("cannot decode empty byte string")
        try:
            with Image.open(io.BytesIO(data)) as im:
                im.load()  # force full read so truncation is caught here
                if im.mode in ("RGBA", "LA") or "transparency" in im.info:
                    im = im.convert("RGBA")
                else:
                    im = im.convert("RGB")
                pixels = np.asarray(im, dtype=np.uint8).copy()
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise CodecError(f"failed to decode image: {exc}") from exc
        return RasterImage(pixels=pixels)

    def encode(self, image: RasterImage, fmt: str = "PNG") -> bytes:
        mode = "RGBA" if image.has_alpha else "RGB"
        try:
            pil = Image.fromarray(np.ascontiguousarray(image.pixels), mode)
            buf = io.BytesIO()
            pil.save(buf, format=fmt)
            return buf.getvalue()
        except (OSError, ValueError, KeyError) as exc:
            raise CodecError(f"failed to encode image: {exc}") from exc
