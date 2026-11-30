export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderSourceBadge({ target, badgeId, label }) {
  return `<a class="citation" href="#${escapeHtml(target)}" data-cite="${escapeHtml(badgeId)}">${escapeHtml(label)}</a>`;
}

const contextRadius = 160;

function highlightExcerpt(document, start, end, quote) {
  const mark = `<mark>${escapeHtml(quote)}</mark>`;
  if (
    !document ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= end ||
    end > document.length ||
    document.slice(start, end).join('') !== quote
  ) {
    return mark;
  }

  const first = Math.max(0, start - contextRadius);
  const last = Math.min(document.length, end + contextRadius);
  const before = escapeHtml(document.slice(first, start).join(''));
  const after = escapeHtml(document.slice(end, last).join(''));
  return `${first ? '…' : ''}${before}${mark}${after}${last < document.length ? '…' : ''}`;
}

// All arms use the same citation controls, source drawer and behavior events.
export function renderSourcePage({
  body,
  references,
  showSources = false,
  sources = [],
}) {
  const documents = new Map(
    sources.map(({ id, text }) => [id, Array.from(text)]),
  );
  const evidence = references.map(
    ({ target, label, documentId, start, end, quote }) => {
      const excerpt = highlightExcerpt(
        documents.get(documentId),
        start,
        end,
        quote,
      );
      return `<section class="original" id="${escapeHtml(target)}" tabindex="-1" data-document-id="${escapeHtml(documentId)}" data-start="${escapeHtml(start)}" data-end="${escapeHtml(end)}"><h3>${escapeHtml(label)}</h3><pre>${excerpt}</pre></section>`;
    },
  );
  const drawer =
    evidence.length || showSources
      ? `<details class="sources" id="original-sources"><summary>Cited Sources</summary>${evidence.length ? evidence.join('\n') : '<p>No verifiable citations are available for this preparation content.</p>'}</details>`
      : '';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Preparation Brief</title><style>${interactiveStyles}</style></head>
<body><main><h1>Preparation Brief</h1>
${body}
${drawer}
</main><script>${interactiveEvents}</script></body></html>`;
}

const interactiveStyles = `
  :root{color-scheme:light;--ink:#21342e;--muted:#4b6056;--canvas:#f4f7f3;--line:#cfdbd0;--green:#1c6348;--warn:#88470f;--info:#234c75}
  *{box-sizing:border-box}body{margin:0;background:var(--canvas);color:var(--ink);font:1rem/1.65 system-ui,sans-serif}
  main{max-width:880px;margin:0 auto;padding:2rem clamp(1rem,4vw,3rem) 3rem}
  h1{font-size:clamp(1.65rem,4vw,2.35rem);margin:0 0 1.4rem;letter-spacing:-.025em}
  .card{background:white;border:1px solid var(--line);border-radius:12px;padding:1.25rem 1.5rem;margin-bottom:1rem}
  header{display:flex;align-items:baseline;justify-content:space-between;gap:.55rem;flex-wrap:wrap}
  h2{font-size:1.2rem;margin:0}h3{font-size:1rem;margin:.85rem 0 .3rem;color:var(--muted)}p{margin:.35rem 0 .55rem;overflow-wrap:anywhere}
  .agreement,.state,.citation{font-size:.8rem;border-radius:.35rem;padding:.13rem .4rem;line-height:1.5;display:inline-block}
  .agreement,.verified_fact{color:var(--green);background:#e7f4ea}.open_dependency{color:var(--warn);background:#fff0d8}
  .conditional_branch{color:var(--info);background:#e9f1fa}.citation{white-space:nowrap;color:#1a5357;background:#e5f0ee;text-underline-offset:2px}
  .verify{border-left:3px solid #d58035;padding:.2rem .65rem;margin:.4rem 0}.verify summary{color:var(--warn)}
  summary{cursor:pointer;font-weight:650}.sources{padding:1rem 1.5rem;border:1px solid var(--line);border-radius:12px;background:#fff}
  .original{margin:1rem 0;scroll-margin-top:1rem}.original:target,.original:focus{outline:2px solid var(--green);outline-offset:4px}
  .original h3{margin:.3rem 0}.original pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font:inherit}
  mark{background:#fff0ab;color:var(--ink);padding:.12em .1em}
`;

const interactiveEvents = `
  const sourceDrawer = document.getElementById('original-sources');
  const seenCards = new Set();
  function studyEvent(event, data = {}) {
    const elapsedMs = Math.round(performance.now());
    window.dispatchEvent(new CustomEvent('negotiation-study-event', {
      detail: { event, elapsedMs, time_spent_ms: elapsedMs, ...data },
    }));
  }
  function cardInteraction(target) {
    const card = target.closest('[data-card-id]');
    const cardId = card?.dataset.cardId;
    if (cardId && !seenCards.has(cardId)) {
      seenCards.add(cardId);
      studyEvent('open_card', { cardId });
    }
    return cardId;
  }
  document.addEventListener('focusin', ({ target }) => cardInteraction(target));
  document.addEventListener('click', (event) => {
    const cardId = cardInteraction(event.target);
    const citation = event.target.closest('[data-cite]');
    if (!citation || !sourceDrawer) return;
    const source = document.getElementById(citation.hash.slice(1));
    if (!source) return;
    sourceDrawer.open = true;
    studyEvent('click_provenance_pill', {
      cardId, pillId: citation.dataset.cite, documentId: source.dataset.documentId,
      start: Number(source.dataset.start), end: Number(source.dataset.end),
    });
    requestAnimationFrame(() => source.focus({ preventScroll: true }));
  });
  document.addEventListener('toggle', (event) => {
    if (event.target instanceof HTMLDetailsElement && event.target.open)
      studyEvent('expand_drawer', { drawerId: event.target.id, cardId: cardInteraction(event.target) });
  }, true);
  window.addEventListener('focus', () => studyEvent('focus_blur', { focused: true }));
  window.addEventListener('blur', () => studyEvent('focus_blur', { focused: false }));
`;
