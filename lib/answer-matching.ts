import { printedQuestionNumber, printedSection, splitSharedMaterial } from "./shared-material.ts";

export type AnswerTarget = {
  id: string; number: string; sourceLabel: string | null; stem: string; status: string;
  answer: string; analysis: string; updatedAt: string;
};
type Field = "answer" | "analysis";
type Match = Pick<AnswerTarget, "id" | "number" | "sourceLabel" | Field> & { confidence: number };
type SavedMatch = Match & {
  // A value already present before this import belongs to the teacher, even if the
  // model repeats it exactly. Never grant a later batch permission to extend it.
  importedFields?: Field[];
  updatedAt?: string;
};

export function answerPromptTargets(rows: AnswerTarget[]) {
  return rows.filter(row => row.status === "approved").map(({ id, number, sourceLabel, stem }) => {
    const material = splitSharedMaterial(stem);
    return { id, number, sourceLabel, stem: (material?.child ?? stem).slice(0, 240),
      ...(material && { context: material.text.slice(0, 100) }) };
  });
}

function repeated(values: string[]) {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return duplicates;
}

type Reference = Pick<AnswerTarget, "number" | "sourceLabel">;
function referenceIdentity(q: Reference) {
  const source = (q.sourceLabel ?? "").normalize("NFKC").trim();
  const printed = printedQuestionNumber(source);
  const section = (printed ? printedSection(source) : source).replace(/\s+/g, "");
  // Q1, 第1题 and No.1 indicate a number, never a distinguishing title.
  const bare = !section || /^(?:Q(?:uestion)?|No|#|题号)[.:]?$/i.test(section);
  return { number: printed ?? q.number, label: bare ? "" : JSON.stringify([section, printed]) };
}

export function answerNumberIndex(rows: Reference[]) {
  const identities = rows.map(referenceIdentity);
  const duplicateLabels = repeated(identities.map(row => row.label).filter(Boolean));
  const duplicateNumbers = repeated(identities.map(row => row.number));
  return (q: Reference) => {
    const { number, label } = referenceIdentity(q);
    const needsSection = duplicateNumbers.has(number);
    return { needsSection, ambiguous: label ? duplicateLabels.has(label) : needsSection };
  };
}

function extractText(value: unknown, limit: number) {
  if (value == null) return "";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.length <= limit && !value.includes("\0") ? value.trim() : null;
}

// A page may repeat an earlier entry, then continue with a new line or subpart.
// A mere character prefix is unsafe: 1 and 10, A and AB are different answers.
function combine(left: string, right: string, field: Field) {
  if (!left || !right || left === right) return left || right;
  const [short, long] = left.length < right.length ? [left, right] : [right, left];
  if (!long.startsWith(short)) return null;
  const suffix = long.slice(short.length);
  // A fresh top-level question after a repeated answer is not its continuation.
  if (/(?:^|\n)\s*(?:第\s*\d+\s*题|\d+\s*(?:、|\.(?!\d)))/.test(suffix.normalize("NFKC"))) return null;
  if (/^[\s；;、]*(?:[（(]\d+[）)]|[①-⑳])/.test(suffix)) return long;
  if (field === "answer" && /^(?:[A-Z]+|[+-]?\d+(?:\.\d+)?)$/i.test(short)) return null;
  return /^[ \t]*\r?\n/.test(suffix) ? long : null;
}

export type AnswerWindow = {
  pageCount: number; through: number; digest: string; lastPage: string; changed: string[];
};

// Legacy imports store a plain array. New PDF clients also track the processed
// page range, even if a window did not contain any answers.
export function readAnswerHistory(value: string | null) {
  const records = new Map<string, SavedMatch>();
  let window: AnswerWindow | undefined;
  const parsed = value === null ? [] : JSON.parse(value);
  const rows: unknown = parsed?.version === "answer_pages_v1" ? parsed.matches : parsed;
  if (parsed?.version === "answer_pages_v1") {
    const cursor = parsed.window;
    if (!cursor || !Number.isInteger(cursor.pageCount) || cursor.pageCount < 1 || cursor.pageCount > 80
      || !Number.isInteger(cursor.through) || cursor.through < 1 || cursor.through > cursor.pageCount
      || typeof cursor.digest !== "string" || typeof cursor.lastPage !== "string" || !Array.isArray(cursor.changed)) {
      throw new Error("原答案页码记录损坏，请核对后重新导入");
    }
    window = cursor;
  }
  if (!Array.isArray(rows)) throw new Error("答案导入记录格式错误，请核对后重新导入");
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || typeof row.number !== "string" || records.has(row.id)
        || typeof row.answer !== "string" || typeof row.analysis !== "string"
        || (row.importedFields !== undefined && !Array.isArray(row.importedFields))) {
      throw new Error("原答案导入记录不完整，请核对后重新导入");
    }
    records.set(row.id, row);
  }
  return { records, window };
}

export function matchAnswerBatch(rows: AnswerTarget[], raw: unknown[], previous: string | null | ReturnType<typeof readAnswerHistory>, timestamp: string) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const byNumber = new Map(rows.map(row => [row.number, row]));
  // Pending questions can have the same printed number as an approved question.
  // Count them for ambiguity, but never send their text to the model or write them.
  const checkNumber = answerNumberIndex(rows);
  const candidates = new Map<string, Match>();
  const inconsistentIds = new Set<string>();
  const conflicts = new Set<string>(), ambiguous = new Set<string>();
  const unknown = new Set<string>(), low = new Set<string>();
  let invalid = 0;
  for (const value of raw) {
    if (!value || typeof value !== "object" || Array.isArray(value)) { invalid++; continue; }
    const item = value as Record<string, unknown>;
    const number = extractText(item.number, 40);
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const label = typeof item.sourceLabel === "string" ? item.sourceLabel.trim() : "";
    const target = item.id == null ? byNumber.get(number ?? "") : byId.get(id);
    if (!target || target.status !== "approved") {
      if (number && !byNumber.has(number)) unknown.add(number);
      else if (number) ambiguous.add(number);
      else invalid++;
      continue;
    }
    const expected = target.sourceLabel?.trim() ?? "";
    // An unlabelled, uniquely numbered old question is the only safe fallback.
    // Never use a number to repair an unrecognized or contradictory model ID.
    if ((item.number != null && number !== target.number) || (item.sourceLabel != null && typeof item.sourceLabel !== "string")
        || expected !== label || checkNumber(target).ambiguous || (expected ? !id : !number)) {
      if (id === target.id) inconsistentIds.add(id);
      ambiguous.add(target.number);
      continue;
    }
    const answer = extractText(item.answer, 50_000), analysis = extractText(item.analysis, 100_000);
    if (answer === null || analysis === null || (!answer && !analysis)) { invalid++; continue; }
    const confidence = typeof item.confidence === "string" ? Number(item.confidence) : item.confidence;
    if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0.82 || confidence > 1) {
      low.add(target.number);
      continue;
    }
    const other = candidates.get(target.id);
    const combinedAnswer = combine(other?.answer ?? "", answer, "answer");
    const combinedAnalysis = combine(other?.analysis ?? "", analysis, "analysis");
    if (combinedAnswer === null || combinedAnalysis === null) { conflicts.add(target.number); continue; }
    candidates.set(target.id, { id: target.id, number: target.number, sourceLabel: target.sourceLabel,
      answer: combinedAnswer, analysis: combinedAnalysis, confidence: Math.min(confidence, other?.confidence ?? 1) });
  }

  const saved = typeof previous === "object" && previous ? new Map(previous.records) : readAnswerHistory(previous).records;
  const matches: Match[] = [];
  for (const candidate of candidates.values()) {
    if (conflicts.has(candidate.number) || inconsistentIds.has(candidate.id)) continue;
    const current = byId.get(candidate.id)!;
    const previous = saved.get(current.id);
    if (previous && (previous.number !== current.number || (previous.sourceLabel ?? null) !== (current.sourceLabel ?? null)
        || (previous.updatedAt && previous.updatedAt !== current.updatedAt))) {
      conflicts.add(current.number);
      continue;
    }
    const importedFields: Field[] = [];
    for (const field of ["answer", "analysis"] as const) {
      const existing = current[field], incoming = candidate[field];
      const owned = previous?.importedFields?.includes(field) && previous[field] === existing;
      if (!existing.trim() || owned) {
        const combined = combine(existing.trim(), incoming, field);
        if (combined === null) conflicts.add(current.number);
        else {
          candidate[field] = combined;
          if (combined) importedFields.push(field);
        }
      } else if (!incoming || existing.trim() === incoming) {
        candidate[field] = existing;
      } else conflicts.add(current.number);
    }
    if (conflicts.has(current.number)) continue;
    // An exact replay changes neither the timestamp nor the per-file count.
    if (current.answer === candidate.answer && current.analysis === candidate.analysis) continue;
    if (previous && Number.isFinite(previous.confidence)) candidate.confidence = Math.min(candidate.confidence, previous.confidence);
    matches.push(candidate);
    saved.set(candidate.id, { ...candidate, importedFields, updatedAt: timestamp });
  }
  const notes: string[] = [];
  if (ambiguous.size) notes.push("第 " + [...ambiguous].join("、") + " 题有记录无法唯一核对题号或原卷板块，已跳过这些记录");
  if (conflicts.size) notes.push("答案或解析冲突，保留原值，请核对第 " + [...conflicts].join("、") + " 题");
  if (invalid) notes.push("有 " + invalid + " 条答案数据缺失或格式错误，未写入");
  return { matches, saved: [...saved.values()], unmatchedNotes: notes, unknownNumbers: [...unknown], lowConfidenceNumbers: [...low] };
}
