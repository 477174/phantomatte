"""BatchRunner — folder driving adapter (run-id, slug, per-image manifest).

Reproduces the legacy output layout and error-resilience of
RecolorExtractionPipeline, but delegates the actual extraction to
ExtractAlphaUseCase. Batch artifact names keep the legacy DOUBLE underscore
(__alpha, __checker, ...) for backwards compatibility.
"""
from __future__ import annotations

import json
import re
import traceback
from pathlib import Path

import numpy as np
from PIL import Image

from .application.settings import PipelineSettings
from .application.use_cases import ExtractAlphaUseCase
from .domain.models import ExtractionResult, RasterImage
from .adapters.outbound.clock import UuidIdGenerator


def _slugify(path: Path) -> str:
    stem = path.stem.strip().lower()
    stem = re.sub(r"[^a-z0-9._-]+", "_", stem)
    return stem or "image"


def _save(image: RasterImage, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    px = np.ascontiguousarray(image.pixels)
    if px.ndim == 2:
        mode = "L"
    else:
        mode = "RGBA" if px.shape[-1] == 4 else "RGB"
    Image.fromarray(px, mode).save(path)


class BatchRunner:
    def __init__(
        self,
        use_case: ExtractAlphaUseCase,
        settings: PipelineSettings,
        codec,
        output_dir: Path,
        tmp_dir: Path,
        id_gen: UuidIdGenerator | None = None,
    ) -> None:
        self._uc = use_case
        self._settings = settings
        self._codec = codec
        self._output_dir = Path(output_dir)
        self._tmp_dir = Path(tmp_dir)
        self._id_gen = id_gen or UuidIdGenerator()

    def _iter_images(self, input_dir: Path) -> list[Path]:
        input_dir = input_dir.resolve()
        files = [
            p for p in input_dir.iterdir()
            if p.is_file() and p.suffix.lower() in self._settings.supported_extensions
        ]
        return sorted(files)

    def run(self, input_dir: Path, limit: int | None = None) -> dict:
        input_dir = Path(input_dir).resolve()
        run_id = self._id_gen.new_run_id()
        run_dir = self._tmp_dir / run_id
        run_dir.mkdir(parents=True, exist_ok=True)

        images = self._iter_images(input_dir)
        if limit is not None:
            images = images[:limit]

        manifest: dict = {
            "run_id": run_id,
            "input_dir": str(input_dir),
            "image_count": len(images),
            "images": [],
        }
        for image_path in images:
            manifest["images"].append(self._process(image_path, run_dir))

        (run_dir / "run_manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return manifest

    def _process(self, image_path: Path, run_dir: Path) -> dict:
        slug = _slugify(image_path)
        image_dir = run_dir / slug
        image_dir.mkdir(parents=True, exist_ok=True)
        m: dict = {"input_path": str(image_path), "status": "ok"}
        try:
            result = self._uc.execute(self._codec.decode(image_path.read_bytes()))
            m["predominant_color"] = {
                "color_name": result.classification.color_name,
                "is_graphic_design": result.classification.is_graphic_design,
                "is_background_a_solid_color": result.classification.is_background_a_solid_color,
                "has_translucid_object": result.classification.has_translucid_object,
            }
            m["estimated_backgrounds"] = result.estimated_backgrounds

            final_rgba = self._output_dir / "final_rgba" / f"{image_path.stem}.png"
            alpha = self._output_dir / "alpha_mattes" / f"{image_path.stem}.png"
            _save(result.rgba, final_rgba)
            _save(result.alpha, alpha)

            previews: dict[str, str | None] = {}
            prev_dir = self._output_dir / "previews"
            if result.checker_preview is not None:
                p = prev_dir / f"{image_path.stem}__checker.png"
                _save(result.checker_preview, p)
                previews["checker"] = str(p)
            if result.blue_preview is not None:
                p = prev_dir / f"{image_path.stem}__blue.png"
                _save(result.blue_preview, p)
                previews["blue"] = str(p)
            if result.fit_error_map is not None:
                p = prev_dir / f"{image_path.stem}__fit_error.png"
                _save(result.fit_error_map, p)
                previews["fit_error"] = str(p)

            m["final_outputs"] = {
                "rgba": str(final_rgba),
                "alpha": str(alpha),
                "previews": previews,
            }
        except Exception as exc:  # resilience parity: one failure doesn't stop the run
            m["status"] = "error"
            m["error"] = str(exc)
            m["traceback"] = traceback.format_exc()

        (image_dir / "manifest.json").write_text(
            json.dumps(m, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return m
