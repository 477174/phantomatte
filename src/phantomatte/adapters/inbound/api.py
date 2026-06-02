"""BackgroundRemover — the public library facade.

bytes in → ExtractionResult out. No mandatory .env, no forced disk artifacts.
"""

from __future__ import annotations

from pathlib import Path

from ...application.ports import (
    ArtifactSinkPort,
    ColorClassifierPort,
    ImageCodecPort,
    ImageEditorPort,
)
from ...application.settings import PipelineSettings
from ...application.use_cases import ExtractAlphaUseCase
from ...domain.models import ExtractionResult, RasterImage
from ..outbound.pillow_codec import PillowCodec


class BackgroundRemover:
    def __init__(self, use_case: ExtractAlphaUseCase, codec: ImageCodecPort) -> None:
        self._uc = use_case
        self._codec = codec

    # ----- constructors -----

    @classmethod
    def from_components(
        cls,
        classifier: ColorClassifierPort,
        editor: ImageEditorPort,
        settings: PipelineSettings | None = None,
        sink: ArtifactSinkPort | None = None,
        codec: ImageCodecPort | None = None,
    ) -> "BackgroundRemover":
        uc = ExtractAlphaUseCase(classifier, editor, settings or PipelineSettings(), sink=sink)
        return cls(uc, codec or PillowCodec())

    @classmethod
    def create(
        cls,
        *,
        openai_api_key: str,
        gemini_api_key: str,
        openai_model: str = "gpt-5-nano",
        gemini_model: str = "gemini-3.1-flash-image-preview",
        settings: PipelineSettings | None = None,
        sink: ArtifactSinkPort | None = None,
    ) -> "BackgroundRemover":
        """Construct with explicit keys — no .env required."""
        from ..outbound.gemini_editor import GeminiImageEditor
        from ..outbound.openai_classifier import OpenAIColorClassifier

        classifier = OpenAIColorClassifier(api_key=openai_api_key, model=openai_model)
        editor = GeminiImageEditor(api_key=gemini_api_key, model=gemini_model)
        return cls.from_components(classifier, editor, settings, sink)

    @classmethod
    def from_env(cls, env_file: str | Path = ".env") -> "BackgroundRemover":
        from ...composition import build_remover
        from ...config.env import load_settings_from_env

        settings, secrets = load_settings_from_env(env_file)
        return build_remover(settings, secrets)

    # ----- core API -----

    def remove_background(self, data: bytes) -> ExtractionResult:
        return self._uc.execute(self._codec.decode(data))

    def remove_background_file(self, path: str | Path) -> ExtractionResult:
        return self.remove_background(Path(path).read_bytes())

    def save(self, result: ExtractionResult, path: str | Path) -> None:
        Path(path).write_bytes(self._codec.encode(result.rgba))

    def encode(self, image: RasterImage, fmt: str = "PNG") -> bytes:
        return self._codec.encode(image, fmt=fmt)
