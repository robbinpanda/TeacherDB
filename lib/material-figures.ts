import type { PageAssetCandidate } from "./asset-review.ts";
import { materialLayers } from "./material-supplement.ts";
import { splitSharedMaterial } from "./shared-material.ts";
import type { ExtractionIssue, Question, QuestionAsset } from "./types";

const shared = "【共用图】";
const local = "【补充图】";
const rangeLabel = /^【材料图·卷内至([1-9]\d{0,2})】/;
const reserved = /^(?:【(?:共用图|补充图|材料图·卷内至\d+)】\s*)+/;
export function isMaterialFigure(asset: QuestionAsset) {
  const label = asset.label.normalize("NFKC").trim().replace(reserved, "");
  return asset.role === "question" && !/选项|答案|解析|解答图|^[A-H](?:[.、)项图]|$)|^(?:choice|option|answer|solution)\b/i.test(label);
}

function matches(asset: QuestionAsset, c: PageAssetCandidate) {
  const b = asset.bbox;
  const near = (v: number, expected: number) => Math.abs(v - expected) < 0.00001;
  return c.page === asset.page && near(b.x, c.x / c.pageWidth * 100) && near(b.y, c.y / c.pageHeight * 100)
    && near(b.width, c.width / c.pageWidth * 100) && near(b.height, c.height / c.pageHeight * 100);
}

/** Only an explicit declaration plus an actually selected question-side crop can
 * establish ownership. Revalidate on resume. Each question owns a new crop key,
 * so replacing one question cannot remove its neighbour's copy. */
export function includeMaterialFigures(question: Question, raw: unknown, candidates: PageAssetCandidate[],
  prior?: Question, rawAssets?: unknown): ExtractionIssue[] {
  for (const a of question.assets) a.label = a.label.trim().replace(reserved, "");
  const scoped = Array.isArray(rawAssets) ? rawAssets.filter(item => item?.throughNumber != null) : [];
  const material = splitSharedMaterial(question.stem);
  if (!material || !raw || typeof raw !== "object" || Array.isArray(raw)) {
    return scoped.length ? [{ code: "shared_figure_conflict", field: "context.figures", message: "图片声明了适用区间，但题目没有可核对的共同材料。" }] : [];
  }
  const ref = raw as Record<string, unknown>;
  const { base, supplement } = materialLayers(material.text);
  const priorGroup = prior && splitSharedMaterial(prior.stem);
  const previous = priorGroup && prior && Number(prior.number) + 1 === Number(question.number)
    && material.firstNumber === priorGroup.firstNumber && materialLayers(priorGroup.text).base === base
    && !prior.extractionIssues?.some(issue => issue.field?.startsWith("sharedMaterial")) ? prior : null;
  let conflict = previous?.extractionIssues?.some(issue => issue.field === "context.figures") ?? false;
  const carried: QuestionAsset[] = [];
  for (const asset of previous?.assets ?? []) {
    const range = rangeLabel.exec(asset.label);
    const marker = range && Number(range[1]) >= Number(question.number) ? range[0] :
      asset.label.startsWith(shared) ? shared :
      asset.label.startsWith(local) && supplement && priorGroup?.text === material.text ? local : "";
    if (!marker) continue;
    const source = candidates.find(c => matches(asset, c));
    if (!source || !isMaterialFigure(asset)) { conflict = true; continue; }
    const selected = question.assets.find(a => matches(a, source));
    if (selected && !isMaterialFigure(selected)) { conflict = true; continue; }
    if (selected) selected.label = asset.label;
    else if (carried.length + question.assets.length < 30) carried.push({
      id: crypto.randomUUID(), role: "question", label: asset.label,
      page: asset.page, kind: asset.kind, bbox: { ...asset.bbox },
    });
    else conflict = true;
  }
  question.assets.unshift(...carried);
  const mark = (value: unknown, first: string | undefined, marker: string) => {
    if (value == null) return;
    if (!Array.isArray(value) || value.length > 30 || new Set(value).size !== value.length) { conflict = true; return; }
    for (const id of value) {
      const candidate = typeof id === "string" && candidates.find(c => c.id === id);
      const asset = candidate && question.assets.find(a => matches(a, candidate));
      if (asset && asset.label.startsWith(marker)) continue;
      // The same crop can be scoped directly and as part of a supplement.
      // Merge these only on the declaring row when both endpoints agree.
      if (asset && marker === local && first === question.number && supplement &&
          rangeLabel.exec(asset.label)?.[1] === supplement.last && declared.has(id)) continue;
      if (first !== question.number || !asset || !isMaterialFigure(asset) || reserved.test(asset.label)) {
        conflict = true;
        continue;
      }
      asset.label = (marker + asset.label).slice(0, 80);
    }
  };
  // Older replies declare ranges on the material. New replies put them on
  // the selected crop so the model can decide the scope one image at a time.
  const ranges = ref.figureRanges ?? [];
  const declared = new Set<string>();
  if (!Array.isArray(ranges) || ranges.length + scoped.length > 30) conflict = true;
  else {
    for (const range of [...ranges, ...scoped]) {
      const until = range?.throughNumber;
      if (typeof until !== "string" || !/^[1-9]\d{0,2}$/.test(until) || Number(until) < Number(question.number)
        || declared.has(range.id)) {
        conflict = true;
        continue;
      }
      declared.add(range.id);
      mark([range.id], question.number, "【材料图·卷内至" + until + "】");
    }
  }
  mark(ref.figureIds, material.firstNumber, shared);
  mark((ref.supplement as Record<string, unknown> | null)?.figureIds, supplement?.first, local);
  // A partial or ambiguous declaration must not silently propagate to the next member.
  if (conflict) for (const asset of question.assets) asset.label = asset.label.replace(reserved, "");
  return conflict ? [{ code: "shared_figure_conflict", field: "context.figures", message: "材料图编号、用途或归属与原图不一致，请核对配图。", raw: JSON.stringify({ sharedMaterial: raw, scoped }) }] : [];
}
