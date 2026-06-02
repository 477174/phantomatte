"""Config package.

Re-exports the legacy AppConfig/load_config/DEFAULT_COLOR_TARGETS so existing
imports (`from phantomatte.config import ...`) keep working during the refactor.
New code should use `phantomatte.application.settings.PipelineSettings` +
`phantomatte.config.env.load_settings_from_env`.
"""
from __future__ import annotations

from .legacy import AppConfig, DEFAULT_COLOR_TARGETS, load_config

__all__ = ["AppConfig", "DEFAULT_COLOR_TARGETS", "load_config"]
