import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export interface PdfPagePreview {
  pageNumber: number;
  previewDataUrl: string;
  width: number;
  height: number;
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToDataUrl(bytes: Uint8Array, mimeType: string): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/**
 * Renders visual thumbnails/previews for every page of a PDF (up to maxPages)
 * using a detached-safe copy of pdfBytes.
 */
export async function renderPdfPagePreviews(
  pdfBytes: Uint8Array,
  maxPages = 15
): Promise<{ pageCount: number; previews: PdfPagePreview[] }> {
  const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const renderCount = Math.min(pageCount, maxPages);
  const previews: PdfPagePreview[] = [];

  for (let pageNumber = 1; pageNumber <= renderCount; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    // Target ~900px wide preview so thumbnails & large previews both look crisp
    const targetScale = Math.min(1.6, Math.max(0.7, 920 / Math.max(baseViewport.width, 1)));
    const viewport = page.getViewport({ scale: targetScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    await page.render({
      canvas,
      viewport
    }).promise;

    previews.push({
      pageNumber,
      previewDataUrl: canvas.toDataURL('image/jpeg', 0.86),
      width: canvas.width,
      height: canvas.height
    });
  }

  await loadingTask.destroy();
  return { pageCount, previews };
}

/**
 * Extracts a single 1-based page from a PDF into a clean standalone 1-page PDF.
 */
export async function extractSinglePdfPage(
  pdfBytes: Uint8Array,
  pageNumber: number
): Promise<{ dataUrl: string; bytes: Uint8Array; sizeKb: number }> {
  const srcDoc = await PDFDocument.load(pdfBytes);
  const total = srcDoc.getPageCount();
  const safeIndex = Math.min(Math.max(0, pageNumber - 1), Math.max(0, total - 1));

  if (total === 1) {
    const dataUrl = uint8ArrayToDataUrl(pdfBytes, 'application/pdf');
    return {
      dataUrl,
      bytes: pdfBytes,
      sizeKb: Math.max(1, Math.round(pdfBytes.byteLength / 1024))
    };
  }

  const outDoc = await PDFDocument.create();
  const [copiedPage] = await outDoc.copyPages(srcDoc, [safeIndex]);
  outDoc.addPage(copiedPage);
  const outBytes = await outDoc.save();
  const dataUrl = uint8ArrayToDataUrl(outBytes, 'application/pdf');

  return {
    dataUrl,
    bytes: outBytes,
    sizeKb: Math.max(1, Math.round(outBytes.byteLength / 1024))
  };
}

/**
 * Renders a chosen 1-based PDF page into a crisp high-resolution JPG data URL.
 */
export async function convertPdfPageToJpg(
  pdfBytes: Uint8Array,
  pageNumber: number,
  targetMaxDataUrlLength = 850_000
): Promise<{
  dataUrl: string;
  mimeType: 'image/jpeg';
  sizeKb: number;
  width: number;
  height: number;
}> {
  const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
  const pdf = await loadingTask.promise;
  const safePage = Math.min(Math.max(1, pageNumber), pdf.numPages);
  const page = await pdf.getPage(safePage);

  const baseViewport = page.getViewport({ scale: 1 });
  const maxDim = 2200;
  const idealScale = Math.min(2.4, maxDim / Math.max(baseViewport.width, baseViewport.height, 1));
  const viewport = page.getViewport({ scale: Math.max(1.25, idealScale) });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  await page.render({
    canvas,
    viewport
  }).promise;

  await loadingTask.destroy();

  const qualities = [0.92, 0.85, 0.78, 0.7];
  let bestDataUrl = canvas.toDataURL('image/jpeg', qualities[0]);
  for (const q of qualities) {
    const candidate = canvas.toDataURL('image/jpeg', q);
    bestDataUrl = candidate;
    if (candidate.length <= targetMaxDataUrlLength) {
      break;
    }
  }

  return {
    dataUrl: bestDataUrl,
    mimeType: 'image/jpeg',
    sizeKb: Math.max(1, Math.round((bestDataUrl.length * 0.75) / 1024)),
    width: canvas.width,
    height: canvas.height
  };
}
