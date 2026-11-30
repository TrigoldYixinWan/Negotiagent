import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { sealDialecticalSnapshot } from '../graph/dialectical-graph.mjs';

const materialRoot = fileURLToPath(
  new URL('../training_materials/', import.meta.url),
);
const indexVersion = 'negotiation-pilot-review-index-1';
const splitVersion = 'negotiation-pilot-family-splits-1';
const audience = 'independent-human-reviewers-only';
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const fields = ['caseId', 'familyId', 'snapshotId'];
const linkRoles = {
  record: 'url',
  alternateRecord: 'alternateRecordUrl',
  officialCatalogue: 'catalogUrl',
};
const recordFields = ['title', 'publisher', 'date', 'endDate', 'recordKind'];
const nonempty = (value) =>
  typeof value === 'string' && value.trim().length > 0;

function verify(condition, message) {
  if (!condition) throw new Error(message);
}

function url(value) {
  verify(nonempty(value), 'Expected an official record URL.');
  const parsed = new URL(value);
  verify(
    ['https:', 'http:'].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password,
    'Record URLs must be public HTTP(S) locators.',
  );
  return parsed.href;
}

function trainingFamilies(splits, familyIds, allowSubset) {
  verify(
    splits?.schemaVersion === splitVersion && splits.planAFamilySplits,
    'Expected the canonical pilot family split.',
  );
  const all = Object.keys(splits.planAFamilySplits).filter(
    (family) => splits.planAFamilySplits[family] === 'train',
  );
  verify(
    all.length === 3,
    'The pilot split must identify the three Plan A training families.',
  );
  const known = new Set(all);
  if (familyIds === undefined) {
    verify(!allowSubset, 'Diagnostic subsets require explicit familyIds.');
    return { known, requested: known };
  }
  verify(
    Array.isArray(familyIds) &&
      familyIds.length > 0 &&
      new Set(familyIds).size === familyIds.length &&
      familyIds.every((family) => known.has(family)),
    'Requested families must be distinct Plan A training families.',
  );
  verify(
    allowSubset || familyIds.length === known.size,
    'Full review requires all three Plan A training families.',
  );
  return { known, requested: new Set(familyIds) };
}

function sameAssignments(left, right) {
  return (
    left &&
    right &&
    Object.keys(left).length === Object.keys(right).length &&
    Object.entries(right).every(([family, split]) => left[family] === split)
  );
}

async function canonicalTargets(families) {
  const targets = new Map();
  const dirs = await readdir(materialRoot, { withFileTypes: true });
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const folder = join(materialRoot, dir.name);
    const item = await readJson(join(folder, 'case.json')).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!item || !families.has(item.familyId)) continue;
    verify(
      !targets.has(item.familyId),
      'A training family has multiple canonical case records.',
    );
    targets.set(item.familyId, {
      ...Object.fromEntries(fields.map((field) => [field, item[field]])),
      cutoff: item.cutoff,
      metadataSource: `dialectical-pipeline/training_materials/${dir.name}/target-metadata.json`,
      record: await readJson(join(folder, 'target-metadata.json')),
    });
  }
  verify(
    targets.size === families.size,
    'A training family lacks canonical target metadata.',
  );
  return targets;
}

function matchManifest(manifest, targets) {
  verify(
    Array.isArray(manifest?.cases) && manifest.cases.length > 0,
    'Expected a before-only case manifest.',
  );
  const snapshots = new Map();
  const ids = new Set();
  for (const { snapshot } of manifest.cases) {
    verify(
      snapshot &&
        fields.every((field) => nonempty(snapshot[field])) &&
        !ids.has(snapshot.snapshotId),
      'The manifest contains an invalid or duplicate snapshot.',
    );
    ids.add(snapshot.snapshotId);
    if (!targets.has(snapshot.familyId)) continue;
    const expected = targets.get(snapshot.familyId);
    verify(
      fields.every((field) => snapshot[field] === expected[field]) &&
        !snapshots.has(snapshot.familyId),
      `${snapshot.familyId}: before snapshot does not match its canonical training target.`,
    );
    snapshots.set(
      snapshot.familyId,
      sealDialecticalSnapshot(snapshot).snapshot.sourceSha256,
    );
  }
  verify(
    snapshots.size === targets.size,
    'The before manifest omits a Plan A training family.',
  );
  return snapshots;
}

function matchIndex(index, targets, requested) {
  verify(
    index?.schemaVersion === indexVersion &&
      index.audience === audience &&
      index.split === 'plan-a-train' &&
      Array.isArray(index.cases),
    'Expected an independent review-only index.',
  );
  const rows = new Map();
  for (const row of index.cases) {
    const target = targets.get(row?.familyId);
    verify(
      target && !rows.has(row.familyId),
      'Review index includes an unrelated or duplicate family.',
    );
    verify(
      [...fields, 'cutoff', 'metadataSource'].every(
        (field) => row[field] === target[field],
      ) &&
        recordFields.every(
          (field) => row.record?.[field] === target.record[field],
        ),
      `${target.caseId}: review metadata does not match the canonical case and target record.`,
    );
    const expectedLinks = Object.entries(linkRoles).filter(
      ([, field]) => target.record[field],
    );
    verify(
      Array.isArray(row.links) &&
        row.links.length === expectedLinks.length &&
        expectedLinks.every(
          ([role, field]) =>
            row.links.filter(
              (link) =>
                link.role === role &&
                url(link.url) === url(target.record[field]),
            ).length === 1,
        ),
      `${target.caseId}: review links do not match the canonical official record locators.`,
    );
    rows.set(row.familyId, row);
  }
  verify(
    [...requested].every((family) => rows.has(family)),
    'A requested training family is missing from the review index.',
  );
  return [...requested].map((family) => rows.get(family));
}

function isWithin(parent, child) {
  const path = relative(parent, child);
  return (
    path !== '' &&
    path !== '..' &&
    !path.startsWith(`..${sep}`) &&
    !isAbsolute(path)
  );
}

async function reviewBytes(root, file, caseId, requireIntegrity) {
  verify(
    nonempty(file?.file) && !isAbsolute(file.file),
    `${caseId}: expected a local record path.`,
  );
  const candidate = resolve(root, file.file);
  verify(
    isWithin(root, candidate),
    `${caseId}: record path leaves the review-only directory.`,
  );
  const actual = await realpath(candidate).catch((error) => {
    if (error.code === 'ENOENT')
      throw new Error(`${caseId}: the declared local record does not exist.`);
    throw error;
  });
  verify(
    isWithin(root, actual),
    `${caseId}: record link leaves the review-only directory.`,
  );
  const bytes = await readFile(actual);
  const digest = sha256(bytes);
  const declaredIntegrityVerified =
    file.bytes !== undefined && file.sha256 !== undefined;
  verify(
    (file.bytes === undefined ||
      (Number.isSafeInteger(file.bytes) && file.bytes === bytes.byteLength)) &&
      (file.sha256 === undefined ||
        (typeof file.sha256 === 'string' &&
          digest === file.sha256.toLowerCase())),
    `${caseId}: review file bytes or SHA-256 differ from the index.`,
  );
  verify(
    !requireIntegrity || declaredIntegrityVerified,
    `${caseId}: the review file must declare bytes and SHA-256.`,
  );
  return { bytes, sha256: digest, declaredIntegrityVerified };
}

async function verifiedFile(root, row) {
  const file = row.file;
  verify(
    file?.status === 'saved' && nonempty(file.file) && !isAbsolute(file.file),
    `${row.caseId}: no locally saved official source file.`,
  );
  const extension = extname(file.file).toLowerCase();
  verify(
    ['.pdf', '.txt'].includes(extension),
    `${row.caseId}: expected a PDF or a verified UTF-8 text rendering.`,
  );
  const link = row.links.find(({ role }) => role === file.role);
  verify(
    link && ['record', 'alternateRecord'].includes(link.role),
    `${row.caseId}: files must come from an official record locator, not a catalogue.`,
  );
  const officialUrl = url(link.url);
  const retrievalUrl = url(file.finalUrl);
  const directLocator =
    officialUrl === retrievalUrl ||
    (link.head?.status === 'reachable' &&
      link.head.finalUrl &&
      url(link.head.finalUrl) === retrievalUrl);
  const linkedText =
    extension === '.txt' &&
    nonempty(file.sourceUrl) &&
    url(file.sourceUrl) === officialUrl;
  const independentRendering =
    linkedText && file.acquisition === 'official-source-text-rendering';
  const sourceBoundOcr =
    linkedText &&
    file.acquisition === 'local-ocr-from-official-pdf' &&
    directLocator;
  verify(
    extension === '.pdf'
      ? directLocator
      : independentRendering || sourceBoundOcr,
    `${row.caseId}: the local file has no verified connection to this official record.`,
  );
  const expectedType = extension === '.pdf' ? 'application/pdf' : 'text/plain';
  verify(
    file.contentType?.split(';', 1)[0].toLowerCase().trim() === expectedType,
    `${row.caseId}: record content type does not match its declared format.`,
  );
  const local = await reviewBytes(root, file, row.caseId, extension === '.txt');
  let sourcePdf;
  if (sourceBoundOcr) {
    verify(
      nonempty(file.sourcePdf?.file) &&
        extname(file.sourcePdf.file).toLowerCase() === '.pdf',
      `${row.caseId}: local OCR needs its verified original PDF.`,
    );
    sourcePdf = await reviewBytes(root, file.sourcePdf, row.caseId, true);
  }
  verify(
    file.recordPageRange === undefined ||
      extension === '.pdf' ||
      sourceBoundOcr,
    `${row.caseId}: a record-page range requires physical PDF pages.`,
  );
  return {
    extension,
    ...local,
    sourcePdf,
    recordPageRange: file.recordPageRange,
    provenance: {
      officialUrl,
      retrievalUrl,
      localFile: file.file,
      acquisition: extension === '.txt' ? file.acquisition : 'official-pdf',
      declaredIntegrityVerified: local.declaredIntegrityVerified,
      ...(sourcePdf
        ? {
            sourcePdfSha256: sourcePdf.sha256,
            sourcePdfFile: file.sourcePdf.file,
            ...(nonempty(file.ocrEngine) ? { ocrEngine: file.ocrEngine } : {}),
          }
        : {}),
      title: row.record.title,
      publisher: row.record.publisher,
      date: row.record.date,
      ...(row.record.endDate ? { endDate: row.record.endDate } : {}),
      recordKind: row.record.recordKind,
    },
  };
}

const windowsScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$storage = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$stream = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$decoderType = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$ocrType = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$languageType = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$resultType = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods().Where({
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
})[0]
function Await-Result($operation, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  $task.Wait()
  return $task.Result
}
$engine = $ocrType::TryCreateFromLanguage($languageType::new('en-US'))
if (!$engine) { throw 'Windows OCR requires the English (United States) text recognition runtime.' }
$pages = @(
  Get-ChildItem -LiteralPath $env:DIALECTICAL_REVIEW_OCR_DIR -File -Filter '*.png' | Sort-Object Name | ForEach-Object {
    $file = Await-Result ($storage::GetFileFromPathAsync($_.FullName)) $storage
    $fileStream = Await-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) $stream
    $bitmap = $null
    try {
      $decoder = Await-Result ($decoderType::CreateAsync($fileStream)) $decoderType
      $bitmap = Await-Result ($decoder.GetSoftwareBitmapAsync()) $bitmapType
      $result = Await-Result ($engine.RecognizeAsync($bitmap)) $resultType
      [pscustomobject]@{
        pageNumber = [int]$_.BaseName
        text = ((@($result.Lines) | ForEach-Object { $_.Text }) -join [char]10)
      }
    } finally {
      if ($bitmap) { $bitmap.Dispose() }
      $fileStream.Dispose()
    }
  }
)
[Console]::Out.WriteLine((ConvertTo-Json -InputObject $pages -Compress -Depth 4))
`;

const run = promisify(execFile);

async function windowsOcr(pdf, numbers, root) {
  verify(
    process.platform === 'win32',
    'A scanned PDF needs a configured local OCR engine on this platform.',
  );
  const { createCanvas } = await import('@napi-rs/canvas');
  const dir = await mkdtemp(join(root, '.review-ocr-'));
  const images = [];
  try {
    for (const number of numbers) {
      const page = await pdf.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: Math.min(2.8, 3500 / Math.max(base.width, base.height)),
      });
      const canvas = createCanvas(
        Math.ceil(viewport.width),
        Math.ceil(viewport.height),
      );
      await page.render({
        canvas,
        canvasContext: canvas.getContext('2d'),
        viewport,
      }).promise;
      const file = join(dir, `${String(number).padStart(6, '0')}.png`);
      images.push(file);
      await writeFile(file, canvas.toBuffer('image/png'), { flag: 'wx' });
    }
    const { stdout } = await run(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(windowsScript, 'utf16le').toString('base64'),
      ],
      {
        env: { ...process.env, DIALECTICAL_REVIEW_OCR_DIR: dir },
        timeout: 240_000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      },
    ).catch(() => {
      throw new Error('Windows OCR could not read the scanned PDF pages.');
    });
    return JSON.parse(stdout.trim());
  } finally {
    await Promise.all(
      images.map((file) =>
        unlink(file).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        }),
      ),
    );
    await rmdir(dir);
  }
}

const cleanText = (text) => text.replace(/\r\n?/g, '\n').trim();

function pageRange(range, count) {
  if (range === undefined) return [1, count];
  verify(
    Array.isArray(range) &&
      range.length === 2 &&
      range.every(Number.isSafeInteger) &&
      range[0] >= 1 &&
      range[0] <= range[1] &&
      range[1] <= count,
    'A review record page range must be inclusive and within its original PDF.',
  );
  return range;
}

async function countPdfPages(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    verbosity: 0,
  });
  try {
    return (await task.promise).numPages;
  } finally {
    await task.destroy();
  }
}

async function pdfPages(bytes, root, ocr, range) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    verbosity: 0,
  });
  const pages = new Map();
  const needsOcr = [];
  let originalPageCount, recordPageRange;
  try {
    const pdf = await task.promise;
    originalPageCount = pdf.numPages;
    recordPageRange = pageRange(range, originalPageCount);
    for (
      let pageNumber = recordPageRange[0];
      pageNumber <= recordPageRange[1];
      pageNumber++
    ) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = cleanText(
        content.items
          .map((item) =>
            typeof item.str === 'string'
              ? item.str + (item.hasEOL ? '\n' : ' ')
              : '',
          )
          .join(''),
      );
      pages.set(pageNumber, {
        pageNumber,
        text,
        extractionMethod: 'pdf-text-layer',
      });
      if (!text) needsOcr.push(pageNumber);
    }
    if (needsOcr.length) {
      const recognized = await ocr(pdf, needsOcr, root);
      verify(
        Array.isArray(recognized) &&
          recognized.length === needsOcr.length &&
          new Set(recognized.map(({ pageNumber }) => pageNumber)).size ===
            needsOcr.length &&
          recognized.every(
            ({ pageNumber, text }) =>
              needsOcr.includes(pageNumber) && typeof text === 'string',
          ),
        'Local OCR did not preserve the original PDF page boundary.',
      );
      for (const { pageNumber, text } of recognized) {
        pages.set(pageNumber, {
          pageNumber,
          text: cleanText(text),
          extractionMethod: 'local-ocr',
          confidence: null,
        });
      }
    }
  } finally {
    await task.destroy();
  }
  const output = [...pages.values()];
  verify(
    output.some(({ text }) => nonempty(text)),
    'The official PDF contains no usable extracted text.',
  );
  return {
    pages: output,
    originalPageCount,
    recordPageRange,
    pageBoundaryMode: 'physical-pdf-pages',
  };
}

async function textPages(file) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const text = decoder.decode(file.bytes);
  verify(
    !text.includes('\0') && nonempty(text),
    'The supplied document rendering contains no usable UTF-8 text.',
  );
  const parts = text.split('\f');
  if (file.sourcePdf) {
    const originalPageCount = await countPdfPages(file.sourcePdf.bytes);
    verify(
      parts.length === originalPageCount,
      'The supplied OCR pages do not match the verified original PDF page count.',
    );
    const recordPageRange = pageRange(file.recordPageRange, originalPageCount);
    const pages = parts
      .slice(recordPageRange[0] - 1, recordPageRange[1])
      .map((text, i) => ({
        pageNumber: recordPageRange[0] + i,
        text: cleanText(text),
        extractionMethod: 'local-ocr',
        confidence: null,
      }));
    verify(
      pages.some(({ text }) => nonempty(text)),
      'The selected OCR page range contains no usable text.',
    );
    return {
      pages,
      originalPageCount,
      recordPageRange,
      pageBoundaryMode: 'physical-pdf-pages',
    };
  }
  return {
    pages: parts.map((text, index) => ({
      pageNumber: index + 1,
      text: cleanText(text),
      extractionMethod: 'verified-text-rendering',
    })),
    pageBoundaryMode:
      parts.length === 1 ? 'single-text-document' : 'supplied-form-feed',
  };
}

/** Reviewer-side ingestion. Raw text is accessible in memory and omitted by JSON serialization. */
export async function loadReviewTranscripts({
  manifest,
  splits,
  indexPath,
  familyIds,
  allowSubset = false,
  ocr = windowsOcr,
}) {
  verify(
    nonempty(indexPath) && typeof ocr === 'function',
    'Specify a review-only index and local OCR function.',
  );
  const { known, requested } = trainingFamilies(splits, familyIds, allowSubset);
  const [targets, originalSplits, originalManifest] = await Promise.all([
    canonicalTargets(known),
    readJson(join(materialRoot, 'pilot-family-splits.json')),
    readJson(join(materialRoot, 'prepared', 'manifest.json')),
  ]);
  verify(
    sameAssignments(splits.planAFamilySplits, originalSplits.planAFamilySplits),
    'The supplied split assignments differ from the canonical pilot family split.',
  );
  const snapshots = matchManifest(manifest, targets);
  const originalSnapshots = matchManifest(originalManifest, targets);
  verify(
    [...snapshots].every(
      ([family, digest]) => originalSnapshots.get(family) === digest,
    ),
    'The supplied before snapshots differ from the canonical authorization digests.',
  );
  const index = await realpath(indexPath);
  const root = dirname(index);
  verify(
    basename(root).toLowerCase() === 'review-only',
    'Keep the transcript index inside a review-only directory.',
  );
  const rows = matchIndex(await readJson(index), targets, requested);
  const files = await Promise.all(rows.map((row) => verifiedFile(root, row)));
  const results = [];
  for (const [i, file] of files.entries()) {
    const row = rows[i];
    const extract =
      file.extension === '.pdf'
        ? await pdfPages(file.bytes, root, ocr, file.recordPageRange)
        : await textPages(file);
    const pages = Object.freeze(extract.pages.map(Object.freeze));
    const text = pages.map((page) => page.text).join('\f');
    const item = {
      caseId: row.caseId,
      familyId: row.familyId,
      snapshotId: row.snapshotId,
      cutoff: row.cutoff,
      sourceSha256: snapshots.get(row.familyId),
      sha256: file.sha256,
      transcriptTextSha256: sha256(text),
      scope:
        requested.size === known.size ? 'full-training' : 'diagnostic-subset',
      pageBoundaryMode: extract.pageBoundaryMode,
      pageCount: pages.length,
      originalPageCount: extract.originalPageCount ?? null,
      pageSummary: Object.freeze(
        pages.map(({ pageNumber, text, extractionMethod }) =>
          Object.freeze({
            pageNumber,
            codePoints: Array.from(text).length,
            sha256: sha256(text),
            extractionMethod,
          }),
        ),
      ),
      provenance: Object.freeze({
        ...file.provenance,
        ...(extract.recordPageRange
          ? { recordPageRange: Object.freeze([...extract.recordPageRange]) }
          : {}),
      }),
    };
    Object.defineProperties(item, {
      pages: { value: pages },
      text: { value: text },
    });
    results.push(Object.freeze(item));
  }
  return Object.freeze(results);
}
