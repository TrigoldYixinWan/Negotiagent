# Hierarchical counterfactual topic graph

Base commit: 864bbd8b2d5fff45a4e840e29764cfcbf2b1ed15. Existing untracked FWB implementation and runs are inputs, not files to overwrite.

Build a sentence-preserving corpus/document/paragraph/sentence graph from the original FWB ZIP. Add overlapping probabilistic topics, exact keyword/sentence/paragraph indices, transparent attention-like retrieval priorities, a budgeted learning explorer with nonzero global exploration, typed evidence relations, actual-text counterfactual review import, complete-family signed effects, rule-constrained traversal and a local minimal inspection UI. All maintained prompts are English.

Success: a fresh FWB run from ZIP plus automated hierarchy/exploration/review-contract tests, logged same-corpus pilot reviews, budget-matched exploration checks and feedback revisions. Structural feasibility and observed pilot results must be distinguished from exhaustive semantic quality or real-world causal identification.

Outputs: hierarchy.json, topics.json, index.json, exploration.jsonl, review_queue.jsonl, reviews.jsonl, relations.json, counterfactual_worlds.jsonl, effects.jsonl, graph.json, validation.json, index.html. Current assistant reviews are labeled separately from external-API calls. Never silently replace unavailable judgments with formula scores.
