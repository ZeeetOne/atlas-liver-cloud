from atlas_api.ratelimit import RateLimiter


def test_empty_key_is_evicted_once_window_passes():
    t = [0.0]
    rl = RateLimiter(limit=2, window=60, clock=lambda: t[0])
    rl.allow("a")
    t[0] = 61
    assert rl.allow("a")
    assert list(rl._hits["a"]) == [61]


def test_expired_keys_dropped_when_cap_reached():
    t = [0.0]
    rl = RateLimiter(limit=1, window=60, clock=lambda: t[0], max_keys=3)
    for k in "abc":
        rl.allow(k)
    t[0] = 100
    rl.allow("d")
    assert set(rl._hits) == {"d"}


def test_cap_enforced_dropping_least_recent():
    t = [0.0]
    rl = RateLimiter(limit=1, window=60, clock=lambda: t[0], max_keys=3)
    for i, k in enumerate("abc"):
        t[0] = i
        rl.allow(k)
    t[0] = 10
    rl.allow("d")
    assert len(rl._hits) == 3 and "a" not in rl._hits and "d" in rl._hits
    for i in range(50):
        rl.allow(f"k{i}")
    assert len(rl._hits) <= 3
