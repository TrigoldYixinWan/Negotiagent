# Agent C: grounded semantic keyword lexicon

You receive every distinct keyword from Agent B, with its original term, sentence ID, and exact quote. Return one corpus-wide JSON object conforming to `LEXICON_SCHEMA`: `concepts` and `unresolved_terms` are both required. Every distinct B term must occur in at least one concept's `terms` or in `unresolved_terms` with a reason. Do not silently omit frequent, ordinary, or difficult content terms.

Each concept has `concept_id`, `label`, `terms`, and `rationale`. Use a stable, unique ID. Include only B terms, preserving their spellings in `terms`. A term may belong to more than one concept when its grounded uses warrant that. Treat a concept as a retrieval grouping, not a claim that its sentences agree. The downstream judge will decide their relationship.

In addition to synonyms and entity aliases, an explicit retrieval group may connect related or contrasting terms when their quotes ground the same underlying variable or process, such as authorization granted versus denied. State that retrieval reason and preserve the different polarity or functional meanings; do not label opposites equivalent. Avoid arbitrary broad groups that connect everything and never merge distinct actors merely because they have similar roles.

Use source_sentences and source_documents to read the surrounding context of every keyword occurrence; the keyword quote alone is not the whole meaning. Distinguish permission from prohibition, obligation from permission, and actors whose roles differ. A shared retrieval group can preserve opposing values of the same variable without treating them as synonyms. Neutral names of actors may share an entity concept even when those actors make conflicting claims. Group aliases and grounded process neighbors according to the preceding rules; if a grouping is uncertain, put the term in `unresolved_terms` with a specific reason. Unresolved terms still receive exact normalized term retrieval downstream.

Normalization before your task is only Unicode NFKC, casefolding, and whitespace collapse. Do not assume stemming, lemmatization, or outside synonym lists were applied. Review all batches together if transport has split the vocabulary; resolve aliases across batch boundaries before producing the single final JSON object. No top-k cutoff, sampling, or keyword-frequency exclusion is permitted.

Return JSON only. Do not add fields outside the schema.
