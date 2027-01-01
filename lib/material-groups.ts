import type { QuestionAsset, QuestionWithSource } from "./types";
import type { PaperSettings } from "./paper-templates";
import { materialLayers, visibleMaterial } from "./material-supplement.ts";
import { splitSharedMaterial } from "./shared-material.ts";

// Only the importer can assign this *local* namespace, after checking the
// package's document-to-question map. Never reuse a package id as a local id.
const groupedImportPrefix = "grouped-import-";

export function importedDocumentId(grouped: boolean) {
  return (grouped ? groupedImportPrefix : "") + crypto.randomUUID();
}

export function hasMaterialSource(source: QuestionWithSource["source"]) {
  return Boolean(source?.documentId && (source.origin !== "imported" || source.documentId.startsWith(groupedImportPrefix)));
}

export function materialGroupKey(question: QuestionWithSource) {
  const material = splitSharedMaterial(question.stem ?? "");
  if (!material || !hasMaterialSource(question.source)) return null;
  return JSON.stringify([question.source.documentId, material.firstNumber, materialLayers(material.text).base]);
}

/** Group only the selected rows. The basket may contain a subset, in any order. */
export function materialGroups(questions: QuestionWithSource[]) {
  const groups = new Map<string, QuestionWithSource[]>();
  const seen = new Set<string>();
  for (const q of questions) {
    if (seen.has(q.id)) continue;
    seen.add(q.id);
    const key = materialGroupKey(q) ?? "single:" + q.id;
    const group = groups.get(key) ?? [];
    group.push(q);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => group.sort((a, b) => Number(a.number) - Number(b.number)));
}

export function materialDisplay(question: QuestionWithSource, previous?: QuestionWithSource) {
  const material = splitSharedMaterial(question.stem);
  const key = material && materialGroupKey(question);
  const repeat = key && previous && materialGroupKey(previous) === key;
  return { passage: material ? visibleMaterial(material.text, repeat ? splitSharedMaterial(previous!.stem)?.text : undefined) : "", child: material?.child ?? question.stem };
}

const autoCaption = /^第 \d+ 题的图片$/;

/** Older drafts persist the generated caption even if the teacher changed only the scale. */
export function paperFigureCaption(caption: string | undefined, number: string, answer = false) {
  if (answer) return caption && !/^第 \d+ 题答案图$/.test(caption) ? caption : "第 " + number + " 题答案图";
  return caption && !autoCaption.test(caption) ? caption : "第 " + number + " 题的图片";
}

/** Keep the first usable crop at the question that needs it. Each section and
 * each contiguous passage has its own set. The bank retains all references. */
export function sectionQuestionAssets(questions: QuestionWithSource[], layouts: PaperSettings["assetLayouts"],
  available: (asset: QuestionAsset) => boolean) {
  const shown = new Set<string>();
  let previous: string | null = null;
  return questions.map(question => {
    const group = materialGroupKey(question);
    if (group !== previous) shown.clear();
    previous = group;
    return question.assets.filter(asset => {
      if (asset.role !== "question") return false;
      // Imports currently store a synthetic page and a full-page placeholder.
      if (!group || question.source.origin === "imported" || question.source.origin === "generated") return true;
      const { bbox, page, sourceKey } = asset;
      if (!bbox || !Number.isSafeInteger(page) || page < 1 ||
        (!sourceKey && question.source.origin !== "original")) return true;
      const { x, y, width, height } = bbox;
      if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
        x + width > 100 || y + height > 100) return true;
      const layout = layouts[asset.id];
      if (layout && ((layout.caption && !autoCaption.test(layout.caption)) || layout.x || layout.y ||
        layout.scale !== 100 || layout.placement !== "after-stem")) return true;
      const crop = JSON.stringify([sourceKey ?? null, page, x, y, width, height]);
      if (shown.has(crop)) return false;
      if (available(asset)) shown.add(crop);
      return true;
    });
  });
}

/** Make independent, measurable reading blocks without splitting an inline formula. */
export function passageChunks(text: string) {
  if (!text) return [];
  const chunks: string[] = [];
  let start = 0;
  const visible = text.replace(/(?<!\\)\$\$[\s\S]*?\$\$|(?<!\\)\$[^$\n]+\$/g, value => "x".repeat(value.length));
  for (let i = 0; i < text.length; i++) {
    const n = i - start + 1;
    if (n >= 95 && /[。！？；\n]/.test(visible[i]) || n >= 175 && /[\s.，,]/.test(visible[i]) || n >= 240 && /[\u3400-\u9fff]/.test(visible[i])) {
      chunks.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) chunks.push(text.slice(start));
  return chunks;
}
