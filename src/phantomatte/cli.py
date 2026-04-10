from __future__ import annotations

import argparse
import json
from pathlib import Path

from .config import load_config
from .pipeline import RecolorExtractionPipeline


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="phantomatte",
        description="Detect predominant color with OpenAI, recolor with Gemini, then run 4-background alpha extraction.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    run_parser = subparsers.add_parser("run", help="Process images from the input folder")
    run_parser.add_argument("--env-file", default=".env", help="Path to .env file")
    run_parser.add_argument("--input-dir", default=None, help="Override input directory")
    run_parser.add_argument("--limit", type=int, default=None, help="Process at most N images")

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()

    if args.command == "run":
        config = load_config(args.env_file)
        pipeline = RecolorExtractionPipeline(config)
        manifest = pipeline.run(
            input_dir=Path(args.input_dir).resolve() if args.input_dir else None,
            limit=args.limit,
        )
        print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
