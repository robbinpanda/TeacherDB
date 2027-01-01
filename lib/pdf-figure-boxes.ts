import type { PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PixelBox } from "./asset-candidates.ts";

/** All values are in scale-1 viewport units, after page rotation and CropBox offsets. */
export type PdfFigurePage = { width: number; height: number; boxes: PixelBox[] };

/** Read placements on the existing page without rendering it or copying image buffers. */
export async function readPdfFigurePage(
  page: Pick<PDFPageProxy, "getViewport" | "getOperatorList">,
  { OPS, Util, AnnotationMode }: Pick<typeof import("pdfjs-dist/legacy/build/pdf.mjs"), "OPS" | "Util" | "AnnotationMode">,
): Promise<PdfFigurePage> {
  const { width, height, transform } = page.getViewport({ scale: 1 });
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
  const boxes: PixelBox[] = [];
  const seen = new Set<string>();
  const initial = { matrix: transform, clip: [0, 0, width, height] };
  const stack: (typeof initial)[] = [];
  let state = initial;

  function bounds(rect: ArrayLike<number>, matrix: number[]) {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    Util.axialAlignedBoundingBox(rect, matrix, box);
    return [Math.max(state.clip[0], box[0]), Math.max(state.clip[1], box[1]),
      Math.min(state.clip[2], box[2]), Math.min(state.clip[3], box[3])];
  }

  // Image XObjects paint a unit square. Intrinsic bitmap dimensions are unrelated
  // to the printed size, including when pdf.js packs several inline images together.
  function paint(matrix: number[]) {
    const [x, y, right, bottom] = bounds([0, 0, 1, 1], matrix);
    const w = right - x, h = bottom - y;
    const fraction = w * h / (width * height);
    if (!Number.isFinite(fraction) || Math.min(w, h) < 0.025 * Math.min(width, height)
      || fraction < 0.0015 || fraction >= 0.8) return; // specks, rules, whole-page scans
    if (fraction < 0.01 && (bottom <= height * 0.08 || y >= height * 0.92)) return;
    const key = [x, y, right, bottom].map(n => Math.round(n * 10)).join(",");
    if (seen.has(key)) return;
    seen.add(key);
    boxes.push({ x, y, width: w, height: h });
  }

  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i], args = argsArray[i];
    if (op === OPS.save) {
      stack.push(state);
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd || op === OPS.endGroup) {
      state = stack.pop() ?? initial;
    } else if (op === OPS.transform) {
      state = { ...state, matrix: Util.transform(state.matrix, args) };
    } else if (op === OPS.paintFormXObjectBegin || op === OPS.beginGroup) {
      stack.push(state);
      const group = op === OPS.beginGroup;
      const [local, bbox] = group ? [args[0].matrix, args[0].bbox] : args;
      const matrix = local ? Util.transform(state.matrix, local) : state.matrix;
      // A transparency group's matrix also occurs on the following form begin.
      const clip = group && args[0].smask ? [0, 0, 0, 0] : bbox ? bounds(bbox, matrix) : state.clip;
      state = { matrix: group ? state.matrix : matrix, clip };
    } else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject || op === OPS.paintImageMaskXObject) {
      paint(state.matrix);
    } else if (op === OPS.paintInlineImageXObjectGroup || op === OPS.paintImageMaskXObjectGroup) {
      for (const image of args[op === OPS.paintInlineImageXObjectGroup ? 1 : 0]) {
        paint(Util.transform(state.matrix, image.transform));
      }
    } else if (op === OPS.paintImageXObjectRepeat || op === OPS.paintImageMaskXObjectRepeat) {
      const [, a, b, c, d, positions] = op === OPS.paintImageXObjectRepeat
        ? [args[0], args[1], 0, 0, args[2], args[3]] : args;
      for (let j = 0; j + 1 < positions.length; j += 2) {
        paint(Util.transform(state.matrix, [a, b, c, d, positions[j], positions[j + 1]]));
      }
    }
  }
  return { width, height, boxes };
}
