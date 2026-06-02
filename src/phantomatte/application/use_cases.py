"""ExtractAlphaUseCase — pure orchestration (no IO).

Reproduces the legacy 2-way branch (see A3 truth table) but operates on
RasterImage in / ExtractionResult out. Filesystem layout, run-ids, and manifests
are NOT here — they belong to the batch driving adapter.
"""
from __future__ import annotations

import numpy as np

from ..domain import compositing
from ..domain.models import ColorClassification, ExtractionResult, RasterImage
from .ports import ArtifactSinkPort, ColorClassifierPort, ImageEditorPort
from .settings import PipelineSettings

_BRANCH2_COLOR = "branco"


class _NoopSink:
    def record_json(self, key: str, payload: dict) -> None: ...
    def record_image(self, key: str, image: RasterImage) -> None: ...


class ExtractAlphaUseCase:
    def __init__(
        self,
        classifier: ColorClassifierPort,
        editor: ImageEditorPort,
        settings: PipelineSettings,
        sink: ArtifactSinkPort | None = None,
    ) -> None:
        self._classifier = classifier
        self._editor = editor
        self._settings = settings
        self._sink = sink if sink is not None else _NoopSink()

    def execute(self, image: RasterImage) -> ExtractionResult:
        clf = self._classifier.classify(image)
        self._sink.record_json("classification", _classification_dict(clf))

        # Single 2-way branch (pipeline.py:75 parity).
        if clf.is_graphic_design and not clf.is_background_a_solid_color:
            source = image
            predominant = clf.color_name
            is_design = False
        else:
            pw = self._editor.pre_whiten(
                image,
                has_translucid_object=clf.has_translucid_object,
                is_graphic_design=clf.is_graphic_design,
            )
            self._sink.record_json("pre_whitening", {"prompt": pw.prompt, "model": pw.model})
            self._sink.record_image("pre_whitened", pw.image)
            source = pw.image
            predominant = _BRANCH2_COLOR
            is_design = True

        variants: list[RasterImage] = []
        keys: list[str] = []
        for target in self._settings.color_targets:
            rc = self._editor.recolor(
                source, predominant_color=predominant, target=target, is_design=is_design
            )
            variants.append(rc.image)
            keys.append(target.key)
            self._sink.record_json(
                f"recolor.{target.key}", {"prompt": rc.prompt, "model": rc.model, "hex": rc.color_hex}
            )
            self._sink.record_image(f"recolor.{target.key}", rc.image)

        solved = compositing.solve_rasters(variants, keys=keys)

        checker = blue = fit_error = None
        if self._settings.save_checker_preview:
            checker = RasterImage(pixels=compositing.render_checker_preview(solved.rgba8))
        if self._settings.save_blue_preview:
            blue = RasterImage(pixels=compositing.render_blue_preview(solved.rgba8))
        if self._settings.save_fit_error_map:
            fit_error = RasterImage(pixels=compositing.render_fit_error_map(solved.residual))

        return ExtractionResult(
            rgba=RasterImage(pixels=solved.rgba8),
            alpha=RasterImage(pixels=solved.alpha),
            estimated_backgrounds=solved.estimated_backgrounds,
            classification=clf,
            checker_preview=checker,
            blue_preview=blue,
            fit_error_map=fit_error,
        )


def _classification_dict(clf: ColorClassification) -> dict:
    return {
        "color_name": clf.color_name,
        "is_graphic_design": clf.is_graphic_design,
        "is_background_a_solid_color": clf.is_background_a_solid_color,
        "has_translucid_object": clf.has_translucid_object,
    }
