import pytest

from semgraph.cooccurrence import count_cooccurrence, residual_cooccurrence


def table(texts, **options):
    return count_cooccurrence([{"text": text} for text in texts], options)


def by_pair(rows):
    return {(row["left"], row["right"]): row for row in rows}


def test_segment_sets_not_token_repetitions_and_denominator():
    result = table(["Power power power machine", "a b", "", "   ", "machine power"])
    assert result == [{"left": "machine", "right": "power", "count": 2,
                       "windows": 3, "rate": 2 / 3}]


def test_case_and_minimum_token_length():
    result = by_pair(table(["Sensor sensor A", "Sensor B"], min_token_length=1))
    assert result[("a", "sensor")]["rate"] == 0.5
    assert result[("b", "sensor")]["rate"] == 0.5
    assert ("Sensor", "sensor") not in result
    preserved = by_pair(table(["Sensor sensor"], lowercase=False))
    assert preserved[("Sensor", "sensor")]["count"] == 1
    assert table(["one xy machine"], min_token_length=4) == []


def test_unicode_runs_are_not_a_chinese_word_segmenter():
    result = by_pair(table(["传感器已校准 power"], min_token_length=2))
    assert result[("power", "传感器已校准")]["count"] == 1
    assert not any("传感器" in pair for pair in result)


def test_punctuation_and_short_only_windows_still_count():
    result = table(["alpha_beta, gamma!", "!", "a"])
    assert {row["windows"] for row in result} == {3}
    assert {row["rate"] for row in result} == {1/3}
    assert len(result) == 3


def test_fixed_control_mean_union_and_signed_negative_residual():
    real = table(["alpha beta", "a"])
    controls = [table(["alpha beta"]), table(["alpha gamma"])]
    result = by_pair(residual_cooccurrence(real, controls))
    assert result[("alpha", "beta")] == {"left": "alpha", "right": "beta",
        "raw_rate": 0.5, "background_rate": 0.5, "residual_rate": 0.0}
    assert result[("alpha", "gamma")]["raw_rate"] == 0
    assert result[("alpha", "gamma")]["background_rate"] == 0.5
    assert result[("alpha", "gamma")]["residual_rate"] == -0.5


def test_no_control_is_null_not_an_assumed_zero_background():
    real = table(["alpha beta"])
    without_control = residual_cooccurrence(real, [])
    assert without_control[0]["raw_rate"] == 1
    assert without_control[0]["background_rate"] is None
    assert without_control[0]["residual_rate"] is None
    with_empty_control = residual_cooccurrence(real, [[]])
    assert with_empty_control[0]["background_rate"] == 0
    assert with_empty_control[0]["residual_rate"] == 1
    assert residual_cooccurrence([], []) == []


@pytest.mark.parametrize("options", [{"window":"sentence"}, {"min_token_length":0},
                                      {"min_token_length":True}, {"lowercase":"yes"}])
def test_invalid_settings_rejected(options):
    with pytest.raises(ValueError):
        table(["alpha beta"], **options)


def test_duplicate_and_nonfinite_rate_tables_rejected():
    with pytest.raises(ValueError, match="Duplicate"):
        residual_cooccurrence([{"left":"a","right":"b","rate":1},
                               {"left":"b","right":"a","rate":1}], [])
    with pytest.raises(ValueError, match="finite"):
        residual_cooccurrence([{"left":"a","right":"b","rate":float("nan")}], [])
