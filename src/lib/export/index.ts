import fontkit from '@pdf-lib/fontkit';
import { Asset as ExpoAsset } from 'expo-asset';
import { Directory, File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument, type PDFFont } from 'pdf-lib';

import { applyColorAsync } from 'nexscan-native';

import { ocrText, recognizePage, sortLines, type OcrLanguage } from '../ocr';
import type { Page, Scan } from '../store';

export type ExportFormat = 'pdf' | 'pdf-ocr' | 'docx' | 'txt' | 'photos';
export type PageSize = 'fit' | 'a4' | 'letter';

export type ExportOptions = {
  format: ExportFormat;
  pageSize: PageSize;
  /** 0..1: trades file size for image quality (PDF / Photos). */
  quality: number;
  languages: OcrLanguage[];
  onProgress?: (done: number, total: number, label: string) => void;
};

const SIZES_PT: Record<Exclude<PageSize, 'fit'>, [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

function safeName(title: string) {
  return (title.trim() || 'Scan').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
}

function exportFile(title: string, ext: string) {
  const dir = new Directory(Paths.cache, 'exports');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const f = new File(dir, `${safeName(title)}.${ext}`);
  if (f.exists) f.delete();
  return f;
}

function readyPages(scan: Scan) {
  const pages = scan.pages.filter((p) => p.status === 'ready' && p.pageUri);
  if (pages.length === 0) throw new Error('No finished pages to export yet.');
  return pages;
}

/** Re-encode a page for export at the chosen quality (long side + JPEG quality). */
async function pageImage(page: Page, quality: number) {
  const maxSide = Math.round(1400 + quality * 2108); // 1400 … 3508 px
  const jpegQ = 0.55 + quality * 0.37; // 0.55 … 0.92
  const img = await applyColorAsync(page.pageUri!, { mode: 0, maxSide, quality: jpegQ });
  const bytes = await new File(img.uri).bytes();
  try {
    new File(img.uri).delete();
  } catch {}
  return { bytes, width: img.width, height: img.height };
}

let interFont: Promise<Uint8Array> | null = null;
function loadTextFont() {
  // Inter covers Latin and Greek, so the invisible text layer encodes both.
  interFont ??= (async () => {
    const asset = ExpoAsset.fromModule(require('@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf'));
    await asset.downloadAsync();
    return new File(asset.localUri ?? asset.uri).bytes();
  })();
  return interFont;
}

async function buildPdf(scan: Scan, opts: ExportOptions, withText: boolean) {
  const pages = readyPages(scan);
  const doc = await PDFDocument.create();
  doc.setTitle(scan.title);
  doc.setCreator('Nexscan');
  doc.setProducer('Nexscan');
  let font: PDFFont | null = null;
  if (withText) {
    doc.registerFontkit(fontkit);
    font = await doc.embedFont(await loadTextFont(), { subset: true });
  }
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    opts.onProgress?.(i, pages.length, withText ? `Reading page ${i + 1}` : `Adding page ${i + 1}`);
    const img = await pageImage(page, opts.quality);
    const jpg = await doc.embedJpg(img.bytes);
    const landscape = img.width > img.height;
    let pw: number;
    let ph: number;
    if (opts.pageSize === 'fit') {
      const long = 842;
      [pw, ph] = landscape ? [long, (long * img.height) / img.width] : [(long * img.width) / img.height, long];
    } else {
      const [a, b] = SIZES_PT[opts.pageSize];
      [pw, ph] = landscape ? [b, a] : [a, b];
    }
    const s = Math.min(pw / img.width, ph / img.height);
    const dw = img.width * s;
    const dh = img.height * s;
    const dx = (pw - dw) / 2;
    const dy = (ph - dh) / 2;
    const pdfPage = doc.addPage([pw, ph]);
    pdfPage.drawImage(jpg, { x: dx, y: dy, width: dw, height: dh });

    if (withText && font) {
      const ocr = await recognizePage(scan.id, page, opts.languages);
      for (const line of sortLines(ocr.lines)) {
        const text = line.text.replace(/[\u0000-\u001f]/g, ' ').trim();
        if (!text) continue;
        const bw = line.width * dw;
        const bh = line.height * dh;
        const unit = font.widthOfTextAtSize(text, 1);
        if (unit <= 0 || bw <= 0) continue;
        // Size the invisible text so selection boxes match the printed words.
        const size = Math.max(2, Math.min(bh * 1.15, bw / unit));
        const x = dx + line.x * dw;
        const y = dy + dh - (line.y + line.height) * dh + bh * 0.18;
        try {
          pdfPage.drawText(text, { x, y, size, font, opacity: 0 });
        } catch {
          // A glyph the font can't encode: skip the line rather than the page.
        }
      }
    }
  }
  opts.onProgress?.(pages.length, pages.length, 'Saving');
  const f = exportFile(scan.title, 'pdf');
  await f.write(await doc.save());
  return f;
}

function xmlEscape(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function collectText(scan: Scan, opts: ExportOptions) {
  const pages = readyPages(scan);
  const out: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    opts.onProgress?.(i, pages.length, `Reading page ${i + 1}`);
    out.push(ocrText(await recognizePage(scan.id, pages[i], opts.languages)));
  }
  return out;
}

async function buildDocx(scan: Scan, opts: ExportOptions) {
  const texts = await collectText(scan, opts);
  const para = (t: string, style?: string) =>
    `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${xmlEscape(t)}</w:t></w:r></w:p>`;
  const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const body = texts
    .map((t, i) => {
      const paras = t.split(/\n{2,}/).map((p) => para(p.replace(/\n/g, ' ')));
      return (i > 0 ? pageBreak : '') + paras.join('');
    })
    .join('');
  const [w, h] = opts.pageSize === 'letter' ? [12240, 15840] : [11906, 16838];
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${para(scan.title, 'Title')}${body}<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style></w:styles>`;
  const files = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
    ),
    'word/_rels/document.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    ),
    'word/document.xml': strToU8(document),
    'word/styles.xml': strToU8(styles),
  };
  opts.onProgress?.(texts.length, texts.length, 'Saving');
  const f = exportFile(scan.title, 'docx');
  await f.write(zipSync(files));
  return f;
}

async function buildTxt(scan: Scan, opts: ExportOptions) {
  const texts = await collectText(scan, opts);
  const f = exportFile(scan.title, 'txt');
  await f.write(texts.length > 1 ? texts.map((t, i) => `— Page ${i + 1} —\n\n${t}`).join('\n\n') : texts[0] ?? '');
  return f;
}

async function saveToPhotos(scan: Scan, opts: ExportOptions) {
  const perm = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
  if (!perm.granted) throw new Error('Allow Nexscan to add photos in Settings to save pages.');
  const pages = readyPages(scan);
  for (let i = 0; i < pages.length; i++) {
    opts.onProgress?.(i, pages.length, `Saving page ${i + 1}`);
    const img = await applyColorAsync(pages[i].pageUri!, {
      mode: 0,
      maxSide: Math.round(1400 + opts.quality * 2108),
      quality: 0.6 + opts.quality * 0.35,
      outputUri: new File(Paths.cache, `${safeName(scan.title)} ${i + 1}.jpg`).uri,
    });
    await MediaLibrary.Asset.create(img.uri);
    try {
      new File(img.uri).delete();
    } catch {}
  }
  return pages.length;
}

const MIME: Record<string, { mimeType: string; UTI: string }> = {
  pdf: { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' },
  docx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    UTI: 'org.openxmlformats.wordprocessingml.document',
  },
  txt: { mimeType: 'text/plain', UTI: 'public.plain-text' },
};

/** Build the export and hand it to the share sheet (or Photos). */
export async function runExport(scan: Scan, opts: ExportOptions): Promise<string> {
  if (opts.format === 'photos') {
    const n = await saveToPhotos(scan, opts);
    return n === 1 ? 'Saved 1 page to Photos' : `Saved ${n} pages to Photos`;
  }
  const file =
    opts.format === 'pdf'
      ? await buildPdf(scan, opts, false)
      : opts.format === 'pdf-ocr'
        ? await buildPdf(scan, opts, true)
        : opts.format === 'docx'
          ? await buildDocx(scan, opts)
          : await buildTxt(scan, opts);
  const ext = file.name.split('.').pop() ?? 'pdf';
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { ...MIME[ext], dialogTitle: scan.title });
  }
  return 'Ready to share';
}

/** All recognised text, for "Copy text". */
export async function scanText(scan: Scan, languages: OcrLanguage[]) {
  const texts = await collectText(scan, { format: 'txt', pageSize: 'fit', quality: 1, languages });
  return texts.join('\n\n');
}
