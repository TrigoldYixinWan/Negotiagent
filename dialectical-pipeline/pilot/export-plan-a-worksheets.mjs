import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';

function reviewMarkdown(row) {
  const lines = [
    '# ' + row.caseId,
    '',
    row.query,
    '',
    'Independently record actual negotiation hotspots for this session before adjudicating the candidate points below. Check speaker attribution, scope conditions, and evidence via citations.',
    '',
  ];
  for (const [index, point] of row.points.entries()) {
    lines.push('## ' + (index + 1) + ' - ' + point.id, '', point.text, '');
    for (const { documentId, start, end, quote } of point.anchors ?? []) {
      const label = '- ' + documentId + ' [' + start + ', ' + end + ')';
      lines.push(label, ...quote.split(/\r?\n/).map((line) => '  > ' + line));
    }
    lines.push(
      '',
      '- Grounded in pre-meeting evidence (grounded): ____',
      '- Actionable (actionable): ____',
      '- Matched hotspot IDs: ____',
      '',
    );
  }
  return lines.join('\n') + '\n';
}

export async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      'output-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const usage =
    'node dialectical-pipeline/pilot/export-plan-a-worksheets.mjs --input REVIEW_PACKET --output-dir NEW_DIRECTORY';
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.input || !values['output-dir']) throw new Error(usage);
  const packet = JSON.parse(await readFile(values.input, 'utf8'));
  if (!Array.isArray(packet.cases) || !packet.referenceDraft?.bySnapshot) {
    throw new Error('Not a frozen candidate review packet.');
  }
  const ready = packet.cases.filter(({ status }) => status === 'ready');
  if (!ready.length) throw new Error('No reviewable case.');
  if (
    ready.some(({ snapshotId }) => !/^[a-z0-9][a-z0-9-]*$/.test(snapshotId))
  ) {
    throw new Error('Invalid reviewer worksheet filename.');
  }
  const directory = values['output-dir'];
  await mkdir(directory);
  const save = (name, text) =>
    writeFile(join(directory, name), text, { flag: 'wx' });
  await save(
    'reference-to-fill.json',
    JSON.stringify(packet.referenceDraft, null, 2) + '\n',
  );
  for (const row of ready) {
    await save(row.snapshotId + '.md', reviewMarkdown(row));
  }
  const list = packet.cases.map(({ snapshotId, status, points }) =>
    status === 'ready'
      ? '- [' +
        snapshotId +
        '](' +
        snapshotId +
        '.md) (' +
        points.length +
        ' points)'
      : '- ' + snapshotId + ' (' + status + ')',
  );
  await save(
    'README.md',
    [
      '# Plan A Candidate Points for Annotation',
      '',
      'First log actual hotspots independently from session minutes, then open each worksheet and transcribe verdicts to [reference-to-fill.json](reference-to-fill.json).',
      '',
      ...list,
      '',
      'Point IDs and summaries match frozen candidates. Annotators fill hotspots, groundedness, actionability, and matches; overhead scales are calibrated uniformly across train cases by the pilot lead.',
      '',
    ].join('\n'),
  );
}

await runCli(import.meta.url, main);
