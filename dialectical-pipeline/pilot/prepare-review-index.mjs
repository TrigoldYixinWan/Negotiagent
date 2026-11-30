import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';

const sourceDir = fileURLToPath(
  new URL('../training_materials/', import.meta.url),
);
const splitFile = 'pilot-family-splits.json';
const requestTimeout = 20_000;
const linkFields = {
  record: 'url',
  alternateRecord: 'alternateRecordUrl',
  officialCatalogue: 'catalogUrl',
};
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

function officialLink(input) {
  if (typeof input !== 'string' || !input)
    throw new Error('Missing record URL.');
  const url = new URL(input);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error('Record URLs must use public HTTP(S) locators.');
  return url.href;
}

async function readTrainingTargets() {
  const split = await readJson(join(sourceDir, splitFile));
  if (split.schemaVersion !== 'negotiation-pilot-family-splits-1')
    throw new Error('Invalid pilot family split.');
  const families = new Set(
    Object.entries(split.planAFamilySplits)
      .filter(([, role]) => role === 'train')
      .map(([familyId]) => familyId),
  );
  if (families.size !== 3)
    throw new Error(
      'The reviewer index needs the three Plan A training families.',
    );
  const targets = [];
  const ids = new Set();
  for (const dir of await readdir(sourceDir, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const folder = join(sourceDir, dir.name);
    const negotiation = await readJson(join(folder, 'case.json')).catch(
      (error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      },
    );
    if (!negotiation || !families.has(negotiation.familyId)) continue;
    const { caseId, familyId, snapshotId, cutoff } = negotiation;
    if (
      !/^[a-z0-9-]+$/.test(caseId) ||
      ids.has(caseId) ||
      ![familyId, snapshotId, cutoff].every(
        (value) => typeof value === 'string' && value.trim(),
      )
    )
      throw new Error('Invalid or duplicate training case metadata.');
    ids.add(caseId);
    const record = await readJson(join(folder, 'target-metadata.json'));
    const {
      title,
      publisher,
      date,
      endDate,
      recordKind,
      contentStatus,
      metadataProof,
    } = record;
    if (
      ![title, publisher, date, recordKind, contentStatus].every(
        (value) => typeof value === 'string' && value.trim(),
      )
    )
      throw new Error(`${caseId}: missing official reviewer record metadata.`);
    targets.push({
      caseId,
      familyId,
      snapshotId,
      cutoff,
      metadataSource: `dialectical-pipeline/training_materials/${dir.name}/target-metadata.json`,
      record: {
        title,
        publisher,
        date,
        endDate,
        recordKind,
        contentStatus,
        metadataProof,
      },
      links: Object.entries(linkFields)
        .filter(([role, field]) => role === 'record' || record[field])
        .map(([role, field]) => ({ role, url: officialLink(record[field]) })),
    });
  }
  if (
    targets.length !== families.size ||
    new Set(targets.map(({ familyId }) => familyId)).size !== families.size
  )
    throw new Error(
      'The canonical source folders must contain one case for each training family.',
    );
  return targets.sort((a, b) => a.caseId.localeCompare(b.caseId));
}

function endpointHeaders(response, url) {
  return {
    status: response.ok ? 'reachable' : 'http-error',
    httpStatus: response.status,
    finalUrl: response.url || url,
    contentType: response.headers.get('content-type'),
    contentLength: response.headers.get('content-length'),
  };
}

function networkFailure(error) {
  return {
    status: 'request-error',
    errorCode: error.cause?.code ?? error.name ?? 'Error',
  };
}

async function probe(link, request) {
  try {
    const response = await request(link.url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(requestTimeout),
    });
    return endpointHeaders(response, link.url);
  } catch (error) {
    return networkFailure(error);
  }
}

function pdfType(contentType) {
  return (
    contentType?.split(';', 1)[0].trim().toLowerCase() === 'application/pdf'
  );
}

async function downloadPdf(link, target, output, request) {
  let response;
  try {
    response = await request(link.url, {
      method: 'GET',
      signal: AbortSignal.timeout(requestTimeout),
    });
  } catch (error) {
    return networkFailure(error);
  }
  const headers = endpointHeaders(response, link.url);
  if (!response.ok || !pdfType(headers.contentType) || !response.body) {
    if (response.body) await response.body.cancel().catch(() => {});
    return { ...headers, status: response.ok ? 'not-a-pdf' : 'http-error' };
  }
  const recordsDir = join(output, 'records');
  await mkdir(recordsDir, { recursive: true });
  const path = join(recordsDir, `${target.caseId}.pdf`);
  const partial = `${path}.part`;
  const hash = createHash('sha256');
  let bytes = 0;
  const count = new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      hash.update(chunk);
      done(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(response.body),
      count,
      createWriteStream(partial, { flags: 'wx' }),
    );
    await rename(partial, path);
  } catch (error) {
    await unlink(partial).catch((cleanupError) => {
      if (cleanupError.code !== 'ENOENT') throw cleanupError;
    });
    return { ...headers, ...networkFailure(error), status: 'transfer-error' };
  }
  return {
    ...headers,
    status: 'saved',
    file: `records/${basename(path)}`,
    bytes,
    sha256: hash.digest('hex'),
  };
}

async function inspectTarget(
  target,
  { probeHeaders, downloadPdfs, output, request },
) {
  const links = await Promise.all(
    target.links.map(async (link) => ({
      ...link,
      head: probeHeaders
        ? await probe(link, request)
        : { status: 'not-probed' },
    })),
  );
  if (!downloadPdfs)
    return { ...target, links, file: { status: 'not-requested' } };
  const sources = links.filter(
    (link) =>
      link.role !== 'officialCatalogue' &&
      link.head.status === 'reachable' &&
      pdfType(link.head.contentType),
  );
  let file = { status: 'no-reachable-public-pdf' };
  for (const source of sources) {
    file = {
      role: source.role,
      ...(await downloadPdf(source, target, output, request)),
    };
    if (file.status === 'saved') break;
  }
  return { ...target, links, file };
}

const escapeMarkdown = (value) =>
  (value ?? '').replace(/[\\`*_[\]<>]/g, '\\$&');
const inlineCode = (value) => '`' + value + '`';

function renderIndex(index) {
  const lines = [
    '# Plan A Pilot: Independent Post-Meeting Review Records',
    '',
    'This directory is reserved for independent human adjudication of official records. Post-meeting transcripts, file paths, and URLs must stay separate from graph building, candidate generation, and Critic inputs. Downloaded PDFs are raw bytes; index preparation issues HEAD checks or copies unparsed PDF bytes only.',
    '',
    'Freeze candidate briefs from pre-cutoff snapshots first. Reviewers inspect official records here, establish factual hotspots, evaluate groundedness/actionability/matches per item, and export adjudicated references while keeping raw records isolated.',
  ];
  const roles = {
    record: 'Official Record',
    alternateRecord: 'Alternate Official Record',
    officialCatalogue: 'Official Catalog',
  };
  for (const row of index.cases) {
    const { record, links, file } = row;
    const date = record.endDate
      ? `${record.date} to ${record.endDate}`
      : record.date;
    lines.push(
      '',
      `## ${escapeMarkdown(record.title)}`,
      '',
      `- Snapshot ${inlineCode(row.snapshotId)}`,
      `- Pre-meeting cutoff ${inlineCode(row.cutoff)}`,
      `- ${date} · ${escapeMarkdown(record.publisher)} · ${escapeMarkdown(record.recordKind)}`,
      `- Recorded content status ${inlineCode(record.contentStatus)}`,
    );
    for (const { role, url, head } of links) {
      const outcome = head.httpStatus
        ? `HTTP ${head.httpStatus}${head.contentType ? ` · ${head.contentType}` : ''}`
        : (head.errorCode ?? 'HEAD not requested');
      lines.push(`- [${roles[role]}](<${url}>) · ${outcome}`);
    }
    if (file.status === 'saved')
      lines.push(
        `- [Reviewer PDF](${file.file}) · ${file.bytes} bytes · SHA-256 ${inlineCode(file.sha256)}`,
      );
    else lines.push(`- Local copy status ${inlineCode(file.status)}`);
    if (record.metadataProof)
      lines.push('', escapeMarkdown(record.metadataProof));
  }
  return `${lines.join('\n')}\n`;
}

export async function prepareReviewIndex({
  out,
  probeHeaders = false,
  downloadPdfs = false,
  request = fetch,
}) {
  const output = typeof out === 'string' && out.trim() && resolve(out);
  if (!output || basename(output) !== 'review-only')
    throw new Error('Use a new output directory named review-only.');
  const targets = await readTrainingTargets();
  await mkdir(output);
  const cases = await Promise.all(
    targets.map((target) =>
      inspectTarget(target, {
        probeHeaders: probeHeaders || downloadPdfs,
        downloadPdfs,
        output,
        request,
      }),
    ),
  );
  const index = {
    schemaVersion: 'negotiation-pilot-review-index-1',
    audience: 'independent-human-reviewers-only',
    split: 'plan-a-train',
    cases,
  };
  await Promise.all([
    writeFile(
      join(output, 'review-index.json'),
      `${JSON.stringify(index, null, 2)}\n`,
      { flag: 'wx' },
    ),
    writeFile(join(output, 'review-index.md'), renderIndex(index), {
      flag: 'wx',
    }),
  ]);
  return index;
}

export async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      'probe-headers': { type: 'boolean' },
      'download-pdfs': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'node dialectical-pipeline/pilot/prepare-review-index.mjs --out NEW_PARENT/review-only [--probe-headers] [--download-pdfs]',
    );
    return;
  }
  const index = await prepareReviewIndex({
    out: values.out,
    probeHeaders: values['probe-headers'],
    downloadPdfs: values['download-pdfs'],
  });
  console.log(JSON.stringify(index, null, 2));
}

await runCli(import.meta.url, main);
