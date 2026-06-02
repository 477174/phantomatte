"""E2 — load_settings_from_env (composition concern; no network)."""

from __future__ import annotations

import pytest

from phantomatte.config.env import Secrets, load_settings_from_env
from phantomatte.application.settings import PipelineSettings


@pytest.fixture
def clean_env(monkeypatch):
    for k in [
        "OPENAI_API_KEY",
        "GEMINI_API_KEY",
        "OPENAI_MODEL_COLOR",
        "OPENAI_IMAGE_DETAIL",
        "OPENAI_TIMEOUT_SECONDS",
        "GEMINI_MODEL_IMAGE_EDIT",
        "GEMINI_TIMEOUT_SECONDS",
        "INPUT_DIR",
        "OUTPUT_DIR",
        "TMP_DIR",
        "SUPPORTED_EXTENSIONS",
        "SAVE_BLUE_PREVIEW",
        "SAVE_CHECKER_PREVIEW",
        "SAVE_FIT_ERROR_MAP",
        "OVERWRITE_OUTPUTS",
    ]:
        monkeypatch.delenv(k, raising=False)
    return monkeypatch


def test_missing_openai_key_raises(clean_env, tmp_path):
    clean_env.setenv("GEMINI_API_KEY", "g")
    with pytest.raises(ValueError, match="OPENAI_API_KEY"):
        load_settings_from_env(tmp_path / "nope.env")


def test_missing_gemini_key_raises(clean_env, tmp_path):
    clean_env.setenv("OPENAI_API_KEY", "o")
    with pytest.raises(ValueError, match="GEMINI_API_KEY"):
        load_settings_from_env(tmp_path / "nope.env")


def test_returns_settings_and_secrets(clean_env, tmp_path):
    clean_env.setenv("OPENAI_API_KEY", "o-key")
    clean_env.setenv("GEMINI_API_KEY", "g-key")
    settings, secrets = load_settings_from_env(tmp_path / "nope.env")
    assert isinstance(settings, PipelineSettings)
    assert isinstance(secrets, Secrets)
    assert secrets.openai_api_key == "o-key"
    assert secrets.gemini_api_key == "g-key"


def test_boolean_env_parsing(clean_env, tmp_path):
    clean_env.setenv("OPENAI_API_KEY", "o")
    clean_env.setenv("GEMINI_API_KEY", "g")
    clean_env.setenv("SAVE_BLUE_PREVIEW", "no")
    settings, _ = load_settings_from_env(tmp_path / "nope.env")
    assert settings.save_blue_preview is False


def test_supported_extensions_parsed(clean_env, tmp_path):
    clean_env.setenv("OPENAI_API_KEY", "o")
    clean_env.setenv("GEMINI_API_KEY", "g")
    clean_env.setenv("SUPPORTED_EXTENSIONS", ".png, .JPG ,.webp")
    settings, _ = load_settings_from_env(tmp_path / "nope.env")
    assert settings.supported_extensions == (".png", ".jpg", ".webp")


def test_color_targets_present_in_settings(clean_env, tmp_path):
    clean_env.setenv("OPENAI_API_KEY", "o")
    clean_env.setenv("GEMINI_API_KEY", "g")
    settings, _ = load_settings_from_env(tmp_path / "nope.env")
    assert [t.key for t in settings.color_targets] == ["light_gray", "dark_gray", "green", "pink"]
