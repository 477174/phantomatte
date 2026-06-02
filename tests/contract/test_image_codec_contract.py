"""C1 — ImageCodecPort contract suite.

Parametrizable over any ImageCodecPort implementation. Currently runs against
PillowCodec.
"""

from __future__ import annotations

import io

import numpy as np
import pytest
from PIL import Image

from phantomatte.adapters.outbound.pillow_codec import PillowCodec
from phantomatte.domain.errors import CodecError
from phantomatte.domain.models import RasterImage


@pytest.fixture(params=[PillowCodec])
def codec(request):
    return request.param()


def _png_bytes(arr: np.ndarray, mode: str) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(arr, mode).save(buf, format="PNG")
    return buf.getvalue()


def test_decode_rgb_png(codec):
    arr = np.random.default_rng(1).integers(0, 256, (8, 10, 3), dtype=np.uint8)
    img = codec.decode(_png_bytes(arr, "RGB"))
    assert isinstance(img, RasterImage)
    assert img.size == (10, 8)  # (w, h)
    assert img.pixels.shape[-1] in (3, 4)


def test_decode_rgba_preserves_alpha(codec):
    arr = np.random.default_rng(2).integers(0, 256, (6, 6, 4), dtype=np.uint8)
    img = codec.decode(_png_bytes(arr, "RGBA"))
    assert img.pixels.shape == (6, 6, 4)
    assert np.array_equal(img.pixels[..., 3], arr[..., 3])


def test_encode_decode_roundtrip_png_rgba(codec):
    arr = np.random.default_rng(3).integers(0, 256, (12, 9, 4), dtype=np.uint8)
    img = RasterImage(pixels=arr)
    data = codec.encode(img, fmt="PNG")
    back = codec.decode(data)
    assert np.array_equal(back.pixels, arr)


def test_encode_decode_roundtrip_png_rgb(codec):
    arr = np.random.default_rng(4).integers(0, 256, (5, 7, 3), dtype=np.uint8)
    data = codec.encode(RasterImage(pixels=arr), fmt="PNG")
    back = codec.decode(data)
    assert np.array_equal(back.pixels[..., :3], arr)


def test_decode_grayscale_normalized_to_rgb(codec):
    arr = np.random.default_rng(5).integers(0, 256, (8, 8), dtype=np.uint8)
    img = codec.decode(_png_bytes(arr, "L"))
    assert img.pixels.shape[-1] in (3, 4)


def test_decode_palette_normalized(codec):
    pil = Image.fromarray(
        np.random.default_rng(6).integers(0, 256, (8, 8, 3), dtype=np.uint8), "RGB"
    ).convert("P")
    buf = io.BytesIO()
    pil.save(buf, format="PNG")
    img = codec.decode(buf.getvalue())
    assert img.pixels.shape[-1] in (3, 4)
    assert img.size == (8, 8)


def test_decode_garbage_raises_codec_error(codec):
    with pytest.raises(CodecError):
        codec.decode(b"not an image at all")


def test_decode_zero_bytes_raises_codec_error(codec):
    with pytest.raises(CodecError):
        codec.decode(b"")


def test_decode_truncated_png_raises_codec_error(codec):
    arr = np.zeros((8, 8, 3), dtype=np.uint8)
    data = _png_bytes(arr, "RGB")
    with pytest.raises(CodecError):
        codec.decode(data[: len(data) // 2])
