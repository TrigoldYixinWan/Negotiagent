"""Lazy, budgeted sentence-pair exploration with explicit observed feedback.

Retrieval priorities are not semantic relations. The learning policy is a
stratum-UCB bandit over paragraph, document and cross-document proposals, not a
trained contextual policy or multi-step reinforcement-learning agent. A uniform
global epsilon branch keeps every currently eligible unselected pair reachable
without allocating an N-by-N matrix. Optional pending-review caps temporarily
pause scopes until observed feedback arrives; no all-pairs reachability claim
applies while a scope is paused. Missing reviews never become zero rewards.
"""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Mapping
import copy
import heapq
import json
import math
import random
import re
from typing import Any


SCOPES = ("paragraph", "document", "corpus")


def pair_key(left: str, right: str) -> str:
    """Unambiguous, direction-free ID; typed semantic edges may be directional."""
    if left == right:
        raise ValueError("A pair requires two distinct sentence IDs")
    return json.dumps(sorted((left, right)), ensure_ascii=False, separators=(",", ":"))


def _tuple_tree(value: Any) -> Any:
    if isinstance(value, list):
        return tuple(_tuple_tree(item) for item in value)
    return value


class CandidateSpace:
    """An implicit complete pair universe and small, transparent proposal panels.

    Scopes are exclusive strata: same paragraph; same document but different
    paragraphs; different documents. ``attention_score`` is a softmax retrieval
    weight within the returned panel, never a calibrated relevance probability.
    Proposing candidates takes O(N log(limit)) time at most, O(N + limit) memory;
    there is no permanently pruned candidate shortlist.
    """

    def __init__(self, sentences: list[dict], seed: int = 42,
                 lexical_weight: float = .45, topic_weight: float = .45,
                 scope_weight: float = .10, anchor_balance: str = "document"):
        sentences=[s for s in sentences if s.get("structural_role","active")=="active"]
        self.sentences = {str(item["id"]): copy.deepcopy(item) for item in sentences}
        if len(self.sentences) != len(sentences):
            raise ValueError("Sentence IDs must be unique")
        self.ids = tuple(self.sentences)
        self.seed = seed
        self.rng = random.Random(seed)
        if anchor_balance not in {"document", "sentence"}:
            raise ValueError("anchor_balance must be document or sentence")
        self.anchor_balance = anchor_balance
        weights = (lexical_weight, topic_weight, scope_weight)
        if any(not math.isfinite(w) or w < 0 for w in weights) or sum(weights) <= 0:
            raise ValueError("Retrieval weights must be finite, nonnegative and nonzero")
        total = sum(weights)
        self.weights = tuple(w / total for w in weights)
        self.by_paragraph: dict[str, list[str]] = defaultdict(list)
        self.by_document: dict[str, list[str]] = defaultdict(list)
        self.keywords: dict[str, set[str]] = {}
        self.topics: dict[str, tuple[float, ...]] = {}
        paragraph_owners: dict[str, str] = {}
        for sid, item in self.sentences.items():
            if not item.get("doc_id") or not item.get("parent_id"):
                raise ValueError("Sentence requires doc_id and paragraph parent_id")
            owner = paragraph_owners.setdefault(item["parent_id"], item["doc_id"])
            if owner != item["doc_id"]:
                raise ValueError("Paragraph parent_id must be globally unique across documents")
            self.by_document[item["doc_id"]].append(sid)
            self.by_paragraph[item["parent_id"]].append(sid)
            words = item.get("keywords")
            if words is None:
                words = re.findall(r"[A-Za-z][A-Za-z'-]{2,}", item.get("text", ""))
            self.keywords[sid] = {str(word).casefold() for word in words}
            topic = tuple(float(value) for value in item.get("topic_weights", []))
            if item.get("topic_informative") is False:
                topic = tuple(0.0 for _ in topic)
            if any(not math.isfinite(v) or v < 0 for v in topic):
                raise ValueError("Topic weights must be finite and nonnegative")
            self.topics[sid] = topic
        dimensions = {len(t) for t in self.topics.values() if t}
        if len(dimensions) > 1:
            raise ValueError("Topic vectors must share a dimension")
        self.total_pairs = len(self.ids) * (len(self.ids) - 1) // 2
        same_paragraph = sum(len(v) * (len(v) - 1) // 2 for v in self.by_paragraph.values())
        same_document = sum(len(v) * (len(v) - 1) // 2 for v in self.by_document.values())
        self.stratum_totals = {"paragraph": same_paragraph,
                               "document": same_document - same_paragraph,
                               "corpus": self.total_pairs - same_document}

    def scope(self, left: str, right: str) -> str:
        a, b = self.sentences[left], self.sentences[right]
        if a["parent_id"] == b["parent_id"]:
            return "paragraph"
        return "document" if a["doc_id"] == b["doc_id"] else "corpus"

    def pair_record(self, a: str | dict, b: str | dict) -> dict:
        left, right = sorted((a["id"] if isinstance(a, dict) else a,
                              b["id"] if isinstance(b, dict) else b))
        pid = pair_key(left, right)
        if left not in self.sentences or right not in self.sentences:
            raise ValueError("Unknown sentence ID")
        scope = self.scope(left, right)
        wa, wb = self.keywords[left], self.keywords[right]
        lexical = len(wa & wb) / len(wa | wb) if wa | wb else 0.0
        ta, tb = self.topics[left], self.topics[right]
        norm = math.sqrt(sum(x*x for x in ta) * sum(x*x for x in tb))
        topic = sum(x*y for x, y in zip(ta, tb)) / norm if norm else 0.0
        topic = min(1.0, max(0.0, topic))
        scope_bonus = {"paragraph": 1.0, "document": .5, "corpus": 0.0}[scope]
        priority = sum(w * value for w, value in zip(self.weights, (lexical, topic, scope_bonus)))
        return {"pair_id": pid, "source": left, "target": right,
                "members": [left, right], "scope": scope,
                "features": {"lexical_overlap": lexical, "topic_similarity": topic,
                             "scope_bonus": scope_bonus},
                "priority": priority, "attention_score": 1.0,
                "attention_scope": "singleton_panel",
                "proposal": "retrieval_priority_not_semantic_or_causal_evidence"}

    def _partners(self, anchor: str, scope: str) -> list[str]:
        if anchor not in self.sentences:
            raise ValueError("Unknown anchor sentence")
        if scope not in SCOPES:
            raise ValueError("Unknown search scope")
        item = self.sentences[anchor]
        if scope == "paragraph":
            return [sid for sid in self.by_paragraph[item["parent_id"]] if sid != anchor]
        if scope == "document":
            return [sid for sid in self.by_document[item["doc_id"]]
                    if self.sentences[sid]["parent_id"] != item["parent_id"]]
        return [sid for sid in self.ids if self.sentences[sid]["doc_id"] != item["doc_id"]]

    def propose(self, anchor_id: str, scope: str = "paragraph", limit: int = 12,
                explore: bool = False, exclude: set[str] | None = None) -> list[dict]:
        if type(limit) is not int or limit < 0:
            raise ValueError("Candidate panel limit must be a nonnegative integer")
        pool = self._partners(anchor_id, scope)
        if exclude:
            pool = [sid for sid in pool if pair_key(anchor_id, sid) not in exclude]
        if not limit or not pool:
            return []
        if explore:
            chosen = self.rng.sample(pool, min(limit, len(pool)))
            records = [self.pair_record(anchor_id, sid) for sid in chosen]
        else:
            records = heapq.nlargest(limit, (self.pair_record(anchor_id, sid) for sid in pool),
                                    key=lambda row: (row["priority"], row["pair_id"]))
        maximum = max(row["priority"] for row in records)
        scores = [math.exp(row["priority"] - maximum) for row in records]
        denominator = sum(scores)
        for row, score in zip(records, scores):
            row["attention_score"] = score / denominator
            row["attention_scope"] = "returned_candidate_panel"
            row["proposal"] = "uniform_scope_panel" if explore else "lexical_topic_scope_panel"
        return records


class BudgetExplorer:
    """Stratum-UCB allocation with nonzero random exploration of eligible pairs.

    Feedback is a bounded reward from an observed review, not a semantic label
    inferred from lexical features. Unknown/missing reviews are left pending.
    ``select`` returns newly selected unique pairs; repeated calls continue the
    same budget ledger. A budget counts pairs, not model calls or token cost.
    Optional pending caps apply to every policy. A batch stops with explicit
    waiting_for_feedback when all remaining strata are paused. Positive
    reachability is conditional on eligible scopes, not an exact propensity.
    """

    def __init__(self, space: CandidateSpace, seed: int = 42,
                 epsilon: float = .2, ucb_c: float = 1.0,
                 max_pending_per_scope: int | None = None):
        if not math.isfinite(epsilon) or not 0 < epsilon <= 1:
            raise ValueError("epsilon must be positive and at most one")
        if not math.isfinite(ucb_c) or ucb_c < 0:
            raise ValueError("ucb_c must be finite and nonnegative")
        if max_pending_per_scope is not None and (type(max_pending_per_scope) is not int or max_pending_per_scope < 1):
            raise ValueError("max_pending_per_scope must be a positive integer or None")
        self.space, self.seed = space, seed
        self.epsilon, self.ucb_c = epsilon, ucb_c
        self.max_pending_per_scope = max_pending_per_scope
        self.rng = random.Random(seed)
        self.selected: dict[str, dict] = {}
        self.feedback: dict[str, float] = {}
        self.selection_counts = dict.fromkeys(SCOPES, 0)
        self.observed_counts = dict.fromkeys(SCOPES, 0)
        self.reward_sums = dict.fromkeys(SCOPES, 0.0)

    def _available_scopes(self) -> list[str]:
        return [scope for scope in SCOPES
                if self.selection_counts[scope] < self.space.stratum_totals[scope]
                and (self.max_pending_per_scope is None or
                     self.selection_counts[scope] - self.observed_counts[scope] < self.max_pending_per_scope)]

    def _eligible_remaining(self, scopes: list[str]) -> int:
        return sum(self.space.stratum_totals[scope] - self.selection_counts[scope]
                   for scope in scopes)

    def _ucb(self, scope: str) -> tuple[float | None, float]:
        count = self.observed_counts[scope]
        mean = self.reward_sums[scope] / count if count else None
        bonus = self.ucb_c * math.sqrt(math.log(2 + len(self.feedback)) / max(1, count))
        return mean, bonus

    def _choose_scope(self, policy: str) -> str:
        scopes = self._available_scopes()
        if policy == "static":
            return min(scopes, key=lambda scope: (self.selection_counts[scope], SCOPES.index(scope)))
        unobserved = [scope for scope in scopes if not self.observed_counts[scope]]
        if unobserved:
            # Pending reviews are not zero rewards. Balance cold-start proposals
            # until each available stratum has an actual observed reward.
            return min(unobserved,
                       key=lambda scope: (self.selection_counts[scope], SCOPES.index(scope)))
        return max(scopes, key=lambda scope: (sum(self._ucb(scope)),
                                              -self.selection_counts[scope]))

    def _uniform_unseen(self, eligible_scopes: list[str] | None = None) -> dict:
        eligible_scopes = self._available_scopes() if eligible_scopes is None else eligible_scopes
        remaining = self._eligible_remaining(eligible_scopes)
        if not remaining:
            raise ValueError("No currently eligible unseen pairs")
        for _ in range(128):
            a, b = self.rng.sample(self.space.ids, 2)
            pid = pair_key(a, b)
            if pid not in self.selected and self.space.scope(a, b) in eligible_scopes:
                record = self.space.pair_record(a, b)
                record["attention_score"] = None
                record["attention_scope"] = "not_used_for_uniform_exploration"
                record["proposal"] = "uniform_eligible_rejection_sample"
                record["uniform_unseen_probability"] = 1 / remaining
                return record
        # Reservoir sampling keeps exact uniformity near exhaustion without an
        # N-by-N allocation. This slow branch is intended for tiny dense tests.
        chosen = None
        seen = 0
        for i, a in enumerate(self.space.ids):
            for b in self.space.ids[i + 1:]:
                if pair_key(a, b) in self.selected:
                    continue
                if self.space.scope(a, b) not in eligible_scopes:
                    continue
                seen += 1
                if self.rng.randrange(seen) == 0:
                    chosen = (a, b)
        assert chosen is not None
        record = self.space.pair_record(*chosen)
        record.update(attention_score=None, attention_scope="not_used_for_uniform_exploration",
                      proposal="uniform_eligible_reservoir_sample",
                      uniform_unseen_probability=1 / remaining)
        return record

    def _priority_unseen(self, scope: str) -> dict:
        # Random document order followed by random within-document order makes
        # the first eligible document uniform, instead of letting long logs
        # dominate anchor selection. This changes only the priority branch;
        # the global branch is always uniform over unseen sentence pairs.
        if self.space.anchor_balance == "document":
            documents = list(self.space.by_document)
            self.rng.shuffle(documents)
            anchors = []
            for document in documents:
                local = list(self.space.by_document[document])
                self.rng.shuffle(local)
                anchors.extend(local)
        else:
            anchors = list(self.space.ids)
            self.rng.shuffle(anchors)
        excluded = set(self.selected)
        for anchor in anchors:
            panel = self.space.propose(anchor, scope, limit=12, exclude=excluded)
            if panel:
                row = panel[0]
                row["anchor_id"] = anchor
                row["anchor_doc_id"] = self.space.sentences[anchor]["doc_id"]
                row["anchor_balance"] = self.space.anchor_balance
                row["candidate_panel_size"] = len(panel)
                return row
        raise RuntimeError("Stratum counts disagree with implicit candidate universe")

    def select_one(self, policy: str = "bandit") -> dict | None:
        if policy not in {"bandit", "static", "random"}:
            raise ValueError("Unknown exploration policy")
        if len(self.selected) >= self.space.total_pairs:
            return None
        available_scopes = self._available_scopes()
        if not available_scopes:
            # Stop a batch instead of repeatedly favoring the currently best
            # arm while all its new rewards remain pending. Feedback reopens
            # a paused stratum; a missing review is never a zero reward.
            return None
        remaining = self.space.total_pairs - len(self.selected)
        eligible_remaining = self._eligible_remaining(available_scopes)
        exploration_probability = 1.0 if policy == "random" else (self.epsilon if policy == "bandit" else 0.0)
        uniform = policy == "random" or (policy == "bandit" and self.rng.random() < self.epsilon)
        if uniform:
            row = self._uniform_unseen(available_scopes)
            mode = "uniform_global" if eligible_remaining == remaining else "uniform_eligible_scopes"
        else:
            scope = self._choose_scope(policy)
            row = self._priority_unseen(scope)
            mode = "stratum_ucb" if policy == "bandit" else "static_priority"
        scope = row["scope"]
        mean, bonus = self._ucb(scope)
        row.update(selection_round=len(self.selected) + 1, policy=policy,
                   selection_mode=mode, epsilon=self.epsilon if policy == "bandit" else None,
                   max_pending_per_scope=self.max_pending_per_scope,
                   global_exploration_probability=exploration_probability,
                   remaining_pairs_before=remaining,
                   eligible_remaining_pairs_before=eligible_remaining,
                   eligible_scopes_before=list(available_scopes),
                   paused_scopes_before=[scope for scope in SCOPES if scope not in available_scopes and
                                         self.selection_counts[scope] < self.space.stratum_totals[scope]],
                   pair_reachability_lower_bound=exploration_probability / eligible_remaining,
                   reachability_scope="currently_eligible_scopes_only; pending_scopes_resume_after_feedback",
                   propensity_status="reachability_lower_bound_not_exact_propensity_or_off_policy_weight",
                   observed_reward_count_before=self.observed_counts[scope],
                   observed_mean_reward_before=mean, uncertainty_bonus_before=bonus,
                   reward_status="unreviewed", observed_reward=None)
        self.selected[row["pair_id"]] = row
        self.selection_counts[scope] += 1
        return copy.deepcopy(row)

    def update(self, pair_id: str | dict, reward: float | dict) -> None:
        if isinstance(pair_id, dict):
            pair_id = pair_id["pair_id"]
        if pair_id not in self.selected:
            raise ValueError("Feedback may update only a selected pair")
        if isinstance(reward, Mapping):
            reward = reward.get("reward")
        if isinstance(reward, bool) or not isinstance(reward, (int, float)) or not math.isfinite(reward) or not 0 <= reward <= 1:
            raise ValueError("Observed reward must be a finite number in [0,1]")
        scope = self.selected[pair_id]["scope"]
        previous = self.feedback.get(pair_id)
        if previous is None:
            self.observed_counts[scope] += 1
        else:
            self.reward_sums[scope] -= previous
        self.feedback[pair_id] = float(reward)
        self.reward_sums[scope] += float(reward)
        self.selected[pair_id].update(reward_status="observed", observed_reward=float(reward))

    def select(self, budget: int, feedback: Mapping[str, Any] | None = None,
               policy: str = "bandit", judge: Callable[[dict], Any] | None = None) -> list[dict]:
        if type(budget) is not int or budget < 0:
            raise ValueError("Pair budget must be a nonnegative integer")
        if feedback is not None and judge is not None:
            raise ValueError("Provide either logged feedback or a judge callback, not both")
        result = []
        for _ in range(budget):
            row = self.select_one(policy)
            if row is None:
                break
            value = judge(copy.deepcopy(row)) if judge else (feedback or {}).get(row["pair_id"])
            if value is not None:
                self.update(row["pair_id"], value)
            result.append(copy.deepcopy(self.selected[row["pair_id"]]))
        return result

    def run(self, budget: int, feedback: Mapping[str, Any] | None = None,
            policy: str = "bandit", judge: Callable[[dict], Any] | None = None) -> list[dict]:
        return self.select(budget, feedback=feedback, policy=policy, judge=judge)

    def summary(self) -> dict:
        observed = len(self.feedback)
        available = self._available_scopes()
        eligible_remaining = self._eligible_remaining(available)
        unselected = self.space.total_pairs - len(self.selected)
        waiting = bool(unselected and not available)
        return {"policy_kind": "stratum_ucb_not_contextual_or_multistep_rl",
                "candidate_universe": "all_unordered_distinct_sentence_pairs",
                "total_pairs": self.space.total_pairs,
                "selected_pairs": len(self.selected),
                "unmeasured_pairs": self.space.total_pairs - len(self.feedback),
                "unselected_pairs": self.space.total_pairs - len(self.selected),
                "observed_reviews": observed,
                "selected_without_review": len(self.selected) - observed,
                "max_pending_per_scope": self.max_pending_per_scope,
                "eligible_scopes": available,
                "currently_reachable_unselected_pairs": eligible_remaining,
                "temporarily_paused_unselected_pairs": unselected - eligible_remaining,
                "waiting_for_feedback": waiting,
                "selection_status": "waiting_for_feedback" if waiting else ("candidate_universe_exhausted" if not unselected else "ready"),
                "feedback_status": "observed_reviews_only" if observed else "no_observed_feedback",
                "mean_observed_reward": sum(self.feedback.values()) / observed if observed else None,
                "global_exploration_epsilon": self.epsilon,
                "priority_anchor_balance": self.space.anchor_balance,
                "propensity_status": "reachability_lower_bound_not_exact_propensity_or_off_policy_weight",
                "reachability_scope": "currently_eligible_scopes_only; pending_scopes_resume_after_feedback",
                "strata": {scope: {"total_pairs": self.space.stratum_totals[scope],
                                   "selected": self.selection_counts[scope],
                                   "observed": self.observed_counts[scope],
                                   "pending": self.selection_counts[scope] - self.observed_counts[scope],
                                   "paused_until_feedback": scope not in available and self.selection_counts[scope] < self.space.stratum_totals[scope],
                                   "mean_reward": self._ucb(scope)[0],
                                   "uncertainty_bonus": self._ucb(scope)[1]}
                           for scope in SCOPES}}

    def state_dict(self) -> dict:
        return copy.deepcopy({"schema_version": "sentence-pair-bandit-1",
                              "sentence_ids": list(self.space.ids),
                              "retrieval_weights": self.space.weights,
                              "anchor_balance": self.space.anchor_balance,
                              "seed": self.seed, "epsilon": self.epsilon, "ucb_c": self.ucb_c,
                              "max_pending_per_scope": self.max_pending_per_scope,
                              "rng_state": self.rng.getstate(),
                              "space_rng_state": self.space.rng.getstate(),
                              "selected": self.selected, "feedback": self.feedback})

    def load_state_dict(self, state: dict) -> None:
        if state.get("schema_version") != "sentence-pair-bandit-1" or state.get("sentence_ids") != list(self.space.ids):
            raise ValueError("Policy state requires the same ordered sentence universe")
        if state.get("epsilon") != self.epsilon or state.get("ucb_c") != self.ucb_c:
            raise ValueError("Policy state uses different exploration parameters")
        if state.get("max_pending_per_scope") != self.max_pending_per_scope:
            raise ValueError("Policy state uses a different pending-feedback cap")
        if state.get("anchor_balance") != self.space.anchor_balance or tuple(state.get("retrieval_weights", ())) != self.space.weights:
            raise ValueError("Policy state uses different retrieval parameters")
        self.selected = copy.deepcopy(state["selected"])
        for row in self.selected.values():
            row.update(reward_status="unreviewed", observed_reward=None)
        self.feedback = {}
        self.selection_counts = dict.fromkeys(SCOPES, 0)
        self.observed_counts = dict.fromkeys(SCOPES, 0)
        self.reward_sums = dict.fromkeys(SCOPES, 0.0)
        for pid, row in self.selected.items():
            if pair_key(row["source"], row["target"]) != pid:
                raise ValueError("Policy state contains an invalid pair ID")
            actual_scope = self.space.scope(row["source"], row["target"])
            if actual_scope != row["scope"]:
                raise ValueError("Policy state contains stale hierarchy scopes")
            self.selection_counts[actual_scope] += 1
        for pid, reward in state["feedback"].items():
            self.update(pid, reward)
        self.rng.setstate(_tuple_tree(state["rng_state"]))
        self.space.rng.setstate(_tuple_tree(state["space_rng_state"]))
        self.seed = state["seed"]
