"""§5.5 — public API surface guard (semver contract)."""
from __future__ import annotations

import phantomatte


def test_public_exports_present():
    expected = {
        "BackgroundRemover",
        "remove_background",
        "PipelineSettings",
        "RasterImage",
        "ExtractionResult",
        "ColorClassification",
        "ColorTarget",
        "errors",
    }
    assert expected.issubset(set(phantomatte.__all__))
    for name in expected:
        assert hasattr(phantomatte, name), name


def test_background_remover_has_core_methods():
    br = phantomatte.BackgroundRemover
    for m in ("create", "from_env", "from_components", "remove_background",
              "remove_background_file", "save"):
        assert hasattr(br, m), m


def test_errors_surface():
    for name in ("PhantomatteError", "ClassificationError", "EditError", "FitError", "CodecError"):
        assert hasattr(phantomatte.errors, name), name
