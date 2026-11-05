// Parses uploaded documents entirely in the browser. Heavy parsers load only when needed.
const MAX_BYTES = 30 * 1024 * 1024;

export async function parseFile(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw new Error('30MB 이하의 파일만 불러올 수 있습니다');
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return parsePdf(file);
  if (ext === 'docx') {
    const mammoth = await import('mammoth');
    const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return r.value;
  }
  if (ext === 'xlsx') return parseXlsx(file);
  if (['txt', 'md', 'csv', 'log', 'json'].includes(ext)) return decodeText(await file.arrayBuffer());
  throw new Error('지원하지 않는 파일 형식입니다');
}

/** Korean office files are frequently CP949, not UTF-8. */
export function decodeText(buf: ArrayBuffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('euc-kr').decode(buf);
  }
}

async function parsePdf(file: File) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push((content.items as any[]).map((it) => (it.str ?? '') + (it.hasEOL ? '\n' : ' ')).join(''));
  }
  const text = pages.join('\n\n').trim();
  if (!text) throw new Error('PDF에서 글자를 찾지 못했습니다. 스캔 문서는 OCR 후 올려주세요.');
  return text;
}

async function parseXlsx(file: File) {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const sheets: any = await (readXlsxFile as any)(file);
  // v9 returns [{ sheet, data }]; older shapes return rows directly.
  const list = Array.isArray(sheets) && sheets[0]?.data ? sheets : [{ sheet: '', data: sheets }];
  return list.map((s: any) => (s.sheet ? `[${s.sheet}]\n` : '') + s.data.map((r: any[]) => r.map((c) => c ?? '').join('\t')).join('\n')).join('\n\n');
}

/** Minimal RFC4180 CSV reader for master-data import. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}
