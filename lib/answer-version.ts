import type { Question, QuestionAiReview } from "./types";

export type AnswerValues = Pick<Question, "answer" | "analysis">;
export type AnswerConflict = {
  current: AnswerValues & { updatedAt?: string };
  fields: Array<keyof AnswerValues>;
};

export function answerValues({ answer, analysis }: AnswerValues): AnswerValues {
  return { answer, analysis };
}

export function validAnswerValues(value: unknown): value is AnswerValues {
  const v = value as Partial<AnswerValues> | null;
  return typeof v?.answer === "string" && v.answer.length <= 50_000
    && typeof v.analysis === "string" && v.analysis.length <= 100_000;
}

// An AI review or a bulk approval can change updated_at without editing either field.
// Compare both fields separately so a teacher editing analysis keeps an imported answer.
export function mergeAnswerDraft(draft: AnswerValues, current: AnswerValues, base?: AnswerValues) {
  const values = answerValues(draft);
  const conflicts: AnswerConflict["fields"] = [];
  for (const field of ["answer", "analysis"] as const) {
    if (draft[field] === current[field] || current[field] === base?.[field]) continue;
    if (draft[field] === base?.[field]) values[field] = current[field];
    else conflicts.push(field);
  }
  return { values, conflicts };
}

export function invalidateAnswerReview(review: QuestionAiReview, timestamp: string): QuestionAiReview {
  return { ...review, mode: "saved_content_v1", categories: [], status: "stale", token: crypto.randomUUID(),
    startedAt: timestamp, reviewedAt: undefined, traceId: undefined, error: undefined };
}
