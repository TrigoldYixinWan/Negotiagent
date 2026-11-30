"""Soft topic routing and exact lexical indices; neither is a semantic oracle."""
from __future__ import annotations
from collections import defaultdict, deque
import re
import numpy as np
from sklearn.decomposition import LatentDirichletAllocation
from sklearn.feature_extraction.text import CountVectorizer, TfidfTransformer


def fit_topic_index(hierarchy: dict, config, seed: int = 42, purification: dict | None = None) -> dict:
    paragraphs = [n for n in hierarchy["nodes"] if n["type"] == "paragraph"]
    sentences = (purification["sentences"] if purification else
                 [n for n in hierarchy["nodes"] if n["type"] == "sentence"])
    active=[s for s in sentences if s.get("structural_role","active")=="active"]
    active_by_parent=defaultdict(list)
    for s in active: active_by_parent[s["parent_id"]].append(s["text"])
    by_doc = defaultdict(list)
    for p in paragraphs:
        text=" ".join(active_by_parent[p["id"]])
        if text.strip():
            by_doc[p["doc_id"]].append({**p,"text":text})
    training = []
    for rows in by_doc.values():
        cap = config.max_fit_paragraphs_per_doc
        positions = np.linspace(0, len(rows)-1, min(cap, len(rows)), dtype=int)
        training.extend(rows[i] for i in positions)
    vectorizer = CountVectorizer(stop_words=config.stop_words, max_features=config.max_features,
                                 token_pattern=config.token_pattern)
    try:
        train = vectorizer.fit_transform([p["text"] for p in training])
    except ValueError as exc:
        raise ValueError("No usable topic vocabulary; source units remain available in hierarchy") from exc
    lda = LatentDirichletAllocation(n_components=config.count, max_iter=config.iterations,
                                    learning_method="batch", random_state=seed, n_jobs=1)
    lda.fit(train)
    counts = vectorizer.transform([s["text"] for s in sentences])
    weights = lda.transform(counts)
    active_positions=[i for i,s in enumerate(sentences) if s.get("structural_role","active")=="active"]
    tfidf = TfidfTransformer().fit(counts[active_positions]).transform(counts)
    vocab = vectorizer.get_feature_names_out()
    tokens = vectorizer.build_analyzer()
    inverted = defaultdict(list); annotation_inverted=defaultdict(list)
    result = []
    for i, s in enumerate(sentences):
        row = tfidf.getrow(i)
        ranked = sorted(zip(row.indices, row.data), key=lambda x: (-x[1], vocab[x[0]]))
        terms = sorted(set(tokens(s["text"])))
        is_active=s.get("structural_role","active")=="active"
        for term in terms:
            (inverted if is_active else annotation_inverted)[term].append(s["id"])
        result.append({**s, "keywords": [str(vocab[j]) for j, _ in ranked[:config.keywords_per_sentence]],
                       "topic_weights": [round(float(w), 8) if is_active else 0. for w in weights[i]],
                       "topic_informative": is_active and bool(counts.getrow(i).nnz)})
    groups = []
    for t, component in enumerate(lda.components_):
        order = np.argsort(component)[::-1][:12]
        groups.append({"id": f"topic:{t}", "type": "topic", "label": " / ".join(str(vocab[j]) for j in order[:4]),
                       "keywords": [str(vocab[j]) for j in order],
                       "memberships": [{"sentence_id": s["id"], "weight": s["topic_weights"][t]}
                                       for s in result if s.get("structural_role","active")=="active"]})
    parent_members = defaultdict(list)
    for s in result:
        if s.get("structural_role","active")!="active":continue
        parent_members[s["parent_id"]].append(s["topic_weights"])
        parent_members[s["doc_id"]].append(s["topic_weights"])
    aggregates = {key: np.mean(vals, axis=0).tolist() for key, vals in parent_members.items()}
    return {"model": "sklearn_LDA", "role": "overlapping routing, not truth or causality",
            "fit_paragraph_ids": [p["id"] for p in training],
            "all_paragraphs_retained": len(paragraphs), "training_sampling": "evenly spaced per-document cap; indexing retains all units",
            "sentences": result, "topics": groups, "parent_topic_weights": aggregates,
            "inverted_index": dict(inverted), "vocabulary_size": len(vocab),
            "annotation_inverted_index":dict(annotation_inverted),
            "active_sentence_ids":[s["id"] for s in active],
            "fit_scope":"active sentence content only; annotations excluded from LDA and IDF fit",
            "configuration": config.model_dump()}


def retrieve(hierarchy: dict, index: dict, query: str, limit: int = 40,include_annotations:bool=False,
             annotations_only:bool=False) -> list[dict]:
    lookup = {n["id"]: n for n in hierarchy["nodes"]}
    allowed={s["id"] for s in index["sentences"] if
             (s.get("structural_role","active")=="annotation" if annotations_only else
              (include_annotations or s.get("structural_role","active")=="active"))}
    if query in lookup:
        n = lookup[query]
        ids = [query] if n["type"] == "sentence" else [s["id"] for s in index["sentences"]
              if s["doc_id"] == query or s["parent_id"] == query or query == hierarchy["corpus_id"]]
        return [{"sentence_id": sid, "score": 1., "reason": "exact hierarchy ID"} for sid in ids if sid in allowed][:limit]
    terms = set(re.findall(r"[a-zA-Z][a-zA-Z'-]{2,}", query.lower()))
    scores = defaultdict(int)
    for term in terms:
        if not annotations_only:
            for sid in index["inverted_index"].get(term, []):scores[sid] += 1
        if include_annotations or annotations_only:
            for sid in index.get("annotation_inverted_index",{}).get(term,[]):scores[sid]+=1
    # Exact substring also indexes out-of-vocabulary short words and literal sentences.
    for s in index["sentences"]:
        if s["id"] not in allowed:continue
        literal = (bool(re.search(r"\b" + re.escape(query) + r"\b", s["text"], re.IGNORECASE))
                   if query.isalpha() else query.casefold() in s["text"].casefold())
        if query.strip() and literal:
            scores[s["id"]] += max(1, len(terms))
    return [{"sentence_id": sid, "score": score / max(1, len(terms)), "reason": "literal lexical index"}
            for sid, score in sorted(scores.items(), key=lambda x: (-x[1], x[0])) if sid in allowed][:limit]


def expand_relations(seeds: list[str], relations: list[dict], max_hops: int = 2, limit: int = 40,
                     allowed_types: set[str] | None = None) -> list[dict]:
    """Retrieve along admitted links; traversal alone NEVER derives a proposition."""
    adjacency = defaultdict(list)
    for r in relations:
        if r.get("status") != "reviewed" or r.get("relation_type") == "none":
            continue
        if allowed_types is not None and r["relation_type"] not in allowed_types:
            continue
        adjacency[r["source"]].append((r["target"], r))
        adjacency[r["target"]].append((r["source"], r))
    found = []; seen = set(seeds); queue = deque((s, []) for s in seeds)
    while queue and len(found) < limit:
        sid, path = queue.popleft()
        if len(path) >= max_hops:
            continue
        for target, r in adjacency[sid]:
            if target in seen:
                continue
            seen.add(target)
            new_path = path + [r["pair_id"]]
            found.append({"sentence_id": target, "path": new_path, "status": "retrieved_context_not_logical_proof"})
            queue.append((target, new_path))
            if len(found) >= limit:
                break
    return found
