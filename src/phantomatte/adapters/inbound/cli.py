"""Unified CLI: `run <path-or-dir>` with file/dir auto-detection.

- path resolution: explicit arg -> --input-dir -> INPUT_DIR (preserves bare
  `phantomatte run` legacy behavior).
- file  -> single-image mode: RGBA by default (<stem>_rgba.png), --alpha /
  --previews / --manifest opt into extras. Refuses to clobber the input.
- dir   -> batch mode (legacy layout, run manifest), --limit applies.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from ...batch import BatchRunner
from ...composition import build_remover
from ...config.env import load_settings_from_env
from ...domain.models import RasterImage


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="phantomatte",
        description="Extract true translucent alpha. `run <file>` for one image, `run <dir>` for a folder.",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run", help="Process a single image (file) or a folder (dir)")
    run.add_argument("path", nargs="?", default=None, help="Image file OR directory (default: INPUT_DIR)")
    run.add_argument("-o", "--output", default=None, help="Output path (single-image mode)")
    run.add_argument("--env-file", default=".env", help="Path to .env file")
    run.add_argument("--input-dir", default=None, help="Override input directory (batch)")
    run.add_argument("--limit", type=int, default=None, help="Process at most N images (batch)")
    run.add_argument("--alpha", action="store_true", help="Also write the alpha matte (single-image)")
    run.add_argument("--previews", action="store_true", help="Also write checker/blue/fit-error previews")
    run.add_argument("--manifest", action="store_true", help="Also write a JSON manifest (single-image)")
    return parser


def _save(image: RasterImage, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    px = np.ascontiguousarray(image.pixels)
    if px.ndim == 2:
        mode = "L"
    else:
        mode = "RGBA" if px.shape[-1] == 4 else "RGB"
    Image.fromarray(px, mode).save(path)


def _run_single(args, settings, secrets) -> int:
    src = Path(args.path).resolve()
    out = Path(args.output).resolve() if args.output else src.with_name(f"{src.stem}_rgba.png")
    if out == src:
        print(f"error: output path equals input path ({src}); refusing to overwrite input", file=sys.stderr)
        return 2

    remover = build_remover(settings, secrets)
    result = remover.remove_background_file(src)

    _save(result.rgba, out)
    # Extras live next to the OUTPUT and share its base stem (drop a trailing
    # `_rgba` so the default `photo_rgba.png` yields clean `photo_alpha.png`).
    parent = out.parent
    stem = out.stem[:-5] if out.stem.endswith("_rgba") else out.stem
    if args.alpha:
        _save(result.alpha, parent / f"{stem}_alpha.png")
    if args.previews:
        if result.checker_preview is not None:
            _save(result.checker_preview, parent / f"{stem}_checker.png")
        if result.blue_preview is not None:
            _save(result.blue_preview, parent / f"{stem}_blue.png")
        if result.fit_error_map is not None:
            _save(result.fit_error_map, parent / f"{stem}_fit_error.png")
    if args.manifest:
        clf = result.classification
        (parent / f"{stem}_manifest.json").write_text(
            json.dumps(
                {
                    "input": str(src),
                    "output": str(out),
                    "predominant_color": {
                        "color_name": clf.color_name,
                        "is_graphic_design": clf.is_graphic_design,
                        "is_background_a_solid_color": clf.is_background_a_solid_color,
                        "has_translucid_object": clf.has_translucid_object,
                    },
                    "estimated_backgrounds": result.estimated_backgrounds,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
    print(str(out))
    return 0


def _run_batch(args, settings, secrets, target_dir: Path) -> int:
    remover = build_remover(settings, secrets)
    runner = BatchRunner(
        use_case=remover._uc,  # the wired use case
        settings=settings,
        codec=remover._codec,
        output_dir=secrets.output_dir,
        tmp_dir=secrets.tmp_dir,
    )
    manifest = runner.run(target_dir, limit=args.limit)
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command != "run":
        return 2

    settings, secrets = load_settings_from_env(args.env_file)

    # Resolve target: explicit path -> --input-dir -> INPUT_DIR.
    if args.path is not None:
        target = Path(args.path).resolve()
        if not target.exists():
            print(f"error: path does not exist: {target}", file=sys.stderr)
            return 2
        if target.is_file():
            return _run_single(args, settings, secrets)
        return _run_batch(args, settings, secrets, target)

    target_dir = Path(args.input_dir).resolve() if args.input_dir else secrets.input_dir
    if not target_dir.exists():
        print(f"error: input directory does not exist: {target_dir}", file=sys.stderr)
        return 2
    return _run_batch(args, settings, secrets, target_dir)


if __name__ == "__main__":
    raise SystemExit(main())
