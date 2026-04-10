import pytest
from pathlib import Path
from PIL import Image
from phantomatte.config import AppConfig


@pytest.fixture
def app_config(tmp_path):
    """Fixture providing a test AppConfig with temporary directories."""
    input_dir = tmp_path / "input"
    output_dir = tmp_path / "output"
    tmp_dir = tmp_path / "tmp"
    
    input_dir.mkdir(exist_ok=True)
    output_dir.mkdir(exist_ok=True)
    tmp_dir.mkdir(exist_ok=True)
    
    return AppConfig(
        openai_api_key="test-openai-key",
        openai_model_color="gpt-4.1-nano",
        openai_image_detail="high",
        openai_timeout_seconds=10,
        gemini_api_key="test-gemini-key",
        gemini_model_image_edit="gemini-test",
        gemini_timeout_seconds=10,
        input_dir=input_dir,
        output_dir=output_dir,
        tmp_dir=tmp_dir,
        overwrite_outputs=True,
        save_blue_preview=True,
        save_checker_preview=True,
        save_fit_error_map=True,
        supported_extensions=(".png", ".jpg"),
    )


@pytest.fixture
def sample_image_path(tmp_path):
    """Fixture providing a 4x4 solid red PNG image."""
    image = Image.new("RGB", (4, 4), color=(255, 0, 0))
    path = tmp_path / "sample.png"
    image.save(path)
    return path


@pytest.fixture
def sample_image_white_bg(tmp_path):
    """Fixture providing a 4x4 PNG with white background and 2x2 red center."""
    image = Image.new("RGB", (4, 4), color=(255, 255, 255))
    pixels = image.load()
    # Fill center 2x2 with red
    for x in range(1, 3):
        for y in range(1, 3):
            pixels[x, y] = (255, 0, 0)
    path = tmp_path / "white_bg.png"
    image.save(path)
    return path
