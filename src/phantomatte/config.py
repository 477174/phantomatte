from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import os

from dotenv import load_dotenv


@dataclass(slots=True)
class AppConfig:
    openai_api_key: str
    openai_model_color: str
    openai_image_detail: str
    openai_timeout_seconds: int

    gemini_api_key: str
    gemini_model_image_edit: str
    gemini_timeout_seconds: int

    input_dir: Path
    output_dir: Path
    tmp_dir: Path

    overwrite_outputs: bool
    save_blue_preview: bool
    save_checker_preview: bool
    save_fit_error_map: bool
    supported_extensions: tuple[str, ...]


DEFAULT_COLOR_TARGETS: tuple[tuple[str, str], ...] = (
    ("light_gray", "#d8d8d8"),
    ("dark_gray", "#2A2A2A"),
    ("green", "#00b45a"),
    ("pink", "#f26fb0"),
)


def _as_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def load_config(env_file: str | Path = ".env") -> AppConfig:
    load_dotenv(env_file)

    openai_api_key = os.getenv("OPENAI_API_KEY", "").strip()
    gemini_api_key = os.getenv("GEMINI_API_KEY", "").strip()

    if not openai_api_key:
        raise ValueError("OPENAI_API_KEY is required")
    if not gemini_api_key:
        raise ValueError("GEMINI_API_KEY is required")

    input_dir = Path(os.getenv("INPUT_DIR", "input_images")).expanduser().resolve()
    output_dir = Path(os.getenv("OUTPUT_DIR", "output_images")).expanduser().resolve()
    tmp_dir = Path(os.getenv("TMP_DIR", "tmp")).expanduser().resolve()

    raw_exts = os.getenv("SUPPORTED_EXTENSIONS", ".png,.jpg,.jpeg,.webp")
    supported_extensions = tuple(
        ext.strip().lower() for ext in raw_exts.split(",") if ext.strip()
    )

    return AppConfig(
        openai_api_key=openai_api_key,
        openai_model_color=os.getenv("OPENAI_MODEL_COLOR", "gpt-4.1-nano").strip(),
        openai_image_detail=os.getenv("OPENAI_IMAGE_DETAIL", "high").strip(),
        openai_timeout_seconds=int(os.getenv("OPENAI_TIMEOUT_SECONDS", "120")),
        gemini_api_key=gemini_api_key,
        gemini_model_image_edit=os.getenv(
            "GEMINI_MODEL_IMAGE_EDIT", "gemini-3.1-flash-image-preview"
        ).strip(),
        gemini_timeout_seconds=int(os.getenv("GEMINI_TIMEOUT_SECONDS", "180")),
        input_dir=input_dir,
        output_dir=output_dir,
        tmp_dir=tmp_dir,
        overwrite_outputs=_as_bool(os.getenv("OVERWRITE_OUTPUTS"), True),
        save_blue_preview=_as_bool(os.getenv("SAVE_BLUE_PREVIEW"), True),
        save_checker_preview=_as_bool(os.getenv("SAVE_CHECKER_PREVIEW"), True),
        save_fit_error_map=_as_bool(os.getenv("SAVE_FIT_ERROR_MAP"), True),
        supported_extensions=supported_extensions,
    )
