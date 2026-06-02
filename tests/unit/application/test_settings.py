"""E1 — PipelineSettings (pure config VO)."""

from __future__ import annotations

import dataclasses

import pytest

from phantomatte.application.settings import PipelineSettings
from phantomatte.domain.models import ColorTarget


def test_default_color_targets_value_and_order():
    s = PipelineSettings()
    assert [(t.key, t.hex) for t in s.color_targets] == [
        ("light_gray", "#d8d8d8"),
        ("dark_gray", "#2A2A2A"),
        ("green", "#00b45a"),
        ("pink", "#f26fb0"),
    ]


def test_preview_flags_default_true():
    s = PipelineSettings()
    assert s.save_checker_preview and s.save_blue_preview and s.save_fit_error_map


def test_flags_overridable():
    s = PipelineSettings(save_blue_preview=False)
    assert s.save_blue_preview is False


def test_settings_is_frozen():
    s = PipelineSettings()
    with pytest.raises(dataclasses.FrozenInstanceError):
        s.save_blue_preview = False  # type: ignore[misc]


def test_color_targets_are_color_target_instances():
    s = PipelineSettings()
    assert all(isinstance(t, ColorTarget) for t in s.color_targets)
