"use client";

import { useRef, useState } from "react";
import { X } from "lucide-react";
import { splitSharedMaterial } from "../../lib/shared-material";
import { visibleMaterial } from "../../lib/material-supplement";
import { frequentWords, tagFacet, wordCounts } from "../../lib/teaching-tags";
import { isEvidenceTag, maxTags, partSpans, suggestedParts, tagAllowed, tagEvidence, validParts } from "../../lib/question-parts";
import { typeLabels } from "../../lib/question-labels";
import type { Question, QuestionType } from "../../lib/types";
import type { TagCatalogEntry } from "../../lib/tag-catalog";
import { MathText } from "../MathText";

export function TeachingTagEditor({ question, catalog, onChange, language }: {
  question: Question; catalog: TagCatalogEntry[]; onChange: (patch: Partial<Question>) => void; language: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState("");
  const [facet, setFacet] = useState("任务");
  const [query, setQuery] = useState("");
  const parts = question.parts ?? [];
  const spans = partSpans(question.stem);
  const aligned = validParts(question.stem, parts);
  const index = aligned ? parts.findIndex(p => p.key === target) : -1;
  const current = parts[index];
  const tags = current?.tags ?? question.tags;
  const material = splitSharedMaterial(question.stem);
  const context = [material && visibleMaterial(material.text), current && spans[index].context].filter(Boolean).join("\n\n").trim();
  const evidence = tagEvidence(question, spans[index]);
  const frequencies = language ? frequentWords(evidence.passage) : [];
  const words = language ? wordCounts(evidence.text).slice(0, 100) : [];
  const vocabulary = [...frequencies.map(([word]) => "文内高频·" + word), ...words.map(([word]) => "词汇·" + word)];
  const names = [...new Set([...catalog.map(t => t.name).filter(name => !isEvidenceTag(name)), ...vocabulary])];
  const facets = [...new Set(names.map(tagFacet))];
  const input = query.trim().normalize("NFC").toLowerCase();
  const list = names.filter(name => input ? name.toLowerCase().includes(input) : tagFacet(name) === facet);
  if (language && input && /^\p{L}/u.test(input)) {
    for (const prefix of ["词汇·", "词组·", "生词·"]) {
      const name = prefix + input;
      if (tagAllowed(name, new Set(), evidence, true) && !list.includes(name)) list.unshift(name);
    }
  }
  function toggle(name: string) {
    const next = tags.includes(name) ? tags.filter(t => t !== name) : [...tags, name];
    if (next.length > maxTags) return;
    if (current) onChange({ parts: parts.map((p, i) => i === index ? { ...p, tags: next } : p) });
    else onChange({ tags: next });
  }
  function select(key: string) { setTarget(key); setQuery(""); }
  return <>
    <button className="teaching-editor-trigger" type="button" onClick={() => ref.current?.showModal()}>
      {aligned ? parts.length ? parts.length + " 个小问 · 编辑标签" : "分维度打标" + (spans.length ? " · 拆小问" : "") : "小问需核对"}
    </button>
    <dialog className="teaching-editor" ref={ref} aria-label="教学标签与小问">
      <header><strong>第 {question.number} 题 · 教学标签与小问</strong><button type="button" aria-label="关闭标签编辑" onClick={() => ref.current?.close()}><X size={18}/></button></header>
      <div className="teaching-editor-body">
        <label>原卷标识<input value={question.sourceLabel ?? ""} maxLength={100} placeholder="可记录原板块与印刷题号" onChange={e => onChange({ sourceLabel: e.target.value })}/></label>
        <nav aria-label="标注对象">
          <button type="button" aria-pressed={!current} onClick={() => select("")}>整题</button>
          {aligned && parts.map((p, i) => <button type="button" key={p.key} aria-pressed={current?.key === p.key}
            onClick={() => select(p.key)}>{spans[i].label} · {p.tags.length} 项</button>)}
          {!parts.length && !!spans.length && <button type="button" onClick={() => { onChange({ parts: suggestedParts(question.stem) }); select(spans[0].key); }}>按原编号建立 {spans.length} 个小问</button>}
          {!!parts.length && <button className="clear-parts" type="button" onClick={() => {
            if (window.confirm("移除全部小问标注？原题、答案与解析保持不变。")) { onChange({ parts: [] }); select(""); }
          }}>移除小问标注</button>}
        </nav>
        {!aligned && <p role="alert">小问与原文的编号不一致。请修复题干，或移除旧标注后重新建立。</p>}
        {context && <details className="teaching-context">
          <summary>{current ? "查看共用材料与上层条件" : "查看共用材料"}</summary>
          <div className="teaching-excerpt"><MathText text={context} /></div>
        </details>}
        <div className="teaching-excerpt"><MathText text={current ? spans[index].text : material?.child ?? question.stem} /></div>
        {current && <label>小问作答形式<select aria-label="小问题型" value={current.type} onChange={e => onChange({ parts: parts.map((p, i) => i === index ? { ...p, type: e.target.value as QuestionType } : p) })}>
          {Object.entries(typeLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>}
        <div className="chosen-teaching-tags"><strong>已选 {tags.length}/{maxTags}</strong>{tags.map(tag => <button key={tag} type="button" onClick={() => toggle(tag)}>{tag} <X size={12}/></button>)}</div>
        <input aria-label="查找教学标签" placeholder={language ? "输入标签、原文单词或连续词组" : "查找任务、能力、材料或教学内容"} value={query} onChange={e => setQuery(e.target.value)}/>
        {language && <p>输入原文中的单词或短语，可标词汇、词组或本班生词。只出现在部分小问的词汇会随题保存到相应小问。共用正文中同一词形出现至少 3 次可标为文内高频，最多 5 项。</p>}
        {!input && <nav aria-label="标签维度">{facets.map(f => <button key={f} type="button" onClick={() => setFacet(f)} aria-pressed={f === facet}>{f}</button>)}</nav>}
        <div className="teaching-choices">{list.map(name => {
          const count = frequencies.find(([word]) => name === "文内高频·" + word)?.[1];
          return <button key={name} type="button" onClick={() => toggle(name)} aria-pressed={tags.includes(name)} disabled={!tags.includes(name) && tags.length >= maxTags}>{input ? name : name.replace(facet + "·", "")}{count ? " × " + count : ""}</button>;
        })}{!list.length && <p>未找到匹配标签。可先在审核栏添加自定义标签。</p>}</div>
      </div>
      <footer><span>随题目一起保存</span><button type="button" onClick={() => ref.current?.close()}>完成标注</button></footer>
    </dialog>
  </>;
}
