import type { QuestionWithSource } from "./types";
import { allQuestionTags } from "./question-parts.ts";
import { materialGroups } from "./material-groups.ts";
import { typeLabels } from "./question-labels.ts";

/** Alternate available question types so short weekly drafts also have variety. */
export function chooseTeachingDraft(questions: QuestionWithSource[], count: number) {
  const unique = [...new Map(questions.map(q => [q.id, q])).values()];
  const units = materialGroups(unique);
  const groups = Object.keys(typeLabels).map(type => units.filter(unit => unit[0].type === type));
  const size = Math.min(unique.length, Math.max(1, Math.min(50, Math.round(count) || 12)));
  const chosen: QuestionWithSource[] = [];
  for (let index = 0; index < unique.length && chosen.length < size; index++) {
    for (const group of groups) {
      if (group[index] && chosen.length + group[index].length <= size) chosen.push(...group[index]);
    }
  }
  // Prefer complete groups. The last partial group still carries its material.
  const used = new Set(chosen.map(q => q.id));
  return chosen.concat(units.flat().filter(q => !used.has(q.id)).slice(0, size - chosen.length));
}

export function teachingDistribution(questions: QuestionWithSource[]) {
  const types: Record<string, number> = {};
  const knowledge: Record<string, number> = Object.create(null);
  for (const question of questions) {
    const label = typeLabels[question.type];
    types[label] = (types[label] ?? 0) + 1;
    for (const tag of allQuestionTags(question)) knowledge[tag] = (knowledge[tag] ?? 0) + 1;
  }
  return { types, knowledge };
}
