"""Window-normalized lexical co-occurrence, not semantic truth or segmentation.

Unicode alphanumeric runs are tokens; punctuation and underscores separate
them. A contiguous Chinese phrase remains one token: this is deliberately not
a Chinese word segmenter. Each unordered pair counts at most once per segment.
"""
from __future__ import annotations

from collections import Counter
from itertools import combinations
import math
import re
from typing import Any, Mapping


TOKEN_PATTERN = re.compile(r"[^\W_]+", re.UNICODE)


def _option(config: Any, key: str, default: Any) -> Any:
    return config.get(key, default) if isinstance(config, Mapping) else getattr(config, key, default)


def count_cooccurrence(segments: list[dict], config: Any) -> list[dict]:
    """Count unordered token pairs per nonempty source-segment window.

    Nonempty segments that have no retained token (for example, only one-letter
    words when min_token_length=2) still contribute to the denominator.
    """
    if _option(config, "window", "segment") != "segment":
        raise ValueError("Only source-segment co-occurrence windows are supported")
    minimum = _option(config, "min_token_length", 2)
    if type(minimum) is not int or minimum < 1:
        raise ValueError("min_token_length must be a positive integer")
    lowercase = _option(config, "lowercase", True)
    if not isinstance(lowercase, bool):
        raise ValueError("lowercase must be boolean")
    counts: Counter = Counter()
    windows = 0
    for segment in segments:
        text = segment["text"]
        if not isinstance(text, str):
            raise ValueError("Source-segment text must be a string")
        if not text.strip():
            continue
        windows += 1
        if lowercase:
            text = text.lower()
        words = {word for word in TOKEN_PATTERN.findall(text) if len(word) >= minimum}
        counts.update(combinations(sorted(words), 2))
    return [{"left": left, "right": right, "count": count,
             "windows": windows, "rate": count / windows}
            for (left, right), count in sorted(counts.items())]


def _rate_table(rows: list[dict]) -> dict[tuple[str, str], float]:
    result: dict[tuple[str, str], float] = {}
    for row in rows:
        left, right, rate = row["left"], row["right"], row["rate"]
        if not isinstance(left, str) or not isinstance(right, str) or left == right:
            raise ValueError("Co-occurrence pairs must contain distinct token strings")
        if type(rate) not in (int, float) or not math.isfinite(rate) or not 0 <= rate <= 1:
            raise ValueError("Co-occurrence rates must be finite values in [0, 1]")
        pair = tuple(sorted((left, right)))
        if pair in result:
            raise ValueError("Duplicate unordered pair in co-occurrence table")
        result[pair] = float(rate)
    return result


def residual_cooccurrence(real_rows: list[dict], control_tables: list[list[dict]]) -> list[dict]:
    """Subtract the equally weighted mean of fixed control-window rates.

    Absent pairs in an existing table have rate zero. No control table at all is
    different: background and residual then remain null, not invented zeros.
    """
    real = _rate_table(real_rows)
    controls = [_rate_table(rows) for rows in control_tables]
    pairs = set(real)
    for table in controls:
        pairs.update(table)
    result = []
    for left, right in sorted(pairs):
        key = left, right
        raw = real.get(key, 0.0)
        background = sum(table.get(key, 0.0) for table in controls) / len(controls) if controls else None
        result.append({"left": left, "right": right, "raw_rate": raw,
                       "background_rate": background,
                       "residual_rate": raw-background if background is not None else None})
    return result
