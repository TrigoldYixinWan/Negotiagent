# Framework v0.1 visual review

Verdict: ACCEPT for discussion sketch. Score: 9/10.

- Mermaid CLI rendered the final PNG successfully.
- Raw Mermaid and Markdown-embedded Mermaid are identical.
- Reviewed the final PNG: all labels visible, no truncation, readable Chinese typography, restrained colors.
- Checked all arrows: training feedback enters preference memory; memory conditions the proposed Assistant path and Critic; the task snapshot feeds preparation and evaluation; the Assistant graph feeds UI and Sandbox; confirmed corrections can enter memory; sanitized development feedback updates Skill.
- Inside the Sandbox macro, Reference Builder receives only the evaluation snapshot and permitted preference memory. The Assistant graph is consumed by the evaluator, not by Reference Builder. The accompanying notes explicitly state this boundary.
- Main components are present: three mappings, preference corrections, structured graph, Selenite-inspired navigation, human configuration, runtime lookup, independent evaluation, and Skill iteration.
- Two routed crossings use visible line bridges and do not create junctions. Labels do not overlap nodes.
- Remaining refinement: expand Sandbox internals into a separate detailed diagram after the research protocol is agreed; current overview deliberately uses a macro block.

Re-render:

npx.cmd --yes --package @mermaid-js/mermaid-cli mmdc -i figures/negotiation-framework-v01.mmd -o figures/negotiation-framework-v01.png -p figures/mermaid-puppeteer.local.json -c figures/mermaid-config.json -b white --size 1800
