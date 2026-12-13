import type { PDFDocumentLoadingTask } from "pdfjs-dist";

export const MAX_BROWSER_PDF_CONCURRENCY = 2;
export const PDF_RESOURCE_OPTIONS = {
  cMapUrl: "/api/pdf-assets/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/api/pdf-assets/standard_fonts/",
  wasmUrl: "/api/pdf-assets/wasm/",
};
export const MAX_PAGE_PIXELS = 8_000_000;
const MAX_PAGE_DIMENSION = 4096;
export type RenderedPage = { blob: Blob; width: number; height: number };

export function isPdfCompatibilityError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /toHex|fromHex|toBase64|fromBase64|withResolvers|Promise\.try|not a function|not defined|is not a constructor|worker|dynamically imported|chunkloaderror|loading chunk|module script|画布|页面截图失败|WebAssembly|OffscreenCanvas/i.test(message);
}

export function describePdfError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/PasswordException|password/i.test(message)) return "PDF 有密码保护，请使用已解锁的 PDF。";
  if (/InvalidPDFException|Invalid PDF|Invalid XRef|empty.*file|PDF.*corrupt/i.test(message)) return "无法读取 PDF，请确认文件能正常打开，或重新导出为 PDF。";
  if (isPdfCompatibilityError(message)) return "当前浏览器未能生成分页图。请刷新后重试，或使用新版 Chrome、Edge、Firefox 或 Safari。";
  return message || "PDF 分页失败，请检查原文件。";
}

export function browserPdfConcurrency(value: number) {
  return Math.max(1, Math.min(MAX_BROWSER_PDF_CONCURRENCY, Math.floor(value) || 1));
}

export function boundedPdfScale(width: number, height: number) {
  if (!(width > 0 && height > 0 && Number.isFinite(width * height))) throw new Error("PDF 页面尺寸无效");
  return Math.min(1.65, Math.sqrt(MAX_PAGE_PIXELS / (width * height)), MAX_PAGE_DIMENSION / width, MAX_PAGE_DIMENSION / height);
}

/** Destroy the loading task even if parsing, rendering or uploading fails. */
export async function renderPdfPages(
  task: PDFDocumentLoadingTask,
  onReady: (pageCount: number) => Promise<Set<number> | false | void>,
  onPage: (page: RenderedPage, pageNumber: number, pageCount: number) => Promise<void>,
  createCanvas = () => document.createElement("canvas"),
) {
  try {
    const pdf = await task.promise;
    const stored = await onReady(pdf.numPages);
    if (stored === false) return false;
    for (let number = 1; number <= pdf.numPages; number++) {
      if (stored?.has(number)) continue;
      const page = await pdf.getPage(number);
      let canvas: HTMLCanvasElement | undefined;
      try {
        const original = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: boundedPdfScale(original.width, original.height) });
        canvas = createCanvas();
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法创建 PDF 画布");
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        const width = canvas.width, height = canvas.height;
        const blob = await new Promise<Blob>((resolve, reject) => canvas!.toBlob(
          value => value ? resolve(value) : reject(new Error("页面截图失败")), "image/jpeg", 0.9,
        ));
        // Release decoded pixels before waiting for a slow network upload.
        canvas.width = canvas.height = 0;
        await onPage({ blob, width, height }, number, pdf.numPages);
      } finally {
        if (canvas) canvas.width = canvas.height = 0;
        page.cleanup();
      }
    }
    return true;
  } finally {
    await task.destroy();
  }
}
