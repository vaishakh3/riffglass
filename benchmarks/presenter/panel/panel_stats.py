"""Exact binomial inference for independent preregistered viewer–identity matches."""
from math import exp, fsum, lgamma, log, log1p

ALPHA = 0.05
TARGET = 0.80
LOW = 0.45
HIGH = 0.55
EPS = 1e-10


def _decreasing_tail(n, k, p):
    """P(X >= k) when k is at or above the mean. Add successively smaller terms."""
    log_mass = (lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1)
                + k * log(p) + (n - k) * log1p(-p))
    term = exp(log_mass)
    total = term
    odds = p / (1 - p)
    for j in range(k, n):
        term *= (n - j) / (j + 1) * odds
        before = total
        total += term
        if total == before:
            break
    return min(1.0, total)


def right(n, k, p):
    """Inclusive binomial upper tail. Reflect before summing to avoid overflow."""
    if k <= 0:
        return 1.0
    if k > n or p == 0:
        return 0.0
    if p == 1:
        return 1.0
    if k < n * p:
        return 1.0 - _decreasing_tail(n, n - k + 1, 1.0 - p)
    return _decreasing_tail(n, k, p)


def _lower(n, successes, tail):
    if not successes:
        return 0.0
    lo, hi = 0.0, 1.0
    for _ in range(56):
        middle = (lo + hi) / 2
        if right(n, successes, middle) > tail:
            hi = middle
        else:
            lo = middle
    return lo


def interval(n, correct, wrong, cells=1):
    """Union of Clopper–Pearson intervals over all completions of unknown votes."""
    if not (0 <= correct <= n and 0 <= wrong <= n - correct and cells >= 1):
        raise ValueError("Invalid binomial counts")
    tail = ALPHA / (2 * cells)
    return [_lower(n, correct, tail), 1 - _lower(n, wrong, tail)]


def inside(bounds):
    return bounds[0] > LOW + EPS and bounds[1] < HIGH - EPS


def design(n, cells, reserve=0):
    """Sufficient complete-data power for arbitrary loss of up to reserve votes."""
    if not (1 <= n <= 100000 and 1 <= cells <= 300 and 0 <= reserve <= n):
        raise ValueError("Invalid sample design")
    # Symmetry makes k the minimum number of known correct AND known wrong.
    lo, hi = 0, n // 2 + 1
    while lo < hi:
        k = (lo + hi) // 2
        if right(n, k, LOW + EPS) < ALPHA / (2 * cells):
            hi = k
        else:
            lo = k + 1
    threshold = lo + reserve
    chance = 0.0 if 2 * threshold > n else 1 - 2 * right(n, n - threshold + 1, 0.5)
    return {"n": n, "reserve": reserve, "family_cells": cells,
            "minimum_each_direction": lo if lo * 2 <= n else None,
            "power_lower_at_chance": max(0.0, chance)}


def family_power(plans):
    # Union bound, valid even when the same people or identities cross rounds.
    return max(0.0, 1.0 - fsum(1.0 - row["power_lower_at_chance"] for row in plans))


def weighted(rows):
    """Use the joint confidence rectangle. Do not pool heterogeneous binomials."""
    n = sum(row["n"] for row in rows)
    return [fsum(row["n"] * row["interval"][side] for row in rows) / n for side in (0, 1)]
