import { PDF_RESOURCE_OPTIONS } from "./pdf-render";

// The worker computes the file fingerprint in its own JS realm. Both bundles
// need the compatibility build, even when the main thread has Uint8Array.toHex.
export async function openBrowserPdf(data: ArrayBuffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  return pdfjs.getDocument({
    ...PDF_RESOURCE_OPTIONS, data, canvasMaxAreaInBytes: 32 * 1024 * 1024,
  });
}
