# Synthetic Runtime Fixtures

[dialectical-assistance.mjs](dialectical-assistance.mjs) supplies three synthetic negotiation snapshots, deterministic generators and embedding functions, and frozen hotspot and cross-turn references. Each scenario embeds verifiable Unicode code-point citations and tests unauthorized-role filtering, post-cutoff redaction, and ungrounded generations. Three synthetic families validate three-arm balancing and study export contracts.

```powershell
node --import tsx dialectical-pipeline/run.mjs --fixture
node --import tsx --test tests/dialectical-assistance.test.mjs
```

The fixture requires no model credentials and marks outputs with `syntheticFixture: true`. Formal semantic quality and cognitive load in real negotiations are evaluated separately on held-out cases. Compatibility imports under [`tests/fixtures/dialectical-assistance.mjs`](../../tests/fixtures/dialectical-assistance.mjs) forward to this module.
