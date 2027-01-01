import type { PageAssetCandidate } from "./asset-review.ts";
import type { PixelBox } from "./asset-candidates.ts";
import type { Question, QuestionAsset } from "./types";

const axes = ["x", "y", "width", "height"] as const;
const specialUse = /手工|手动|选项|答案|解析|解答图|共用|补充|材料图|放大|特写|详图|裁剪|小问|第[一二三四五六七八九十\d]+问|^[A-H](?:[.、)项图]|$)|\b(?:choice|option|answer|solution|detail|inset|manual)\b/i;

function samePixels(asset: QuestionAsset, box: PageAssetCandidate) {
  return asset.page === box.page && axes.every(key => {
    const size = key === "x" || key === "width" ? box.pageWidth : box.pageHeight;
    return Number.isInteger(box[key]) && Math.abs(asset.bbox[key] * size / 100 - box[key]) < 0.00001;
  });
}

function covers(outer: PageAssetCandidate, inner: PageAssetCandidate, evidence: PixelBox) {
  return outer.page === inner.page && outer.pageWidth === inner.pageWidth && outer.pageHeight === inner.pageHeight
    && axes.every(key => evidence[key] === inner[key])
    && outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width
    && outer.y + outer.height >= inner.y + inner.height && inner.width < outer.width && inner.height < outer.height;
}

/** Only on initial extraction, after validating the raw selection, before material propagation.
 * The two captions remain visible in the complete crop. Keep the raw event and both candidate IDs intact. */
export function collapseGeographyPanels(question: Question, raw: Record<string, unknown>,
  candidates: PageAssetCandidate[], subject?: string) {
  if (subject !== "地理" || question.updatedAt || question.regions?.length || question.status === "approved"
    || (typeof raw.number !== "string" && !Number.isInteger(raw.number)) || String(raw.number).trim() !== question.number
    || !["answer", "fill"].includes(question.type) || !["answer", "fill"].includes(String(raw.type))
    || question.options?.length || !Array.isArray(raw.options) || raw.options.length
    || question.parts?.some(p => p.type === "single" || p.type === "multiple")
    || (Array.isArray(raw.parts) && raw.parts.some(p => !["answer", "fill"].includes(p?.type) || p?.options?.length))
    || raw.sharedMaterial != null || raw.figureIds != null || raw.figureRanges != null || raw.supplement != null
    || /【(?:共用|补充)材料/.test(question.stem)) return;

  // Absent answers on a question-only paper are not evidence of a missing image.
  if (raw.needsHumanReview !== false || raw.unlocatedImages !== false || !Array.isArray(raw.missingImages)
    || raw.missingImages.length || question.missingImages?.length || question.extractionIssues?.length
    || !Array.isArray(raw.uncertainties) || raw.uncertainties.some(u => u?.kind !== "absent" || !["answer", "analysis"].includes(u?.field))
    || !Array.isArray(raw.assets) || raw.assets.length !== 2 || question.assets.length !== 2
    || raw.uniqueImageCount !== 2 || raw.selectedImageCount !== 2 || !Array.isArray(raw.sourcePages)) return;

  const chosen: PageAssetCandidate[] = [];
  for (const [i, ref] of raw.assets.entries()) {
    const asset = question.assets[i];
    if (ref?.role !== "question" || ref.kind !== "figure" || ref.throughNumber != null || ref.bbox != null
      || typeof ref.id !== "string" || !/^p[1-9]\d*-[1-9]\d*$/.test(ref.id)
      || asset.role !== ref.role || asset.kind !== ref.kind || asset.label !== ref.label || !asset.label.trim()
      || specialUse.test(asset.label.normalize("NFKC").trim()) || asset.sourceKey || asset.cropKey || asset.url
      || asset.page !== question.page || !raw.sourcePages.includes(asset.page)) return;
    const matches = candidates.filter(c => c.id === ref.id);
    if (matches.length !== 1 || !ref.id.startsWith("p" + asset.page + "-") || !samePixels(asset, matches[0])) return;
    chosen.push(matches[0]);
  }
  const index = chosen[0].pairedPanel ? 0 : 1;
  const outer = chosen[index], inner = chosen[1 - index];
  if (!outer.pairedPanel || inner.pairedPanel || !covers(outer, inner, outer.pairedPanel)) return;

  const main = question.assets[index], panel = question.assets[1 - index];
  const names = inner.x + inner.width / 2 < outer.x + outer.width / 2 ? [panel.label, main.label] : [main.label, panel.label];
  const label = [...new Set(names)].join("、");
  if (label.length <= 80) question.assets = [{ ...main, label }];
}
