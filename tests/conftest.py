"""Shared pytest fixtures for the phantomatte test suite."""

from pathlib import Path

import pytest
from PIL import Image


@pytest.fixture
def sample_image_path(tmp_path) -> Path:
    """A small solid PNG, handy for adapters that just need a decodable image."""
    path = tmp_path / "sample.png"
    Image.new("RGB", (4, 4), color=(255, 0, 0)).save(path)
    return path
