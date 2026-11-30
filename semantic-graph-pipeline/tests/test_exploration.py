import json
import math

import pytest

from semgraph.exploration import BudgetExplorer, CandidateSpace, pair_key


def sentences():
    return [
        {"id": "a", "doc_id": "d1", "parent_id": "p1", "text": "Aid guards", "keywords": ["aid", "guards"], "topic_weights": [.9, .1]},
        {"id": "b", "doc_id": "d1", "parent_id": "p1", "text": "Aid arrives", "keywords": ["aid"], "topic_weights": [.8, .2]},
        {"id": "c", "doc_id": "d1", "parent_id": "p2", "text": "Markets", "keywords": ["markets"], "topic_weights": [.3, .7]},
        {"id": "d", "doc_id": "d2", "parent_id": "p3", "text": "Employment", "keywords": ["employment"], "topic_weights": [.1, .9]},
        {"id": "e", "doc_id": "d2", "parent_id": "p4", "text": "No common words", "keywords": ["zebra"], "topic_weights": [0., 0.]},
    ]


def test_lazy_universe_and_exclusive_scope_counts():
    space = CandidateSpace(sentences())
    assert space.total_pairs == 10
    assert space.stratum_totals == {"paragraph": 1, "document": 3, "corpus": 6}
    assert space.pair_record("a", "b")["scope"] == "paragraph"
    assert space.pair_record("a", "c")["scope"] == "document"
    assert space.pair_record("a", "e")["scope"] == "corpus"
    assert not hasattr(space, "all_pairs")
    assert pair_key("a", "b") == pair_key("b", "a")
    assert pair_key("a,b", "c") != pair_key("a", "b,c")


def test_attention_is_normalized_only_inside_returned_panel():
    space = CandidateSpace(sentences())
    rows = space.propose("a", "corpus", limit=2)
    assert len(rows) == 2
    assert math.isclose(sum(row["attention_score"] for row in rows), 1.)
    assert all(row["attention_scope"] == "returned_candidate_panel" for row in rows)
    zero_similarity = space.pair_record("a", "e")
    assert zero_similarity["features"]["lexical_overlap"] == 0
    assert zero_similarity["features"]["topic_similarity"] == 0
    assert space.propose("a", "document", limit=0) == []


def test_global_exploration_reaches_zero_similarity_and_exhausts_without_duplicates():
    explorer = BudgetExplorer(CandidateSpace(sentences()), seed=3, epsilon=1.)
    selected = explorer.select(100)
    ids = [row["pair_id"] for row in selected]
    assert len(ids) == len(set(ids)) == 10
    assert pair_key("a", "e") in ids
    assert all(row["selection_mode"] == "uniform_global" for row in selected)
    assert all(math.isclose(row["pair_reachability_lower_bound"], 1 / row["remaining_pairs_before"]) for row in selected)
    assert explorer.select_one() is None
    assert explorer.summary()["observed_reviews"] == 0
    assert explorer.summary()["unmeasured_pairs"] == 10
    assert explorer.summary()["unselected_pairs"] == 0


def test_all_policies_obey_same_pair_budget_and_missing_feedback_stays_unknown():
    for policy in ("bandit", "static", "random"):
        explorer = BudgetExplorer(CandidateSpace(sentences()), seed=8)
        rows = explorer.select(6, policy=policy)
        assert len(rows) == 6
        assert len({row["pair_id"] for row in rows}) == 6
        assert all(row["reward_status"] == "unreviewed" for row in rows)
        summary = explorer.summary()
        assert summary["selected_without_review"] == 6
        assert summary["mean_observed_reward"] is None
        assert summary["feedback_status"] == "no_observed_feedback"


def test_observed_feedback_changes_stratum_statistics_without_filling_unknowns():
    explorer = BudgetExplorer(CandidateSpace(sentences()), epsilon=.01)
    row = explorer.select_one()
    explorer.update(row["pair_id"], .8)
    summary = explorer.summary()
    assert summary["observed_reviews"] == 1
    assert summary["strata"][row["scope"]]["mean_reward"] == .8
    assert summary["unmeasured_pairs"] == 9
    explorer.update(row, {"reward": .2})
    assert explorer.summary()["observed_reviews"] == 1
    assert math.isclose(explorer.summary()["mean_observed_reward"], .2)
    with pytest.raises(ValueError, match="selected pair"):
        explorer.update(pair_key("a", "e"), .5)


def test_only_observed_feedback_map_entries_are_consumed_sequentially():
    explorer = BudgetExplorer(CandidateSpace(sentences()), epsilon=.1)
    oracle = {pair_key("a", "b"): {"reward": 1.}}
    rows = explorer.select(10, feedback=oracle)
    assert explorer.summary()["observed_reviews"] == 1
    assert sum(row["reward_status"] == "observed" for row in rows) == 1
    assert explorer.summary()["selected_without_review"] == 9


def test_sequential_callback_feedback_is_explicitly_observed():
    calls = []
    def review(row):
        calls.append(row["pair_id"])
        return {"reward": 1. if row["scope"] == "corpus" else .1}
    explorer = BudgetExplorer(CandidateSpace(sentences()), epsilon=.05)
    rows = explorer.run(8, judge=review)
    assert len(calls) == len(rows) == explorer.summary()["observed_reviews"] == 8
    assert all(row["reward_status"] == "observed" for row in rows)
    assert all(row["observed_reward_count_before"] >= 0 for row in rows)


def test_seed_determinism_and_json_roundtrip_resume():
    one = BudgetExplorer(CandidateSpace(sentences()), seed=14, epsilon=.3)
    two = BudgetExplorer(CandidateSpace(sentences()), seed=14, epsilon=.3)
    assert one.select(3) == two.select(3)
    first = next(iter(one.selected))
    one.update(first, .7)
    state = json.loads(json.dumps(one.state_dict()))
    resumed = BudgetExplorer(CandidateSpace(sentences()), seed=999, epsilon=.3)
    resumed.load_state_dict(state)
    assert resumed.summary() == one.summary()
    assert resumed.select(7) == one.select(7)


def test_static_policy_can_exhaust_all_scopes_without_top_k_starvation():
    explorer = BudgetExplorer(CandidateSpace(sentences()), epsilon=.2)
    assert len(explorer.select(10, policy="static")) == 10
    assert explorer.summary()["unselected_pairs"] == 0


@pytest.mark.parametrize("epsilon", [0, -1, 1.1, float("nan")])
def test_nonzero_bounded_exploration_enforced(epsilon):
    with pytest.raises(ValueError, match="epsilon"):
        BudgetExplorer(CandidateSpace(sentences()), epsilon=epsilon)


@pytest.mark.parametrize("reward", [None, True, -1, 1.1, float("nan"), {"label": "support"}])
def test_invalid_or_missing_reward_cannot_become_zero(reward):
    explorer = BudgetExplorer(CandidateSpace(sentences()))
    row = explorer.select_one()
    with pytest.raises(ValueError, match="reward"):
        explorer.update(row, reward)


def test_empty_and_single_sentence_spaces_do_not_invent_pairs():
    for data in ([], sentences()[:1]):
        explorer = BudgetExplorer(CandidateSpace(data))
        assert explorer.select(20) == []
        assert explorer.summary()["total_pairs"] == 0


def test_invalid_configuration_and_universe_rejected():
    with pytest.raises(ValueError, match="unique"):
        CandidateSpace(sentences() + sentences()[:1])
    with pytest.raises(ValueError, match="dimension"):
        CandidateSpace(sentences() + [{"id": "z", "doc_id": "dz", "parent_id": "pz", "topic_weights": [1]}])
    with pytest.raises(ValueError, match="globally unique"):
        CandidateSpace(sentences() + [{"id": "z", "doc_id": "dz", "parent_id": "p1", "topic_weights": [.5, .5]}])
    explorer = BudgetExplorer(CandidateSpace(sentences()))
    with pytest.raises(ValueError, match="budget"):
        explorer.select(-1)
    with pytest.raises(ValueError, match="policy"):
        explorer.select_one("compressed_by_llm")


def test_document_balanced_priority_anchors_do_not_follow_log_length():
    data = [{"id": f"log:{i}", "doc_id": "log", "parent_id": f"log:p{i}", "text": "guard"} for i in range(200)]
    data += [{"id": f"short{d}:{i}", "doc_id": f"short{d}", "parent_id": f"short{d}:p{i}", "text": "guard"}
             for d in range(2) for i in range(2)]
    explorer = BudgetExplorer(CandidateSpace(data, anchor_balance="document"), seed=42)
    counts = dict.fromkeys(("log", "short0", "short1"), 0)
    for _ in range(300):
        row = explorer._priority_unseen("corpus")
        counts[row["anchor_doc_id"]] += 1
    assert all(65 <= count <= 135 for count in counts.values())
    assert counts["log"] < 150  # Sentence-uniform anchors would be ~294/300.


def test_bandit_logs_positive_reachability_without_claiming_exact_propensity():
    explorer = BudgetExplorer(CandidateSpace(sentences()), epsilon=.2)
    for row in explorer.select(5):
        assert math.isclose(row["pair_reachability_lower_bound"], .2 / row["remaining_pairs_before"])
        assert row["global_exploration_probability"] == .2
        assert "not_exact_propensity" in row["propensity_status"]


def test_bandit_allocation_responds_to_a_controlled_observed_reward_fixture():
    # This tests policy mechanics, not semantic quality or real-corpus gain.
    data = [{"id": f"d{d}:p{p}:s{i}", "doc_id": f"d{d}", "parent_id": f"d{d}:p{p}",
             "text": "same", "keywords": ["same"], "topic_weights": [1.]}
            for d in range(3) for p in range(2) for i in range(3)]
    observed = lambda row: float(row["scope"] == "corpus")
    bandit = BudgetExplorer(CandidateSpace(data), seed=42, epsilon=.01)
    static = BudgetExplorer(CandidateSpace(data), seed=42, epsilon=.01)
    bandit.select(40, judge=observed)
    static.select(40, judge=observed, policy="static")
    assert bandit.summary()["strata"]["corpus"]["selected"] > static.summary()["strata"]["corpus"]["selected"]
    assert bandit.summary()["observed_reviews"] == static.summary()["observed_reviews"] == 40


def test_pending_caps_pause_batch_without_inventing_reviews():
    explorer = BudgetExplorer(CandidateSpace(sentences()), epsilon=.2, max_pending_per_scope=1)
    rows = explorer.select(10)
    assert len(rows) == 3
    assert {row["scope"] for row in rows} == {"paragraph", "document", "corpus"}
    assert explorer.select_one() is None
    summary = explorer.summary()
    assert summary["waiting_for_feedback"] is True
    assert summary["selection_status"] == "waiting_for_feedback"
    assert summary["observed_reviews"] == 0
    assert summary["unmeasured_pairs"] == 10
    assert summary["currently_reachable_unselected_pairs"] == 0
    assert summary["temporarily_paused_unselected_pairs"] == 7
    assert all(arm["pending"] == 1 for arm in summary["strata"].values())


def test_observed_feedback_reopens_only_its_paused_scope():
    explorer = BudgetExplorer(CandidateSpace(sentences()), seed=3, epsilon=1., max_pending_per_scope=1)
    rows = explorer.select(10)
    corpus = next(row for row in rows if row["scope"] == "corpus")
    explorer.update(corpus, .75)
    summary = explorer.summary()
    assert summary["waiting_for_feedback"] is False
    assert summary["eligible_scopes"] == ["corpus"]
    row = explorer.select_one()
    assert row["scope"] == "corpus"
    assert row["selection_mode"] == "uniform_eligible_scopes"
    assert row["eligible_remaining_pairs_before"] == 5
    assert row["remaining_pairs_before"] == 7
    assert math.isclose(row["pair_reachability_lower_bound"], 1/5)
    assert "currently_eligible_scopes_only" in row["reachability_scope"]
    assert row["paused_scopes_before"] == ["document"]
    assert explorer.summary()["waiting_for_feedback"] is True
    assert explorer.summary()["observed_reviews"] == 1


def test_pending_cap_applies_to_every_policy_and_immediate_reviews_allow_progress():
    for policy in ("bandit", "static", "random"):
        explorer = BudgetExplorer(CandidateSpace(sentences()), epsilon=.2, max_pending_per_scope=1)
        rows = explorer.select(10, policy=policy)
        assert len(rows) == 3
        assert all(arm["pending"] <= 1 for arm in explorer.summary()["strata"].values())
        immediate = BudgetExplorer(CandidateSpace(sentences()), epsilon=.2, max_pending_per_scope=1)
        assert len(immediate.select(10, policy=policy, judge=lambda row: .5)) == 10
        assert immediate.summary()["observed_reviews"] == 10
        assert immediate.summary()["selection_status"] == "candidate_universe_exhausted"


def test_pending_cap_state_identity_and_json_resume():
    one = BudgetExplorer(CandidateSpace(sentences()), epsilon=.2, max_pending_per_scope=1)
    one.select(2)
    state = json.loads(json.dumps(one.state_dict()))
    restored = BudgetExplorer(CandidateSpace(sentences()), epsilon=.2, max_pending_per_scope=1)
    restored.load_state_dict(state)
    assert restored.summary() == one.summary()
    assert restored.select(10) == one.select(10)
    uncapped = BudgetExplorer(CandidateSpace(sentences()), epsilon=.2)
    with pytest.raises(ValueError, match="pending-feedback cap"):
        uncapped.load_state_dict(state)


@pytest.mark.parametrize("cap", [0, -1, .5, True])
def test_invalid_pending_caps_rejected(cap):
    with pytest.raises(ValueError, match="max_pending_per_scope"):
        BudgetExplorer(CandidateSpace(sentences()), max_pending_per_scope=cap)
