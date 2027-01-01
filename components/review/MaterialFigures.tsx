import { useState, type ReactNode } from "react";
import { relatedFigures, toggleFigure } from "../../lib/review-figures";
import type { BoundingBox, QuestionAsset, QuestionWithSource, ReviewPage } from "../../lib/types";

export function MaterialFigures({ active, questions, pages, onChange, preview }: {
  active: QuestionWithSource; questions: QuestionWithSource[]; pages: ReviewPage[];
  onChange: (assets: QuestionAsset[]) => void; preview: (box: BoundingBox, url: string) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const urls = new Map(pages.map(page => [page.pageNumber, page.imageUrl]));
  const choices = relatedFigures(active, questions, new Set(urls.keys()));
  if (!choices.length) return null;
  const count = choices.filter(item => item.selectedId).length;
  return <details className="material-figures" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>核对同组配图 · 本题已用 {count} / {choices.length} 张</summary>
    {open && <>
      <p>勾选本题需要的图。保存时只更新本题，其他题目保持原样。</p>
      {active.assets.length >= 32 && <p>本题已有 32 张图片，请先移除多余的图。</p>}
      <div className="material-figure-choices">{choices.map(row => {
        const { asset, numbers, selectedId, key } = row;
        return <label key={key}>
          {preview(asset.bbox, urls.get(asset.page)!)}
          <span><input type="checkbox" checked={!!selectedId} disabled={!selectedId && active.assets.length >= 32}
            onChange={() => onChange(toggleFigure(active.assets, row))} />
            第 {asset.page} 页 · {asset.label || "题图"}</span>
          <small>卷内第 {numbers.join("、")} 题使用</small>
        </label>;
      })}</div>
    </>}
  </details>;
}
