"use client";

import { useId, useState } from "react";
import { tagFacet } from "../lib/teaching-tags";
import { BookOpen, ChevronDown, Download, Search, X } from "lucide-react";

export function KnowledgeFilter({ tags, value, onChange, onClear }: { tags: string[]; value: string[]; onChange: (tag: string) => void; onClear: () => void }) {
  const [query, setQuery] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const filtersId = useId();
  const [facet, setFacet] = useState("");
  const facets = [...new Set(tags.map(tagFacet))];
  const visible = tags.filter(tag => !facet || tagFacet(tag) === facet).filter(tag => tag.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <section className="knowledge-navigator" data-open={mobileOpen} aria-label="知识点导航">
    <header><BookOpen size={16} /><strong>教学标签</strong><span>{tags.length} 项</span></header>
    <button className="knowledge-mobile-toggle" type="button" aria-expanded={mobileOpen} aria-controls={filtersId} onClick={() => setMobileOpen(!mobileOpen)}>
      <BookOpen size={15} /><strong>教学标签</strong><span>{value.length ? "已选 " + value.length + " 项" : "全部标签"}</span><ChevronDown size={14} />
    </button>
    <div id={filtersId} className="knowledge-controls">
      <label className="knowledge-search"><Search size={14} /><input aria-label="筛选知识点" placeholder="知识点、能力、词组…" value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" aria-label="清空知识点搜索" onClick={() => setQuery("")}><X size={13} /></button>}</label>
      {facets.length > 1 && <select className="teaching-facet" value={facet} aria-label="标签维度" onChange={e => setFacet(e.target.value)}>
        <option value="">全部维度</option>{facets.map(f => <option key={f}>{f}</option>)}
      </select>}
      <button type="button" className="knowledge-all" aria-pressed={!value.length} onClick={() => { onClear(); setQuery(""); setFacet(""); }}>{value.length ? "清除 " + value.length + " 个标签" : "全部标签"}</button>
      {!!tags.length && <small>多选时需同时满足，支持匹配小问</small>}
      <a className="teaching-guide-download" href="/teaching-tags.csv" download="教师组卷标签.csv" title="下载全部学段和学科的内置标签及组卷分区">
        <Download size={13} aria-hidden="true" />下载通用标签目录
      </a>
      <nav aria-label="题目知识点">{visible.map(tag => <button type="button" key={tag} aria-pressed={value.includes(tag)} title={tag} onClick={() => onChange(tag)}>{tag}</button>)}</nav>
      {!tags.length ? <p>尚无教学标签。审核题目时可补充，已有标签会显示在这里。</p> : !visible.length ? <p>没有匹配的标签</p> : null}
    </div>
  </section>;
}
