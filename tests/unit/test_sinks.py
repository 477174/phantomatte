"""Unit tests for the ArtifactSink adapters (NoopSink, FilesystemArtifactSink)."""

from __future__ import annotations

import json

import numpy as np

from phantomatte.adapters.outbound.filesystem_sink import FilesystemArtifactSink
from phantomatte.adapters.outbound.noop_sink import NoopSink
from phantomatte.domain.models import RasterImage


def test_noop_sink_writes_nothing(tmp_path):
    sink = NoopSink()
    sink.record_json("k", {"a": 1})
    sink.record_image("img", RasterImage(pixels=np.zeros((2, 2, 4), np.uint8)))
    assert list(tmp_path.iterdir()) == []


def test_filesystem_sink_writes_json_and_image(tmp_path):
    sink = FilesystemArtifactSink(tmp_path / "run")
    sink.record_json("classification", {"color_name": "azul"})
    sink.record_image("rgba", RasterImage(pixels=np.zeros((3, 3, 4), np.uint8)))
    sink.record_image("gray", RasterImage(pixels=np.zeros((3, 3, 3), np.uint8)))

    payload = json.loads((tmp_path / "run" / "classification.json").read_text())
    assert payload["color_name"] == "azul"
    assert (tmp_path / "run" / "rgba.png").exists()
    assert (tmp_path / "run" / "gray.png").exists()
