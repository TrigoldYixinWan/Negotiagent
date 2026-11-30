import copy

import pytest
from pydantic import ValidationError

from semgraph.graph_policy import SubgraphControlView, execute_subgraph_selection


def test_guarded_selection_view_and_stop_after_positive_marginals():
    def row(index, **updates):
        return {
            "id": f"B{index:06d}", "sourceIds": ["S000000"], "documentIds": ["D000000"],
            "startDocument": "D000000", "endDocument": "D000000", "topicIds": ["T000000"],
            "hotspot": 0.8, "action": 0.7, "uncertainty": 0.0, "documentHops": 0,
            "forwardDistance": 0, "backwardDistance": 0, "textBytes": 12, "neighbors": [],
            "blockedReasons": [], **updates,
        }

    payload = {
        "schemaVersion": "subgraph-control-1", "snapshotId": "snapshot", "familyId": "family", "asOfTurn": 1,
        "budgets": {"maxCards": 3, "maxSources": 1, "maxBriefBytes": 100, "maxExpansions": 1},
        "seedIds": ["B000000"], "bundles": [
            row(0, neighbors=[{"id": "B000001", "direction": "forward"}, {"id": "B000002", "direction": "both"}]),
            row(1, blockedReasons=["invalid_anchor"]),
            row(2, hotspot=0.1),
        ],
    }
    view = SubgraphControlView.model_validate(payload)
    result = execute_subgraph_selection(view)
    assert result["bundleIds"] == ["B000000"]
    assert result["trace"][0]["revealed"] == ["B000002"]
    assert result["stopReason"] == "nonpositive_marginal_utility"
    assert result["utility"]["costs"]["textBytes"] == 14
    assert "B000001" not in execute_subgraph_selection(view, plan="A")["bundleIds"]
    with pytest.raises(ValueError, match="admitted alias"):
        execute_subgraph_selection(view, plan="C", priorities={"B000001": 1.0})
    poisoned = copy.deepcopy(payload)
    poisoned["bundles"][0]["text"] = "forbidden source text"
    with pytest.raises(ValidationError):
        SubgraphControlView.model_validate(poisoned)
