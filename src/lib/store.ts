import { Directory, File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import type { Boundary, ColorMode, OcrResult } from 'nexscan-native';

export type ColorSettings = {
  mode: ColorMode;
  brightness: number;
  contrast: number;
  temperature: number;
};

export type PageStatus = 'processing' | 'ready' | 'error';

export type Page = {
  id: string;
  /** Original photo (upright size). */
  source: { uri: string; width: number; height: number; focalPx: number };
  boundary: Boundary;
  /** Perspective/curl-corrected page before colour. */
  flatUri?: string;
  flatSize?: { width: number; height: number };
  /** Final page with colour applied. */
  pageUri?: string;
  color: ColorSettings;
  status: PageStatus;
  /** Bumps whenever pageUri changes so image caches refresh. */
  version: number;
  ocr?: OcrResult;
  createdAt: number;
};

export type Scan = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  pages: Page[];
};

type State = { loaded: boolean; scans: Scan[] };

export const DEFAULT_COLOR: ColorSettings = { mode: 1, brightness: 0, contrast: 0, temperature: 0 };

let state: State = { loaded: false, scans: [] };
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ---------------------------------------------------------------------------
// Persistence: documents/scans/index.json + one folder of images per scan.

const root = () => new Directory(Paths.document, 'scans');
const indexFile = () => new File(root(), 'index.json');

export function scanDir(scanId: string): Directory {
  const d = new Directory(root(), scanId);
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persistSoon() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const r = root();
      if (!r.exists) r.create({ intermediates: true, idempotent: true });
      const f = indexFile();
      // Pages still processing are saved as such and resumed on next launch.
      f.write(JSON.stringify({ version: 1, scans: state.scans }));
    } catch (e) {
      console.warn('Saving scans failed', e);
    }
  }, 250);
}

export async function loadScans() {
  if (state.loaded) return;
  if (Platform.OS === 'web') {
    // Browser preview for design review: no file system, so show sample data.
    state = { loaded: true, scans: webDemoScans() };
    emit();
    return;
  }
  try {
    const f = indexFile();
    if (f.exists) {
      const data = JSON.parse(await f.text());
      const scans: Scan[] = Array.isArray(data?.scans) ? data.scans : [];
      // Rebase stored file URIs onto this install's documents directory (it can
      // move between app updates on iOS).
      const base = root().uri;
      const rebase = (u?: string) => {
        if (!u) return u;
        const i = u.indexOf('/scans/');
        return i >= 0 ? base + u.slice(i + '/scans/'.length) : u;
      };
      for (const s of scans)
        for (const p of s.pages) {
          p.source.uri = rebase(p.source.uri)!;
          p.flatUri = rebase(p.flatUri);
          p.pageUri = rebase(p.pageUri);
        }
      state = { loaded: true, scans };
    } else {
      state = { ...state, loaded: true };
    }
  } catch (e) {
    console.warn('Loading scans failed', e);
    state = { ...state, loaded: true };
  }
  emit();
}

// ---------------------------------------------------------------------------
// Mutations (immutable updates so React re-renders precisely).

function setScans(fn: (scans: Scan[]) => Scan[]) {
  state = { ...state, scans: fn(state.scans) };
  emit();
  persistSoon();
}

export function createScan(title = 'Untitled Scan'): Scan {
  const now = Date.now();
  const scan: Scan = { id: uid(), title, createdAt: now, updatedAt: now, pages: [] };
  setScans((s) => [scan, ...s]);
  return scan;
}

export function updateScan(scanId: string, patch: Partial<Omit<Scan, 'id' | 'pages'>>) {
  setScans((s) => s.map((x) => (x.id === scanId ? { ...x, ...patch, updatedAt: Date.now() } : x)));
}

export function deleteScan(scanId: string) {
  setScans((s) => s.filter((x) => x.id !== scanId));
  try {
    const d = new Directory(root(), scanId);
    if (d.exists) d.delete();
  } catch {}
}

export function addPage(scanId: string, page: Page) {
  setScans((s) =>
    s.map((x) => (x.id === scanId ? { ...x, pages: [...x.pages, page], updatedAt: Date.now() } : x))
  );
}

export function updatePage(scanId: string, pageId: string, patch: Partial<Page>) {
  setScans((s) =>
    s.map((x) =>
      x.id === scanId
        ? {
            ...x,
            updatedAt: Date.now(),
            pages: x.pages.map((p) => (p.id === pageId ? { ...p, ...patch } : p)),
          }
        : x
    )
  );
}

export function removePage(scanId: string, pageId: string) {
  const scan = getScan(scanId);
  const page = scan?.pages.find((p) => p.id === pageId);
  setScans((s) =>
    s.map((x) => (x.id === scanId ? { ...x, pages: x.pages.filter((p) => p.id !== pageId) } : x))
  );
  if (page) {
    for (const u of [page.source.uri, page.flatUri, page.pageUri]) {
      try {
        if (u) {
          const f = new File(u);
          if (f.exists) f.delete();
        }
      } catch {}
    }
  }
}

export function movePage(scanId: string, from: number, to: number) {
  setScans((s) =>
    s.map((x) => {
      if (x.id !== scanId) return x;
      const pages = [...x.pages];
      const [p] = pages.splice(from, 1);
      pages.splice(Math.max(0, Math.min(pages.length, to)), 0, p);
      return { ...x, pages, updatedAt: Date.now() };
    })
  );
}

export function getScan(scanId: string | undefined): Scan | undefined {
  return scanId ? state.scans.find((s) => s.id === scanId) : undefined;
}

// ---------------------------------------------------------------------------
// Hooks

export function useScans(): State {
  return useSyncExternalStore(subscribe, () => state);
}

export function useScan(scanId: string | undefined): Scan | undefined {
  return useSyncExternalStore(subscribe, () => getScan(scanId));
}

function webDemoScans(): Scan[] {
  const imgs = ['/assets/demo/page1.jpg', '/assets/demo/page2.jpg', '/assets/demo/page1.jpg'];
  const mk = (i: number, uri: string): Page => ({
    id: `demo-${i}`,
    source: { uri, width: 612, height: 612, focalPx: 0 },
    boundary: {
      found: true,
      confidence: 1,
      curved: false,
      corners: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      top: [],
      right: [],
      bottom: [],
      left: [],
    },
    flatUri: uri,
    flatSize: { width: 612, height: 612 },
    pageUri: uri,
    color: { ...DEFAULT_COLOR },
    status: 'ready',
    version: 1,
    createdAt: Date.now(),
  });
  const now = Date.now();
  return [
    { id: 'demo', title: 'Untitled Scan', createdAt: now, updatedAt: now, pages: imgs.map((u, i) => mk(i, u)) },
    { id: 'demo2', title: 'Lease Agreement', createdAt: now - 864e5, updatedAt: now - 864e5, pages: [mk(9, imgs[1])] },
  ];
}
