"""§5.4 — batch manifest schema guard (frozen keys for downstream consumers)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

from phantomatte.application.settings import PipelineSettings
from phantomatte.application.use_cases import ExtractAlphaUseCase
from phantomatte.adapters.outbound.pillow_codec import PillowCodec
from phantomatte.batch import BatchRunner
from phantomatte.domain.models import ColorClassification
from phantomatte.testing import DeterministicEditor, ScriptedClassifier


class _FixedId:
    def new_run_id(self) -> str:
        return "20260602T000000Z_deadbeef"


def _png(path: Path):
    px = np.zeros((32, 32, 4), dtype=np.uint8)
    px[..., 3] = 255
    px[8:24, 8:24, 3] = 128
    Image.fromarray(px, "RGBA").save(path)


def _runner(tmp_path):
    classifier = ScriptedClassifier(
        ColorClassification(color_name="azul", is_graphic_design=True, is_background_a_solid_color=False)
    )
    uc = ExtractAlphaUseCase(classifier, DeterministicEditor(), PipelineSettings())
    return BatchRunner(
        use_case=uc,
        settings=PipelineSettings(),
        codec=PillowCodec(),
        output_dir=tmp_path / "out",
        tmp_dir=tmp_path / "tmp",
        id_gen=_FixedId(),
    )


def test_run_manifest_top_level_keys(tmp_path):
    in_dir = tmp_path / "imgs"
    in_dir.mkdir()
    _png(in_dir / "a.png")
    manifest = _runner(tmp_path).run(in_dir)
    assert set(manifest.keys()) == {"run_id", "input_dir", "image_count", "images"}
    assert manifest["image_count"] == 1


def test_per_image_manifest_keys(tmp_path):
    in_dir = tmp_path / "imgs"
    in_dir.mkdir()
    _png(in_dir / "a.png")
    manifest = _runner(tmp_path).run(in_dir)
    img = manifest["images"][0]
    assert img["status"] == "ok"
    assert set(img.keys()) >= {
        "input_path",
        "status",
        "predominant_color",
        "estimated_backgrounds",
        "final_outputs",
    }
    assert set(img["final_outputs"].keys()) == {"rgba", "alpha", "previews"}
    assert set(img["predominant_color"].keys()) == {
        "color_name",
        "is_graphic_design",
        "is_background_a_solid_color",
        "has_translucid_object",
    }


def test_empty_dir_yields_zero_count(tmp_path):
    in_dir = tmp_path / "empty"
    in_dir.mkdir()
    manifest = _runner(tmp_path).run(in_dir)
    assert manifest["image_count"] == 0
    assert manifest["images"] == []


def test_batch_uses_double_underscore_preview_names(tmp_path):
    in_dir = tmp_path / "imgs"
    in_dir.mkdir()
    _png(in_dir / "a.png")
    _runner(tmp_path).run(in_dir)
    prev = tmp_path / "out" / "previews"
    assert (prev / "a__checker.png").exists()
    assert (prev / "a__blue.png").exists()
    assert (prev / "a__fit_error.png").exists()


def test_failing_image_is_isolated(tmp_path):
    in_dir = tmp_path / "imgs"
    in_dir.mkdir()
    _png(in_dir / "ok.png")
    (in_dir / "bad.png").write_bytes(b"not a png")
    manifest = _runner(tmp_path).run(in_dir)
    statuses = {Path(i["input_path"]).name: i["status"] for i in manifest["images"]}
    assert statuses["ok.png"] == "ok"
    assert statuses["bad.png"] == "error"
    bad = next(i for i in manifest["images"] if i["input_path"].endswith("bad.png"))
    assert "traceback" in bad and "error" in bad
