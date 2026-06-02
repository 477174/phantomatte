"""Composition root — the only place adapters are wired to the core.

Honors PHANTOMATTE_PROVIDER:
  - "fake" → deterministic offline providers (from phantomatte.testing)
  - unset / "live" / anything else → real OpenAI + Gemini adapters
"""

from __future__ import annotations

import os

from .adapters.inbound.api import BackgroundRemover
from .adapters.outbound.pillow_codec import PillowCodec
from .application.ports import ArtifactSinkPort, ColorClassifierPort, ImageEditorPort
from .application.settings import PipelineSettings
from .config.env import Secrets


def build_remover(
    settings: PipelineSettings,
    secrets: Secrets,
    sink: ArtifactSinkPort | None = None,
) -> BackgroundRemover:
    provider = os.getenv("PHANTOMATTE_PROVIDER", "live").strip().lower()
    classifier: ColorClassifierPort
    editor: ImageEditorPort

    if provider == "fake":
        from .domain.models import ColorClassification
        from .testing import DeterministicEditor, ScriptedClassifier

        classifier = ScriptedClassifier(
            ColorClassification(
                color_name="azul",
                is_graphic_design=True,
                is_background_a_solid_color=False,
            )
        )
        editor = DeterministicEditor()
    else:
        from .adapters.outbound.gemini_editor import GeminiImageEditor
        from .adapters.outbound.openai_classifier import OpenAIColorClassifier

        classifier = OpenAIColorClassifier(
            api_key=secrets.openai_api_key,
            model=secrets.openai_model_color,
            image_detail=secrets.openai_image_detail,
            timeout_seconds=secrets.openai_timeout_seconds,
        )
        editor = GeminiImageEditor(
            api_key=secrets.gemini_api_key,
            model=secrets.gemini_model_image_edit,
        )

    return BackgroundRemover.from_components(classifier, editor, settings, sink=sink, codec=PillowCodec())
