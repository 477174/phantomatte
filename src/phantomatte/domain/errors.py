"""Typed domain errors. Adapters must never leak SDK/PIL exceptions across a port."""

from __future__ import annotations


class PhantomatteError(Exception):
    """Base class for all phantomatte errors."""


class ClassificationError(PhantomatteError):
    """The color classifier could not produce a valid result."""


class EditError(PhantomatteError):
    """The image editor could not produce a valid result."""


class FitError(PhantomatteError):
    """The compositing solve received invalid input or could not solve."""


class CodecError(PhantomatteError):
    """An image could not be decoded/encoded."""
