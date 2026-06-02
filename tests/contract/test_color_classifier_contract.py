"""D1 — ColorClassifierPort contract (real adapter w/ stubbed SDK + fake)."""
from __future__ import annotations

import json

import numpy as np
import pytest

from phantomatte.adapters.outbound.openai_classifier import OpenAIColorClassifier
from phantomatte.domain.errors import ClassificationError
from phantomatte.domain.models import ColorClassification, RasterImage
from phantomatte.testing import ScriptedClassifier


def _raster():
    return RasterImage(pixels=np.zeros((4, 4, 3), dtype=np.uint8))


# ---------- stubbed OpenAI SDK ----------


class _FnCall:
    def __init__(self, name, arguments):
        self.type = "function_call"
        self.name = name
        self.arguments = arguments


class _Resp:
    def __init__(self, output, rid="resp_1"):
        self.output = output
        self.id = rid


class _StubResponses:
    def __init__(self, resp):
        self._resp = resp

    def create(self, **kwargs):
        if isinstance(self._resp, Exception):
            raise self._resp
        return self._resp


class _StubClient:
    def __init__(self, resp):
        self.responses = _StubResponses(resp)


def _classifier_with(resp, secrets=None):
    clf = OpenAIColorClassifier(
        api_key="k", model="gpt-test", image_detail="high", timeout_seconds=10
    )
    clf.client = _StubClient(resp)
    return clf


VALID_ARGS = {
    "justificative_for_color_name": "x",
    "color_name": "  BLUE ",
    "justificative_for_is_graphic_design": "x",
    "is_graphic_design": True,
    "justificative_for_is_background_a_solid_color": "x",
    "is_background_a_solid_color": False,
    "justificative_for_has_translucid_object": "x",
    "has_translucid_object": True,
}


def test_returns_color_classification_vo():
    clf = _classifier_with(_Resp([_FnCall("submit_predominant_color", json.dumps(VALID_ARGS))]))
    result = clf.classify(_raster())
    assert isinstance(result, ColorClassification)
    assert result.color_name == "blue"  # normalized strip+lower
    assert result.is_graphic_design is True
    assert result.has_translucid_object is True
    assert result.is_background_a_solid_color is False


def test_missing_flags_default_false():
    args = {"color_name": "red"}
    clf = _classifier_with(_Resp([_FnCall("submit_predominant_color", json.dumps(args))]))
    r = clf.classify(_raster())
    assert r.is_graphic_design is False
    assert r.is_background_a_solid_color is False
    assert r.has_translucid_object is False


def test_no_function_call_raises_classification_error():
    clf = _classifier_with(_Resp([]))
    with pytest.raises(ClassificationError):
        clf.classify(_raster())


def test_sdk_failure_wrapped_as_classification_error():
    clf = _classifier_with(RuntimeError("network down"))
    with pytest.raises(ClassificationError):
        clf.classify(_raster())


def test_does_not_leak_path_or_sdk_types():
    clf = _classifier_with(_Resp([_FnCall("submit_predominant_color", json.dumps(VALID_ARGS))]))
    r = clf.classify(_raster())
    assert type(r).__module__.startswith("phantomatte.domain")


# ---------- fake honors the same contract ----------


def test_fake_classifier_returns_vo():
    fake = ScriptedClassifier(ColorClassification(color_name="green", is_graphic_design=True))
    r = fake.classify(_raster())
    assert isinstance(r, ColorClassification)
    assert r.color_name == "green"
