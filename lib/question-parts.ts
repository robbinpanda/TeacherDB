import type { Question, QuestionPart, QuestionType } from "./types";
import { splitSharedMaterial } from "./shared-material.ts";
import { frequentWords, lexicalTag, wordCounts } from "./teaching-tags.ts";
import { subjectHints, withSubjectHints } from "./subject-topics.ts";

export const maxParts = 40;
export const maxTags = 32;
export const responseTypes = new Set<string>(["single", "multiple", "fill", "answer"]);
type Span = { key: string; label: string; text: string; context: string; start: number; end: number; parent?: string };
const circles = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
type Marker = { ordinal: number; start: number; label: string };

function sequential(found: Marker[]) {
  return found.length >= 2 && found.length <= maxParts && found.every((m, i) => m.ordinal === i + 1);
}

function markers(text: string, nested: boolean, solution: boolean) {
  // Preserve character offsets and line breaks so references in formulae do not become questions.
  const pattern = nested ? /[①-⑳]/g : /[（(][ \t]*([1-9]\d?)[ \t]*[）)]/g;
  const visible = text.replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$|\[\[image:\d+\]\]/g, s => s.replace(/[^\r\n]/g, " "));
  const found: Marker[] = [];
  const leading: Marker[] = [];
  for (const m of visible.matchAll(pattern)) {
    const start = m.index;
    const lineStart = visible.lastIndexOf("\n", start - 1) + 1;
    // A trailing equation number becomes a false heading after math masking.
    // Inspect the original line before considering parent or child markers.
    if (/\$\s*$/.test(text.slice(Math.max(lineStart, start - 20), start)) &&
        /^[ \t　]*(?:\r?\n|$)/.test(text.slice(start + m[0].length))) continue;
    const prefix = visible.slice(Math.max(lineStart, start - 30), start);
    const after = visible.slice(start + m[0].length, start + m[0].length + 30);
    const head = !prefix.trim() || (nested && /^\s*[（(]\s*\d+\s*[）)]\s*$/.test(prefix));
    if (!head && /(?:根据|结合|利用|见|第|由|从|在|如|及|与|和|或|图|式|选项|答案|材料|步骤|上述|以上|完成|回答|问题|小题|方程|编号|反应|按照|通过|[A-H][.．、])\s*$/.test(prefix)) continue;
    if (/^\s*(?:[、，,~～—]|[（(]\d+[）)])/u.test(after) || (!head && /^\s*[及和与或至]/.test(after)) || (nested && /^\s*[①-⑳]/.test(after))) continue;
    if (nested && /(?:已知|提示|备选|如下|给出|选项|两种方法|[二三四五两]组[^：:\n]{1,10})[：:]\s*$/.test(prefix)) continue;
    if (!nested && /[A-Za-z0-9₀-₉]$/.test(prefix) && /^[+\-→=\s]*$/.test(after.slice(0, 1))) continue;
    const candidate = { ordinal: nested ? circles.indexOf(m[0]) + 1 : Number(m[1]), start, label: m[0] };
    if (head) leading.push(candidate);
    found.push(candidate);
  }
  // Well-formed sequential line headings take precedence over references such as
  // 反应② or N2O4(1) inside a sentence. Preserve genuine inline questions too.
  const list = sequential(found) ? found : sequential(leading) ? leading : [];
  if (nested && !solution) {
    const request = /[_＿]{2,}|\\(?:blank|underline)\b|[?？]|[求填写]|分析|计算|选择|下列|说明|判断|简述|论证|作图|设计|画出|几种|多少|为何|为什么|解释|概括|论述|描述|比较|指出|标出|列举|证明|讨论|推断|测定|读数|回答|补全|完成|填上|[（(][ \t　]*[）)]|[AＡ][.．、].+[BＢ][.．、]|\b(?:name|list|give|write|choose|justify|find|show|explain|compare|describe)\b/i;
    if (list.some((m, i) => !request.test(text.slice(m.start, list[i + 1]?.start)))) return [];
  }
  return list;
}

/** Exact slices of the child only. The authoritative parent, including diagrams and common material, is never rewritten. */
export function partSpans(stem: string, solution = false): Span[] {
  const text = splitSharedMaterial(stem)?.child ?? stem;
  const outer = markers(text, false, solution);
  if (!outer.length && /(?:^|\n)\s*[（(]\s*1\s*[）)]/.test(text)) return [];
  const roots = outer.length ? outer : markers(text, true, solution);
  const result: Span[] = [];
  const intro = text.slice(0, roots[0]?.start ?? 0);
  if (!solution && /(?:排序|先后顺序|按.{0,9}顺序排列|写作要求|作文要求|注意事项|(?:arrange|put|place|list|sort)\b[\s\S]{0,100}\border\b|in (?:the )?(?:right|correct|chronological) order)/i.test(intro)) return [];
  for (const [i, m] of roots.entries()) {
    const end = roots[i + 1]?.start ?? text.length;
    const part = text.slice(m.start, end);
    const nested = outer.length ? markers(part, true, solution) : [];
    if (!nested.length) {
      result.push({ key: String(m.ordinal), label: m.label, text: part, context: intro, start: m.start, end });
    } else {
      const parent = part.slice(0, nested[0].start);
      for (const [j, child] of nested.entries()) {
        const start = m.start + child.start;
        const until = nested[j + 1] ? m.start + nested[j + 1].start : end;
        result.push({ key: m.ordinal + "." + child.ordinal, label: m.label + child.label,
          text: text.slice(start, until), context: intro + parent, start, end: until, parent });
      }
    }
  }
  return result.length > maxParts || result.some(s => !s.text.replace(/^[（(]\s*\d+\s*[）)]|^[①-⑳]/, "").trim()) ? [] : result;
}

type Content = Pick<Question, "stem" | "options">;
export function tagEvidence(question: Content, span?: Span) {
  const material = splitSharedMaterial(question.stem);
  const passage = (material?.text.split("\n【共用选项】\n")[0] ?? "").replace(/^\s*Directions?\s*[:：].*$/gim, "");
  const pool = material?.optionPool?.replace(/([a-z])([A-Z][.．、)）])(?=\s)/g, "$1\n$2");
  const text = [material?.text ?? "", pool && pool !== material?.optionPool ? pool : "", span ? span.context + span.text : material?.child ?? question.stem,
    ...(span ? [] : (question.options ?? []).map(o => o.content))].filter(Boolean).join("\n|\n");
  return { text, passage };
}

export function isEvidenceTag(name: string) {
  return /^(词组|词汇|生词|文内高频)·/.test(name);
}

export function tagAllowed(tag: string, allowed: Set<string>, evidence: ReturnType<typeof tagEvidence>, teacher = false) {
  return isEvidenceTag(tag) ? lexicalTag(tag, evidence.text, evidence.passage, teacher) : allowed.has(tag);
}

export function modelTags(input: unknown, allowed: Set<string>, evidence: ReturnType<typeof tagEvidence>) {
  const tags: string[] = [];
  let lexical = 0;
  for (const item of Array.isArray(input) ? input : []) {
    if (typeof item !== "string" || !item.trim() || item.length > 32) continue;
    const raw = item.trim();
    let tag = isEvidenceTag(raw) ? raw.normalize("NFC").toLowerCase() : raw;
    if (/^词汇·[\p{L}\p{M}'’-]+ \p{L}/u.test(tag)) tag = "词组·" + tag.slice(3);
    // Models occasionally choose the right concept under the wrong facet.
    if (!allowed.has(tag) && /^(能力|任务|要求|材料)·/.test(tag)) {
      const matches = [...allowed].filter(name => name.endsWith(tag.slice(2)) && /^(能力|任务|要求|材料)·/.test(name));
      if (matches.length === 1) tag = matches[0];
    }
    if (tags.includes(tag) || !tagAllowed(tag, allowed, evidence)) continue;
    if (isEvidenceTag(tag) && ++lexical > 3) continue;
    tags.push(tag);
    if (tags.length >= 8) break;
  }
  return tags;
}

function requiresExplanation(text: string) {
  return /写出计算过程|（计算）|说明理由|解释|为什么|论证|分析原因|简述|写出过程|画出|作出.{0,12}图|请.{0,8}作图|绘制|不妥之处|错误之处|(?:说明|分析|写出).{0,12}原因/.test(text);
}

// Only propose a missing set when every distinct printed marker has evidence
// of a response. A teacher must check these inferred parts before approval.
function hasResponse(text: string) {
  return requiresExplanation(text) || /[_＿]{2,}|\\(?:blank|underline)\b|[?？]|[（(][ \t　]*[）)]|请计算|求出|简答|证明|[AＡ][.．、][\s\S]+[BＢ][.．、]/.test(text);
}

// Correct an explicit printed instruction, never a mention in a passage,
// another subquestion, the answer key or the text of a choice.
function printedResponse(type: QuestionType, body: string): QuestionType {
  if (type === "fill") {
    const prompt = body.split(/(?:^|\s)[AＡ][.．、]/, 1)[0];
    if (/(?:请|并|[，。；\n]|^|图中|图上|[)）])\s*(?:画出|绘制|作出.{0,8}图|(?:简要)?说明(?:其|你的|上述)?理由|(?:分析|说明|写出|解释)[^，。；？！\n_＿]{0,12}原因(?!是|为)|写出计算过程)/.test(prompt)) return "answer";
  }
  if (type !== "single") return type;
  const prompt = body.split(/(?:^|\s)[AＡ][.．、]/, 1)[0];
  return /[（(【]\s*(?:不定项(?:选择)?|多(?:项选择|选)|双选)(?:题)?\s*[）)】]/.test(prompt) ? "multiple" : type;
}

export function recognizedType(type: QuestionType, stem: string, parts: QuestionPart[]) {
  if (new Set(parts.map(part => part.type)).size > 1) return "answer";
  if (parts.length || !["single", "fill"].includes(type) || partSpans(stem).length) return type;
  return printedResponse(type, splitSharedMaterial(stem)?.child ?? stem);
}

export function inferPartType(text: string): QuestionType {
  if (/不定项|多选|双选|一个或多个|一个或两个/.test(text)) return "multiple";
  if (requiresExplanation(text)) return "answer";
  if (/单选|选择正确|选出|[AＡ][.．、][\s\S]+[BＢ][.．、]/.test(text)) return "single";
  if (/[_＿]{2,}|\\(?:blank|underline)\b|填空|填入|填上|[（(][ \t　]*[）)]/.test(text)) return "fill";
  return "answer";
}

export function suggestedParts(stem: string): QuestionPart[] {
  return partSpans(stem).map(s => ({ key: s.key, type: inferPartType(s.text), tags: [] }));
}

export function validParts(stem: string, value: unknown): value is QuestionPart[] {
  if (!Array.isArray(value) || value.length > maxParts) return false;
  if (!value.length) return true;
  const spans = partSpans(stem);
  return spans.length === value.length && value.every((part, i) => part && part.key === spans[i].key &&
    responseTypes.has(part.type) && Array.isArray(part.tags) && part.tags.length <= maxTags &&
    new Set(part.tags).size === part.tags.length &&
    part.tags.every((name: unknown) => typeof name === "string" && name.trim() === name && name.length > 0 && name.length <= 32 && !/[\u0000-\u001f]/.test(name)));
}

/** A word unique to one or several prompts is not common to every child.
 * Evidence in the shared passage or the parent's instructions still applies
 * to the whole group. Don't mutate caller-owned objects or lose a full tag list. */
export function attributePartVocabulary(question: Content, tags: string[], parts: QuestionPart[]) {
  if (parts.length < 2 || !tags.some(isEvidenceTag) || !validParts(question.stem, parts)) return { tags, parts };
  const evidence = partSpans(question.stem).map(span => tagEvidence(question, span));
  const updated = parts.map(p => ({ ...p, tags: [...p.tags] }));
  const common = tags.filter(tag => {
    if (!isEvidenceTag(tag)) return true;
    const targets = updated.filter((_, index) => lexicalTag(tag, evidence[index].text, evidence[index].passage, true));
    if (!targets.length || targets.length === updated.length ||
        targets.some(p => p.tags.length >= maxTags && !p.tags.includes(tag))) return true;
    for (const p of targets) if (!p.tags.includes(tag)) p.tags.push(tag);
    return false;
  });
  return { tags: common, parts: updated };
}

function asksForHeading(prompt: string, passage: string) {
  if (/\b(?:best|suitable|appropriate|proper)\s+(?:sub)?(?:title|heading)\b/i.test(prompt)) return true;
  const target = prompt.match(/\bblank\b.{0,40}\b(step|part|section)\s+(\d{1,2})\b/i);
  if (!target) return false;
  const headings = [...passage.matchAll(/^\s*(step|part|section)[ \t]+(\d{1,2})[.:：][ \t]*([^\r\n]{2,90})[ \t]*$/gim)]
    .filter(m => m[1].toLowerCase() === target[1].toLowerCase());
  const n = Number(target[2]);
  const title = (i: number) => headings.find(m => Number(m[2]) === i)?.[3]?.trim() ?? "";
  return headings.filter(m => Number(m[2]) === n).length === 1 && /^[_＿]{2,}$/.test(title(n)) &&
    [n - 1, n + 1].every(i => /^[a-z]/i.test(title(i)) && !/[?.!_]$/.test(title(i)));
}

function languageTags(raw: Record<string, unknown>, question: Content, tags: string[], allowed: Set<string>, evidence: ReturnType<typeof tagEvidence>) {
  const material = splitSharedMaterial(question.stem);
  const pool = material?.optionPool;
  const candidates = (Array.isArray(raw.tags) ? raw.tags : []).filter((name): name is string => typeof name === "string");
  const task = candidates.map(tag => tag.replace(/^任务·/, "")).find(tag => allowed.has("任务·" + tag));
  let kind = task;
  if (material?.openBlank) kind = "语法填空";
  else if (pool && material?.blankMarker) {
    const entries = pool.split(/[A-Z][.．、)）]\s*/).slice(1);
    const sentences = entries.filter(s => (s.match(/[a-z]+/gi) ?? []).length >= 4).length > entries.length / 2;
    const blanks = [...evidence.passage.matchAll(/(?:[_＿]{2,}\s*)?[（(]?(\d+)[）)]?\s*[_＿]{2,}/g)];
    kind = sentences ? entries.length === 7 && new Set(blanks.map(m => m[1])).size === 5 ? "七选五" : "选句填空" : "选词填空";
  } else if (material?.blankMarker && (question.options?.length ?? 0) > 1) kind = "完形填空";
  else if (typeof raw.sourceLabel === "string" && /\bTranslation\b|翻译/i.test(raw.sourceLabel)) kind = "翻译";
  else if (typeof raw.sourceLabel === "string" && /Summary Writing|概要写作/i.test(raw.sourceLabel)) kind = "概要写作";
  else if (typeof raw.sourceLabel === "string" && /Guided Writing|书面表达/i.test(raw.sourceLabel)) kind = "书面表达";
  if (kind && allowed.has("任务·" + kind)) {
    const incompatible = /^(?:任务·)?(?:七选五|选句填空|选词填空|语法填空|完形填空)$/;
    tags = ["任务·" + kind, ...tags.filter(tag => tag !== "任务·" + kind && tag !== kind && !incompatible.test(tag))];
  }
  if (kind === "阅读理解" && allowed.has("能力·标题选择") &&
      asksForHeading(material?.child ?? question.stem, evidence.passage)) {
    tags = [...tags.filter(t => t !== "能力·标题选择").slice(0, 7), "能力·标题选择"];
  }
  // If the model skipped vocabulary, look for an explicit cue or for a word
  // appearing in both the question and the passage. Do not guess proficiency.
  if (!tags.some(tag => /^(词汇|词组)·/.test(tag))) {
    const target = material?.child ?? question.stem;
    const cue = kind === "翻译" ? target.match(/[（(]\s*([a-z]+(?:[ '-][a-z]+){0,4})\s*[)）]\s*$/i)?.[1] :
      material?.openBlank && material.blankMarker ? evidence.passage.split(material.blankMarker)[1]?.match(/^\s*[（(]([a-z-]+)[）)]/i)?.[1] :
      kind === "阅读理解" ? target.match(/["“‘]([a-z]+(?:[ '-][a-z]+){0,4})["”’]/i)?.[1] : undefined;
    const repeated = !cue && kind === "阅读理解" && evidence.passage
      ? wordCounts(target).map(([word]) => word).filter(word => word.length >= 5 &&
        !/^(?:appear|correct|writer|author|passage|paragraph|following|infer|inferred|article|means|phrase|likely|suggest|according|described|mentioned|meaning|statement|order|question|above|false|title|example|mainly)$/.test(word)
        && lexicalTag("词汇·" + word, evidence.passage, "")).sort((a,b) => b.length - a.length)[0] : undefined;
    const term = (cue ?? repeated)?.toLowerCase();
    const tag = term && (term.includes(" ") ? "词组·" : "词汇·") + term;
    if (tag && lexicalTag(tag, evidence.text, evidence.passage)) tags = [...tags.slice(0, 7), tag];
  }
  return tags.slice(0, 8);
}

export function teachingAnnotations(raw: Record<string, unknown>, question: Content, allowed: Set<string>, subject?: string) {
  const evidence = tagEvidence(question);
  let tags = modelTags(raw.tags, allowed, evidence);
  if (allowed.has("任务·语法填空")) {
    tags = languageTags(raw, question, tags, allowed, evidence);
  }
  if (allowed.has("任务·阅读理解") && evidence.passage) {
    for (const [word] of frequentWords(evidence.passage)) {
      const name = "文内高频·" + word;
      if (!tags.includes(name)) tags.push(name);
    }
  }
  const parts: QuestionPart[] = [];
  const spans = partSpans(question.stem);
  let input = Array.isArray(raw.parts) ? raw.parts : [];
  let mergedBlanks = false;
  // Numbered subparts are authoritative. When a model splits several answer
  // lines under a single printed marker, merge only a complete, homogeneous
  // set of fill-ins, keep all evidence, and explicitly flag it for review.
  for (const span of spans) {
    if (span.parent || input.length > maxParts || input.some(part => String(part?.key) === span.key)) continue;
    const extra = input.filter(part => String(part?.key).startsWith(span.key + "."));
    const blanks = span.text.match(/[_＿]{2,}|\\(?:blank|underline)\b/g)?.length ?? 0;
    if (extra.length < 2 || extra.length !== blanks || /[①-⑳]/.test(span.text) ||
        !extra.every((p, i) => p.key === span.key + "." + (i + 1) && p.type === "fill" && Array.isArray(p.tags))) continue;
    input = [...input.filter(p => !extra.includes(p)), { key: span.key, type: "fill", tags: extra.flatMap(p => p.tags) }];
    mergedBlanks = true;
  }
  const seen = new Set<string>();
  let invalid = raw.parts != null && !Array.isArray(raw.parts);
  for (const part of input.slice(0, maxParts)) {
    const key = String(part?.key ?? "");
    if (seen.has(key) || !spans.some(s => s.key === key) || !responseTypes.has(part?.type) || !Array.isArray(part?.tags)) invalid = true;
    seen.add(key);
  }
  if (input.length && input.length !== spans.length) invalid = true;
  // A malformed mapping must not silently attribute an answer or a tag to a sibling.
  if (!invalid && input.length) {
    for (const span of spans) {
      const part = input.find(p => String(p.key) === span.key);
      parts.push({ key: span.key, type: printedResponse(part.type, span.text), tags: modelTags(part.tags, allowed, tagEvidence(question, span)) });
    }
  }
  const inferred = !invalid && !input.length && spans.length >= 2 &&
    (raw.sharedMaterial !== undefined || raw.parts !== undefined || raw.sourceLabel !== undefined) &&
    !question.options?.length && spans.every(span => hasResponse(span.text));
  if (inferred) {
    for (const span of spans) {
      const type = inferPartType(span.text);
      const hints = [
        /画出|作图|绘制/.test(span.text) ? "任务·作图" : "",
        /原因|解释|理由|为什么/.test(span.text) ? "能力·解释原因" : "",
        /(?:求出|计算)/.test(span.text) ? "任务·计算" : "",
        /标点|顿号|逗号/.test(span.context + span.text) ? "任务·语言运用" : "",
        type === "single" || type === "multiple" ? "任务·判断" : "",
      ];
      parts.push({ key: span.key, type, tags: hints.filter(tag => tag && allowed.has(tag)) });
    }
  }
  const body = splitSharedMaterial(question.stem)?.child ?? question.stem;
  const common = spans.length ? body.slice(0, spans[0].start) : body;
  tags = withSubjectHints(tags, subjectHints(subject, common, allowed));
  for (const [i, part] of parts.entries()) {
    const span = spans[i];
    part.tags = withSubjectHints(part.tags, subjectHints(subject, (span.parent ?? "") + span.text, allowed));
  }
  return { ...attributePartVocabulary(question, tags, parts), invalid: invalid || mergedBlanks, inferred };
}

export function allQuestionTags(question: Pick<Question, "tags" | "parts">) {
  return [...new Set([...question.tags, ...question.parts?.flatMap(p => p.tags) ?? []])];
}

// An aligned answer/analysis must have exactly the same paths. Never attach a
// sibling's solution. Whole-question scoring and the original text stay intact.
function alignedText(text: string, spans: Span[], keys: Set<string>, solution?: Span[]) {
  if (!text.trim()) return "";
  const actual = solution ?? spans;
  if (actual.length !== spans.length || actual.some((s, i) => s.key !== spans[i].key)) return null;
  let result = text.slice(0, actual[0].start);
  // A passage before the first prompt belongs to everyone. A solution preamble
  // may be a summary key for all siblings, so only a bare heading is safe.
  if (solution && result.trim() && !/^(?:【\s*)?(?:(?:参考|标准)?(?:答案|解答|解析)|解|分析|answers?|solutions?|explanations?)\s*(?:】)?\s*[:：]?$/i.test(result.trim())) return null;
  const parents = new Set<string>();
  for (const span of actual) {
    if (!keys.has(span.key)) continue;
    const root = span.key.split(".")[0];
    if (span.parent && !parents.has(root)) result += span.parent;
    parents.add(root);
    result += span.text;
  }
  return result.trimEnd();
}

function hasAdditionalMaterial(body: string) {
  const chinese = /(?:^|\n)\s*(?:(?:阅读)?(?:材料|资料|情境|实验|任务|文本|背景|图表|表格|附图|补充条件|补充说明)\s*(?:[一二三四五六七八九十甲乙丙丁戊己庚辛壬癸A-Z0-9①-⑳（(Ⅰ-Ⅹ]|[:：])|[Ⅰ-Ⅹ]|【[^】\n]+】)/i;
  const english = /(?:^|\n)\s*(?:text|passage|source|document|reading|article|material|case|experiment|section|table|figure|instructions?|directions?)\s*(?:[:：]|[(（]?(?:[a-z]|\d+|[ivx]+)(?=[)）.、:：\s]|$))/i;
  return chinese.test(body) || english.test(body);
}

function referencesMissingPart(source: Span, index: number, spans: Span[], keys: Set<string>) {
  const withoutLabel = (text: string) => text.replace(/^\s*(?:[（(]\s*\d+\s*[）)]|[①-⑳])/, "");
  const text = [withoutLabel(source.parent ?? ""), withoutLabel(source.text)].join("\n")
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, " ");
  const earlier = spans.slice(0, index).some(s => !keys.has(s.key));
  const later = spans.slice(index + 1).some(s => !keys.has(s.key));
  if (earlier && /上[一问述面]|前[一问述面]|据此|由此|其对应|该结果|所得(?:的)?(?:结果|结论|数值|方程|解)|(?:所求|求得|算得)的?(?:值|结果|结论|解)|(?:将|把)(?:该|此)?解代入|(?:同样|相同)的?(?:路程|距离|速度|时间|条件|方法|数量|重量|面积|体积|长度|工作)|继续|在此基础|\b(?:previous|above|hence|this result|the same (?:distance|speed|time|amount|method))\b/i.test(text)) return true;
  if (later && /(?:下|后)一?(?:小?问|小题)|\b(?:next|following) (?:part|question)\b/i.test(text)) return true;

  // References can point forward as well as back. A reference to an outer
  // question is safe only if all its constituent tasks are still present.
  const ordinal = "一二三四五六七八九十";
  for (const match of text.matchAll(/[（(]\s*(\d{1,2})\s*[）)]|第\s*(\d{1,2}|[一二三四五六七八九十]+)\s*(?:小?问|小?题)|\b(?:question|part)\s+(\d{1,2})\b|([①-⑳])/gi)) {
    const circle = match[4];
    const root = match[1] ?? match[2] ?? match[3];
    const key = circle ? (source.parent ? source.key.split(".")[0] + "." : "") + (circles.indexOf(circle) + 1)
      : ordinal.includes(root) ? String(ordinal.indexOf(root) + 1) : root;
    const targets = spans.filter(s => s.key === key || s.key.startsWith(key + "."));
    if (!targets.length || targets.some(s => !keys.has(s.key))) return true;
  }
  return false;
}

export function selectedParts<T extends Question>(question: T, selection?: string[]): { question: T; warning?: string } {
  if (!selection?.length) return { question };
  const keys = new Set(selection);
  const parts = question.parts ?? [];
  const spans = partSpans(question.stem);
  const fallback = (reason: string) => ({ question, warning: reason + "，保留整题" });
  if (!parts.length || !validParts(question.stem, parts) || selection.some(key => !parts.some(p => p.key === key))) return fallback("小问结构已变化");
  if (keys.size === parts.length) return { question };
  const body = splitSharedMaterial(question.stem)?.child ?? question.stem;
  if (hasAdditionalMaterial(body.slice(spans[0].start))) return fallback("小问间有补充材料");
  if (question.options?.length || question.assets.some(asset => asset.role === "answer")) return fallback("选项或解析图需与整题配套");
  const solutions = [partSpans(question.answer, true), partSpans(question.analysis, true)];
  for (const [i, span] of spans.entries()) {
    if (!keys.has(span.key)) continue;
    for (const source of [span, ...solutions.map(list => list[i])]) {
      if (source && referencesMissingPart(source, i, spans, keys)) return fallback("小问可能依赖未选的其他小问");
    }
  }
  const child = alignedText(body, spans, keys);
  const answer = alignedText(question.answer, spans, keys, solutions[0]);
  const analysis = alignedText(question.analysis, spans, keys, solutions[1]);
  if (!child || answer === null || analysis === null) return fallback("答案或解析与小问无法逐项对齐");
  const selected = parts.filter(p => keys.has(p.key));
  return { question: { ...question, stem: question.stem.slice(0, -body.length) + child, answer, analysis,
    tags: allQuestionTags({ tags: question.tags, parts: selected }).filter(tag => !isEvidenceTag(tag) ||
      selected.some(p => {
        const evidence = tagEvidence(question, spans.find(s => s.key === p.key));
        return lexicalTag(tag, evidence.text, evidence.passage, true);
      })), parts: selected,
    type: selected.length === 1 ? selected[0].type : question.type } };
}
