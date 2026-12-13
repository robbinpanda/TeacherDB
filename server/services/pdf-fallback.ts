// Run on demand in a separate process: a stalled PDF decoder must not
// block extraction, heartbeat renewals or the API. Only one page in flight.
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { boundedPdfScale, describePdfError } from "../../lib/pdf-render.ts";

type Surface = { canvas: HTMLCanvasElement & { toBuffer(type: string, quality: number): Buffer }; context: CanvasRenderingContext2D };

async function send(event: object) {
  const ack = once(process, "message");
  process.send!(event);
  await ack;
}

async function render() {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const resources = (folder: string) => path.resolve("node_modules", "pdfjs-dist", folder).replaceAll("\\", "/") + "/";
  const task = getDocument({
    data: new Uint8Array(await readFile(process.argv[2])),
    cMapUrl: resources("cmaps"), cMapPacked: true, standardFontDataUrl: resources("standard_fonts"),
    wasmUrl: resources("wasm"), useSystemFonts: true, canvasMaxAreaInBytes: 32 * 1024 * 1024,
  });
  try {
    const pdf = await task.promise;
    const pageCount = pdf.numPages;
    if (pageCount < 1 || pageCount > 250) throw new Error("PDF 页数应为 1 到 250 页。");
    await send({ type: "metadata", protocolVersion: 1, pageCount });
    const factory = pdf.canvasFactory as { create(w: number, h: number): Surface; destroy(pair: Surface): void };
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      let pair: Surface | undefined;
      try {
        const original = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: boundedPdfScale(original.width, original.height) });
        const width = Math.max(1, Math.floor(viewport.width)), height = Math.max(1, Math.floor(viewport.height));
        pair = factory.create(width, height);
        await page.render({ canvas: pair.canvas, canvasContext: pair.context, viewport }).promise;
        const jpeg = pair.canvas.toBuffer("image/jpeg", 90).toString("base64");
        await send({ type: "page", pageNumber, width, height, jpeg });
      } finally {
        if (pair) factory.destroy(pair);
        page.cleanup();
      }
    }
    process.send!({ type: "complete", pageCount });
  } finally { await task.destroy(); }
}

process.once("disconnect", () => process.exit(0));
try {
  await render();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.send!({ type: "error", error: /canvas|DOMMatrix|native binding|Cannot find|Path2D/i.test(message)
    ? "后台 PDF 组件不可用。请在项目目录执行 npm ci --include=optional 后重启，或使用 npm run local:python。"
    : describePdfError(error).slice(0, 1000) });
}
