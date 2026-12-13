import { boundedPdfScale, describePdfError } from "./pdf-render";
import { openBrowserPdf } from "./client-pdf";

export async function answerImagesFromFile(file: File): Promise<string[]> {
  if (file.size > 60 * 1024 * 1024) throw new Error(`${file.name} 超过 60 MB`);
  if (file.type.startsWith("image/")) {
    return [await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("图片读取失败"));
      reader.readAsDataURL(file);
    })];
  }
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) throw new Error("答案仅支持 PDF 或图片");
  const task = await file.arrayBuffer().then(openBrowserPdf).catch(error => { throw new Error(describePdfError(error)); });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 80) throw new Error("答案 PDF 最多 80 页");
    const images: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(1.45, boundedPdfScale(original.width, original.height)) });
      const canvas = document.createElement("canvas");
      try {
        canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法创建答案页画布");
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        images.push(canvas.toDataURL("image/jpeg", 0.88));
      } finally { canvas.width = 0; canvas.height = 0; page.cleanup(); }
    }
    return images;
  } catch (error) {
    throw new Error(describePdfError(error));
  } finally { await task.destroy(); }
}
