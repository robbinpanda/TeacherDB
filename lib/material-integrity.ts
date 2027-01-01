import type { ExtractionIssue, Question } from "./types";
import { splitSharedMaterial } from "./shared-material.ts";

/** These cues warrant looking at the scan. Never attach an adjacent passage,
 * image, or answer based on a linguistic cue alone. */
export function missingContextIssues(question: Question, subject?: string): ExtractionIssue[] {
  const issues: ExtractionIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, field: "context", message, page: question.page });
  const material = splitSharedMaterial(question.stem);
  const child = material?.child ?? question.stem;
  const text = [question.stem, ...(question.options ?? []).map(o => o.content)].join("\n");
  const hasDiagram = question.assets.some(asset => asset.role === "question");
  const missing = question.missingImages?.some(asset => asset.role === "question");
  if (missing || /(?:结构式|图表?|原文|材料|路线|选项)?[见参详]+原卷|图片缺失|图略|结构式略/.test(text)) {
    add("context_missing", "原卷有未还原的图文或选项，请对照原页补齐。");
  } else if (!hasDiagram && /(?:如[下上左右]?图|[上下左右]图(?:所示|中|为)|图\s*\d+\s*(?:中|所示)|见图\s*\d|如表所示|下表(?:中|列出|所示)|流程图中|读图[回答完成]|[Ff]igure\s+\d+\s+(?:shows|below))/.test(text)) {
    add("context_diagram", "题目引用了图表，但没有配套题图，请核对图表归属。");
  }
  if (subject === "语文" && /加点(?:字|词|的)/.test(text) && !/[\u0323\u0358]|\\(?:dot|underset)\b|[·•﹒]/.test(text)) {
    add("context_emphasis", "题目要求辨认加点内容，未能确认标记位置，请核对原文。");
  }
  if (subject === "语文" && /画线|划线|横线处/.test(child) && !/(?:[_＿]{2,}|\\underline\b|<u>|[\u0332\u0333]|【画线】)/.test(text)) {
    add("context_underline", "请对照原文确认画线范围，标明题目所指的语句。");
  }
  if (!material && child.length < 320 && (
    /(?:材料[一二三四五甲乙丙]|上述(?:反应|实验|史料|流程|材料|数据)|短文中|根据(?:古诗|短文|全文)内容|结合全文|第[①-⑳一二三四五六七八九十\d]+(?:自然)?段)/.test(child) ||
    (subject === "英语" && /according to (?:the |this )?(?:passage|author|text)|in paragraph \d/i.test(child)) ||
    (subject === "语文" && question.tags.some(tag => /^(?:任务·)?(?:现代文阅读|古诗鉴赏)$/.test(tag))) ||
    (subject === "化学" && /(?:综合题\s*[（(][一二三四五六七八九十]|^[一二三四五六七八九十]+[、. \t]+(?!选择|填空|判断|计算|单选|多选|不定项|综合题)[^\d]{3,}\s+\d+$)/.test(question.sourceLabel ?? ""))
  )) add("context_passage", "题目可能引用了题号之前的共同材料，请核对背景、数据和作答要求。");
  if (subject === "化学" && !hasDiagram && /轨道(?:表示式|排布图)|电子排布图|键线式|合成路线图|结构示意图/.test(text)) {
    add("context_structure", "轨道、键线或路线图可能在转写时丢失空间信息，请核对原图。");
  }
  return issues;
}
