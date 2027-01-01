import { canonicalEducationSubject, isEducationStage, stageFromGrade, stageLabel } from "./education-taxonomy.ts";
import type { EducationScope } from "./education-scope";
import { selectedParts } from "./question-parts.ts";
import type { QuestionWithSource } from "./types";

export function assignmentPapers<T extends { kind: string; questionCount: number }>(papers: T[]) {
  return papers.filter(paper => paper.kind === "assembled" && paper.questionCount > 0);
}

type GradedAssignment = {
  analytics: { gradedCount: number; weakQuestionIds: string[] };
  items: { questionId: string; position: number; snapshot: Record<string, unknown> }[];
};

/** A paper can be edited after assignment. Recover only the graded prompts,
 * never a broader selection from the current paper or a stale question. */
export function remediationSelections(detail: GradedAssignment, questions: QuestionWithSource[], scope: EducationScope) {
  const { gradedCount, weakQuestionIds } = detail.analytics;
  if (!gradedCount || !weakQuestionIds.length) return { error: "本次作业暂无需要补练的题目。" };
  const byId = new Map(questions.map(q => [q.id, q]));
  const items = new Map(detail.items.map(item => [item.questionId, item]));
  const partSelections: Record<string, string[]> = {};
  for (const id of weakQuestionIds) {
    const item = items.get(id);
    if (!item) return { error: "作业快照不完整，请重新核对。" };
    const { snapshot, position } = item;
    const subject = canonicalEducationSubject(snapshot.subject);
    if (subject && isEducationStage(snapshot.stage) && (scope.subject !== subject || scope.stage !== snapshot.stage)) {
      return { error: "请在顶部切换到" + stageLabel(snapshot.stage) + subject + "，再生成这份补练卷。" };
    }
    const source = byId.get(id);
    if (!source || source.status !== "approved" || canonicalEducationSubject(source.source.subject) !== scope.subject ||
        stageFromGrade(source.source.grade) !== scope.stage) {
      return { error: "第 " + (position + 1) + " 题不在当前学科和学段的已审核题库中，请核对范围或审核状态。" };
    }
    const keys = snapshot.partKeys;
    const error = "第 " + (position + 1) + " 题与作业快照无法对应，请核对题目和小问后重新组卷。";
    if (keys !== undefined && (!Array.isArray(keys) || !keys.length || keys.some(k => typeof k !== "string"))) return { error };
    const { question, warning } = selectedParts(source, keys);
    // A legacy snapshot has no keys. Accept the whole question only when the
    // original prompt still matches, so a former subset never becomes a full item.
    if (warning || question.stem !== snapshot.stem || question.type !== snapshot.type) return { error };
    if (keys) partSelections[id] = keys;
  }
  return { partSelections };
}
