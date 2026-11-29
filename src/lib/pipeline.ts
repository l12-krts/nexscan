import { File } from 'expo-file-system';

import {
  applyColorAsync,
  detectDocumentAsync,
  flattenPageAsync,
  fullFrameBoundary,
  type Boundary,
  type CapturedPhoto,
} from 'nexscan-native';

import {
  DEFAULT_COLOR,
  addPage,
  getScan,
  scanDir,
  uid,
  updatePage,
  type ColorSettings,
  type Page,
} from './store';

/** Long side of stored pages: ~300 dpi on A4. */
export const PAGE_MAX_SIDE = 3508;
/** Long side used for live colour previews in the editor. */
export const PREVIEW_MAX_SIDE = 1400;

// Native work is memory hungry (full-res RGBA buffers), so run one job at a time.
let chain: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job);
  chain = run.catch(() => {});
  return run;
}

function pagePath(scanId: string, pageId: string, kind: 'source' | 'flat' | 'page', version = 0) {
  const name = kind === 'source' ? `${pageId}-source.jpg` : `${pageId}-${kind}-${version}.jpg`;
  return new File(scanDir(scanId), name).uri;
}

function deleteQuietly(uri?: string) {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {}
}

/**
 * Add a captured or imported photo to a scan. Returns immediately with a
 * page in `processing` state; detection, flattening and colour run in the
 * background and update the page when done.
 */
export function addPhotoToScan(
  scanId: string,
  photo: CapturedPhoto,
  hint?: Boundary
): Page {
  const pageId = uid();
  const dest = new File(pagePath(scanId, pageId, 'source'));
  try {
    new File(photo.uri).moveSync(dest);
  } catch {
    try {
      new File(photo.uri).copySync(dest);
    } catch {}
  }
  const page: Page = {
    id: pageId,
    source: { uri: dest.exists ? dest.uri : photo.uri, width: photo.width, height: photo.height, focalPx: photo.focalPx },
    boundary: hint && hint.found ? hint : fullFrameBoundary(),
    color: { ...DEFAULT_COLOR },
    status: 'processing',
    version: 0,
    createdAt: Date.now(),
  };
  addPage(scanId, page);
  void enqueue(() => detectAndRender(scanId, pageId, hint));
  return page;
}

async function detectAndRender(scanId: string, pageId: string, hint?: Boundary) {
  const page = getScan(scanId)?.pages.find((p) => p.id === pageId);
  if (!page) return;
  try {
    const det = await detectDocumentAsync(page.source.uri);
    let boundary = det.boundary;
    if (!boundary.found) boundary = hint && hint.found ? hint : fullFrameBoundary(0.02);
    const focalPx = page.source.focalPx || det.focalPx;
    updatePage(scanId, pageId, {
      boundary,
      source: { ...page.source, width: det.width, height: det.height, focalPx },
    });
    await renderPage(scanId, pageId, { flatten: true });
  } catch (e) {
    console.warn('Page processing failed', e);
    updatePage(scanId, pageId, { status: 'error' });
  }
}

/**
 * (Re)build a page's images. Flattening is only redone when the boundary
 * changed; colour changes reuse the flattened image.
 */
export async function renderPage(scanId: string, pageId: string, opts: { flatten: boolean }) {
  const page = getScan(scanId)?.pages.find((p) => p.id === pageId);
  if (!page) return;
  const version = page.version + 1;
  let flatUri = page.flatUri;
  let flatSize = page.flatSize;
  if (opts.flatten || !flatUri) {
    const flat = await flattenPageAsync(page.source.uri, page.boundary, {
      focalPx: page.source.focalPx,
      maxSide: PAGE_MAX_SIDE,
      outputUri: pagePath(scanId, pageId, 'flat', version),
    });
    if (flatUri !== flat.uri) deleteQuietly(flatUri);
    flatUri = flat.uri;
    flatSize = { width: flat.width, height: flat.height };
  }
  const out = await applyColorAsync(flatUri, {
    ...page.color,
    outputUri: pagePath(scanId, pageId, 'page', version),
    quality: 0.9,
  });
  const old = page.pageUri;
  updatePage(scanId, pageId, {
    flatUri,
    flatSize,
    pageUri: out.uri,
    status: 'ready',
    version,
    ocr: undefined, // content changed; recognise again on export
  });
  deleteQuietly(old);
}

export function queueRender(scanId: string, pageId: string, opts: { flatten: boolean }) {
  updatePage(scanId, pageId, { status: 'processing' });
  return enqueue(() => renderPage(scanId, pageId, opts)).catch((e) => {
    console.warn('Render failed', e);
    updatePage(scanId, pageId, { status: 'error' });
  });
}

/** Quick colour preview for the editor (downscaled, cache directory). */
export function previewColor(flatUri: string, color: ColorSettings) {
  return applyColorAsync(flatUri, { ...color, maxSide: PREVIEW_MAX_SIDE, quality: 0.85 });
}

/** Resume pages that were mid-processing when the app was closed. */
export function resumePending(scans: { id: string; pages: Page[] }[]) {
  for (const s of scans)
    for (const p of s.pages)
      if (p.status === 'processing') {
        if (p.flatUri) void enqueue(() => renderPage(s.id, p.id, { flatten: false }));
        else void enqueue(() => detectAndRender(s.id, p.id));
      }
}
