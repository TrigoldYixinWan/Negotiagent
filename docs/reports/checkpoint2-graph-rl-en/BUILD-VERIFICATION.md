# Build verification

- Date: 2026-11-18.
- Export engine: bundled Tectonic; compilation completed successfully.
- Total length: exactly 2 A4 pages, including both figures and source notes.
- Main text: 10pt Latin Modern. Both English diagrams are editable vector TikZ.
- Source portability: copied only `main.tex` and its two figure `.tex` files to a
  separate clean directory, compiled successfully, and checked the resulting
  two-page document against the project build.
- Final LaTeX log: no overfull/underfull boxes, undefined references/citations,
  missing-character diagnostics, or package warnings.
- All PDF fonts are embedded. Both pages were rendered and visually inspected
  for clipping, arrow direction, label collisions, and formula readability.
- All `.tex` files contain English text only. No external images, source graph,
  negotiation transcript, shell escape, or bibliography service is needed.
- The package includes the final PDF, source files, instructions, and terminal
  compile log. Standard TeX packages must be available to the chosen compiler.

Host note: this Windows environment emits a Fontconfig configuration notice on
the Tectonic console. It does not prevent compilation; the delivered Latin
Modern and math fonts were verified as embedded and render correctly. Local
MiKTeX lacked `microtype.sty`, so the export and clean-directory verification used
Tectonic. A complete TeX Live/Overleaf installation can use the documented
pdfLaTeX commands.

Content scope: this is a concise research design, not evidence that RL training
or improved generalization has already occurred. The factual distinctions about
Checkpoint2 are preserved in the English version.
