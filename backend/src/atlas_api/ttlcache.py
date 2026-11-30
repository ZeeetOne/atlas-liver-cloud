"""Tiny single-value TTL cache (per process), with an injectable clock."""

from collections.abc import Callable

# Cuts Firestore reads for the paused flag; the kill switch is allowed this much lag.
PAUSED_CACHE_TTL = 20.0


class TtlValue:
    def __init__(self, ttl: float, clock: Callable[[], float]) -> None:
        self._ttl = ttl
        self._clock = clock
        self._value: bool | None = None
        self._expires = 0.0

    def get(self, load: Callable[[], bool]) -> bool:
        now = self._clock()
        if self._value is None or now >= self._expires:
            self._value = load()
            self._expires = now + self._ttl
        return self._value
