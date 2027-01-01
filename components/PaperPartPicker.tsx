"use client";

import { useState } from "react";
import type { Question } from "../lib/types";
import { partSpans, selectedParts } from "../lib/question-parts";
import { typeLabels } from "../lib/question-labels";

export function PaperPartPicker({ question, number, selection, onChange }: {
  question: Question; number: number; selection?: string[]; onChange: (keys: string[]) => void;
}) {
  const [notice, setNotice] = useState("");
  const parts = question.parts ?? [];
  const spans = partSpans(question.stem);
  const current = selection ?? parts.map(p => p.key);
  const warning = selectedParts(question, selection).warning;
  function update(keys: string[]) {
    if (!keys.length) { setNotice("请至少保留一个小问，或直接移除整题。"); return; }
    const trial = selectedParts(question, keys);
    setNotice(trial.warning ?? "");
    onChange(trial.warning || keys.length === parts.length ? [] : keys);
  }
  return <details className="paper-parts">
    <summary>选用小问 · {selection && !warning ? current.length + " / " + parts.length : "完整 " + parts.length + " 问"}</summary>
    <p>保留原编号、共同条件和题图。请核对所选小问能否独立作答，并按整题设置分值。</p>
    {parts.map((part, i) => <label key={part.key}>
      <input type="checkbox" aria-label={`第 ${number} 题小问 ${part.key}`} checked={current.includes(part.key)}
        onChange={e => update(e.target.checked ? [...current, part.key] : current.filter(key => key !== part.key))} />
      <span>{spans[i]?.text || part.key}<small>{[typeLabels[part.type], ...part.tags].join(" · ")}</small></span>
      <button type="button" onClick={() => update([part.key])}>只选此问</button>
    </label>)}
    <button type="button" onClick={() => { onChange([]); setNotice(""); }}>恢复整题</button>
    {(warning || notice) && <p role="alert">{warning || notice}</p>}
  </details>;
}
