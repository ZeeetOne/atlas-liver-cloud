"""In-memory sliding-window rate limiter (per process)."""

import threading
import time
from collections import deque
from collections.abc import Callable


class RateLimiter:
    def __init__(
        self,
        limit: int = 10,
        window: float = 60.0,
        clock: Callable[[], float] = time.monotonic,
        max_keys: int = 10_000,
    ) -> None:
        self._limit = limit
        self._window = window
        self._clock = clock
        self._max_keys = max_keys
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        with self._lock:
            now = self._clock()
            hits = self._hits.get(key)
            if hits is not None:
                while hits and hits[0] <= now - self._window:
                    hits.popleft()
                if not hits:
                    del self._hits[key]
                    hits = None
            if hits is not None and len(hits) >= self._limit:
                return False
            if hits is None:
                if len(self._hits) >= self._max_keys:
                    self._evict(now)
                hits = self._hits[key] = deque()
            hits.append(now)
            return True

    def _evict(self, now: float) -> None:
        """Make room for one more key: drop expired keys, then least recently used."""
        for k in [k for k, h in self._hits.items() if h[-1] <= now - self._window]:
            del self._hits[k]
        excess = len(self._hits) - self._max_keys + 1
        if excess > 0:
            for k in sorted(self._hits, key=lambda k: self._hits[k][-1])[:excess]:
                del self._hits[k]
