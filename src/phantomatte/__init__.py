"""phantomatte — true translucent alpha extraction.

Library entry point:

    from phantomatte import BackgroundRemover
    remover = BackgroundRemover.create(openai_api_key=..., gemini_api_key=...)
    result = remover.remove_background_file("in.jpg")
    remover.save(result, "out.png")
"""
from .adapters.inbound.api import BackgroundRemover
from .application.settings import PipelineSettings
from .domain import errors
from .domain.models import (
    ColorClassification,
    ColorTarget,
    ExtractionResult,
    RasterImage,
)


def remove_background(data: bytes, *, openai_api_key: str, gemini_api_key: str) -> ExtractionResult:
    """One-shot convenience: bytes in -> ExtractionResult out."""
    remover = BackgroundRemover.create(
        openai_api_key=openai_api_key, gemini_api_key=gemini_api_key
    )
    return remover.remove_background(data)


__all__ = [
    "BackgroundRemover",
    "remove_background",
    "PipelineSettings",
    "RasterImage",
    "ExtractionResult",
    "ColorClassification",
    "ColorTarget",
    "errors",
]
