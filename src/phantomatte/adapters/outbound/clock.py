"""ClockPort / IdPort implementations (injectable for deterministic tests)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone


class SystemClock:
    def now_utc_stamp(self) -> str:
        return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


class UuidIdGenerator:
    def __init__(self, clock: SystemClock | None = None) -> None:
        self._clock = clock or SystemClock()

    def new_run_id(self) -> str:
        return f"{self._clock.now_utc_stamp()}_{uuid.uuid4().hex[:8]}"
