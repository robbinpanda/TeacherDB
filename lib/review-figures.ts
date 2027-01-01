import { clientId } from "./client-compat.ts";
import { isMaterialFigure } from "./material-figures.ts";
import { materialGroupKey } from "./material-groups.ts";
import type { QuestionAsset, QuestionWithSource } from "./types";

export type RelatedFigure = { key: string; asset: QuestionAsset; numbers: string[]; selectedId?: string };

function original(question: QuestionWithSource) {
  return question.source.origin === "original" && !question.source.sourceRemoved;
}

function cropKey(asset: QuestionAsset) {
  const { x, y, width, height } = asset.bbox;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
    x + width > 100 || y + height > 100) return null;
  return [asset.page, x, y, width, height].join("/");
}

/** Compare page geometry within this source only. A crop used as an answer
 * or an option anywhere in the document cannot be offered as a common figure. */
export function relatedFigures(active: QuestionWithSource, questions: QuestionWithSource[], pages: Set<number>) {
  const group = materialGroupKey(active);
  if (!group || !original(active)) return [];
  const blocked = new Set<string>(), related = new Map<string, RelatedFigure>();
  const selected = new Map<string, string>();
  for (const q of questions) {
    if (!original(q) || q.source.documentId !== active.source.documentId || !q.assets.length) continue;
    const same = materialGroupKey(q) === group;
    for (const asset of q.assets) {
      if (!pages.has(asset.page)) continue;
      const key = cropKey(asset);
      if (!key) continue;
      if (!isMaterialFigure(asset)) { blocked.add(key); continue; }
      if (!same) continue;
      if (q.id === active.id) {
        if (selected.has(key)) blocked.add(key);
        selected.set(key, asset.id);
      } else {
        const item: RelatedFigure = related.get(key) ?? { key, asset, numbers: [] };
        if (!item.numbers.includes(q.number)) item.numbers.push(q.number);
        related.set(key, item);
      }
    }
  }
  return [...related.values()].filter(item => !blocked.has(item.key))
    .map(item => ({ ...item, selectedId: selected.get(item.key) }))
    .sort((a, b) => a.asset.page - b.asset.page || a.asset.bbox.y - b.asset.bbox.y || a.asset.bbox.x - b.asset.bbox.x);
}

/** Ownership is per question. The save path recrops from the original page. */
export function toggleFigure(assets: QuestionAsset[], row: RelatedFigure) {
  if (row.selectedId) return assets.filter(asset => asset.id !== row.selectedId);
  if (assets.length >= 32 || assets.some(asset => cropKey(asset) === row.key)) return assets;
  const { page, kind, label, bbox } = row.asset;
  return [...assets, { id: clientId(), role: "question" as const, page, kind, label, bbox: { ...bbox } }];
}
