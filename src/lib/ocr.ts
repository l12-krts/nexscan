import { File } from 'expo-file-system';

import {
  applyColorAsync,
  recognizeTextAsync,
  supportedOcrLanguagesAsync,
  type OcrLine,
  type OcrResult,
} from 'nexscan-native';

import { updatePage, type Page } from './store';

export const OCR_LANGUAGES = [
  { code: 'en', label: 'English', tess: 'eng' },
  { code: 'el', label: 'Ελληνικά', tess: 'ell' },
  { code: 'fr', label: 'Français', tess: 'fra' },
  { code: 'de', label: 'Deutsch', tess: 'deu' },
  { code: 'es', label: 'Español', tess: 'spa' },
  { code: 'it', label: 'Italiano', tess: 'ita' },
  { code: 'pt', label: 'Português', tess: 'por' },
] as const;

export type OcrLanguage = (typeof OCR_LANGUAGES)[number]['code'];

let nativeLangs: Promise<string[]> | null = null;
function nativeLanguages() {
  nativeLangs ??= supportedOcrLanguagesAsync().catch(() => ['en']);
  return nativeLangs;
}

// ---------------------------------------------------------------------------
// Tesseract fallback, hosted in a hidden WebView (see components/TesseractHost).

type Host = { enable: () => void; post: (msg: object) => void; ready: boolean };
let host: Host | null = null;
const queue: object[] = [];
const pending = new Map<string, { resolve: (r: OcrResult) => void; reject: (e: Error) => void }>();

export function registerTesseractHost(h: Host) {
  host = h;
  return () => {
    if (host === h) host = null;
  };
}

export function tesseractReady() {
  while (queue.length && host?.ready) host.post(queue.shift()!);
}

export function tesseractMessage(raw: string) {
  let msg: any;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  if (msg.error) p.reject(new Error(msg.error));
  else p.resolve(msg.result as OcrResult);
}

function recognizeWithTesseract(dataUrl: string, langs: string[]): Promise<OcrResult> {
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('Text recognition is unavailable'));
    pending.set(id, { resolve, reject });
    const msg = { id, image: dataUrl, langs };
    host.enable();
    if (host.ready) host.post(msg);
    else queue.push(msg);
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error('Text recognition timed out. The first Greek scan needs an internet connection to download the language.'));
      }
    }, 180_000);
  });
}

// ---------------------------------------------------------------------------

/** Recognise one page's text, choosing the best engine for the languages. */
export async function recognizePage(scanId: string, page: Page, languages: OcrLanguage[]): Promise<OcrResult> {
  const key = [...languages].sort().join(',');
  if (page.ocr && (page.ocr.languages ?? []).slice().sort().join(',') === key) return page.ocr;
  const uri = page.pageUri ?? page.flatUri;
  if (!uri) throw new Error('Page is still processing');
  const native = await nativeLanguages();
  const unsupported = languages.filter((l) => !native.includes(l));
  let result: OcrResult;
  if (unsupported.length === 0) {
    result = await recognizeTextAsync(uri, languages);
  } else {
    // Grayscale, downscaled copy keeps the WebView message small and helps Tesseract.
    const small = await applyColorAsync(page.flatUri ?? uri, { mode: 2, maxSide: 2200, quality: 0.9 });
    const b64 = await new File(small.uri).base64();
    const tess = languages.map((l) => OCR_LANGUAGES.find((x) => x.code === l)!.tess);
    result = await recognizeWithTesseract(`data:image/jpeg;base64,${b64}`, tess);
    try {
      new File(small.uri).delete();
    } catch {}
  }
  result = { ...result, languages };
  updatePage(scanId, page.id, { ocr: result });
  return result;
}

/** Plain text in reading order, with blank lines between paragraphs. */
export function ocrText(r: OcrResult): string {
  const lines = sortLines(r.lines);
  let out = '';
  let prev: OcrLine | null = null;
  for (const l of lines) {
    if (prev) {
      const gap = l.y - (prev.y + prev.height);
      out += gap > prev.height * 0.8 ? '\n\n' : '\n';
    }
    out += l.text;
    prev = l;
  }
  return out.trim();
}

/** Top-to-bottom, left-to-right, keeping lines on the same row together. */
export function sortLines(lines: OcrLine[]): OcrLine[] {
  return [...lines].sort((a, b) => {
    const rowTol = Math.min(a.height, b.height) * 0.5;
    if (Math.abs(a.y - b.y) < rowTol) return a.x - b.x;
    return a.y - b.y;
  });
}
