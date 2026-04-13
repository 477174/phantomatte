from __future__ import annotations

from pathlib import Path
import shutil
import traceback

from .config import AppConfig, DEFAULT_COLOR_TARGETS
from .four_bg_fit import fit_from_images
from .gemini_edit import GeminiImageEditor, PRE_WHITEN_PROMPT, TRANSLUCIDNESS_PROMPT
from .openai_color import OpenAIColorDetector
from .utils import copy_input_to_run, ensure_dir, new_run_id, slugify_filename, write_json


class RecolorExtractionPipeline:
    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self.color_detector = OpenAIColorDetector(config)
        self.image_editor = GeminiImageEditor(config)

    def _iter_input_images(self, input_dir: Path) -> list[Path]:
        input_dir = input_dir.resolve()
        files = [
            p for p in input_dir.iterdir()
            if p.is_file() and p.suffix.lower() in self.config.supported_extensions
        ]
        return sorted(files)

    def run(self, input_dir: Path | None = None, limit: int | None = None) -> dict:
        input_dir = (input_dir or self.config.input_dir).resolve()
        ensure_dir(input_dir)
        ensure_dir(self.config.output_dir)
        ensure_dir(self.config.tmp_dir)

        run_id = new_run_id()
        run_dir = ensure_dir(self.config.tmp_dir / run_id)

        images = self._iter_input_images(input_dir)
        if limit is not None:
            images = images[:limit]

        manifest: dict = {
            "run_id": run_id,
            "input_dir": str(input_dir),
            "image_count": len(images),
            "images": [],
        }

        for image_path in images:
            image_manifest = self._process_single_image(image_path, run_dir)
            manifest["images"].append(image_manifest)

        write_json(run_dir / "run_manifest.json", manifest)
        return manifest

    def _process_single_image(self, image_path: Path, run_dir: Path) -> dict:
        slug = slugify_filename(image_path)
        image_dir = ensure_dir(run_dir / slug)
        original_dir = ensure_dir(image_dir / "original")
        openai_dir = ensure_dir(image_dir / "openai")
        gemini_dir = ensure_dir(image_dir / "gemini")
        fit_dir = ensure_dir(image_dir / "fit")

        copied_input = copy_input_to_run(image_path, original_dir)

        manifest: dict = {
            "input_path": str(image_path),
            "copied_input": str(copied_input),
            "status": "ok",
        }

        try:
            color_result = self.color_detector.detect(copied_input, openai_dir)
            manifest["predominant_color"] = color_result.to_dict()

            if color_result.is_graphic_design and not color_result.is_background_a_solid_color:
                # Branch 1 — design with non-solid background: normal flow
                effective_input = copied_input
                effective_color = color_result.color_name
                is_design = False
                manifest["pre_whitening"] = None
            else:
                # Branch 2 — everything else: pre-whiten flow
                pre_whitened_path = gemini_dir / f"{slug}__pre_whitened.png"
                self.image_editor.pre_whiten(
                    image_path=copied_input,
                    output_path=pre_whitened_path,
                    has_translucid_object=color_result.has_translucid_object,
                    is_graphic_design=color_result.is_graphic_design,
                )
                effective_input = pre_whitened_path
                effective_color = "branco"
                is_design = True
                skip_translucidness = not color_result.has_translucid_object and color_result.is_graphic_design
                effective_prompt = PRE_WHITEN_PROMPT if skip_translucidness else PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT
                manifest["pre_whitening"] = {
                    "path": str(pre_whitened_path),
                    "prompt": effective_prompt,
                }

            recolor_paths: dict[str, Path] = {}
            gemini_results = []
            for color_key, color_hex in DEFAULT_COLOR_TARGETS:
                output_path = gemini_dir / f"{slug}__{color_key}.png"
                gemini_result = self.image_editor.edit(
                    image_path=effective_input,
                    predominant_color=effective_color,
                    color_key=color_key,
                    color_hex=color_hex,
                    output_path=output_path,
                    is_design=is_design,
                )
                recolor_paths[color_key] = output_path
                gemini_results.append(gemini_result.to_dict())
            manifest["gemini_results"] = gemini_results

            fit_outputs = fit_from_images(
                image_paths=recolor_paths,
                save_dir=fit_dir,
                output_stem=slug,
                save_checker_preview=self.config.save_checker_preview,
                save_blue_preview=self.config.save_blue_preview,
                save_fit_error_map=self.config.save_fit_error_map,
            )
            manifest["fit_outputs"] = fit_outputs.to_dict()

            final_rgba_dir = ensure_dir(self.config.output_dir / "final_rgba")
            alpha_dir = ensure_dir(self.config.output_dir / "alpha_mattes")
            previews_dir = ensure_dir(self.config.output_dir / "previews")

            final_rgba_path = final_rgba_dir / f"{image_path.stem}.png"
            alpha_path = alpha_dir / f"{image_path.stem}.png"
            checker_path = previews_dir / f"{image_path.stem}__checker.png"
            blue_path = previews_dir / f"{image_path.stem}__blue.png"
            fit_error_path = previews_dir / f"{image_path.stem}__fit_error.png"

            shutil.copy2(fit_outputs.rgba_path, final_rgba_path)
            shutil.copy2(fit_outputs.alpha_path, alpha_path)
            if fit_outputs.checker_preview_path and self.config.save_checker_preview:
                shutil.copy2(fit_outputs.checker_preview_path, checker_path)
            if fit_outputs.blue_preview_path and self.config.save_blue_preview:
                shutil.copy2(fit_outputs.blue_preview_path, blue_path)
            if fit_outputs.fit_error_map_path and self.config.save_fit_error_map:
                shutil.copy2(fit_outputs.fit_error_map_path, fit_error_path)

            manifest["final_outputs"] = {
                "rgba": str(final_rgba_path),
                "alpha": str(alpha_path),
                "checker_preview": str(checker_path) if self.config.save_checker_preview else None,
                "blue_preview": str(blue_path) if self.config.save_blue_preview else None,
                "fit_error_map": str(fit_error_path) if self.config.save_fit_error_map else None,
            }

        except Exception as exc:
            manifest["status"] = "error"
            manifest["error"] = str(exc)
            manifest["traceback"] = traceback.format_exc()

        write_json(image_dir / "manifest.json", manifest)
        return manifest
