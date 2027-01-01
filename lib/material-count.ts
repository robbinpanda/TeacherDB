import type { Question } from "./types";
import { materialLayers } from "./material-supplement.ts";
import { printedQuestionNumber, printedSection, splitSharedMaterial } from "./shared-material.ts";

// A second source of count mismatches is a set of material-based sections
// which each restart at 1. Require two or more complete runs, explicit and
// distinct titles, successive local numbers, and intact material boundaries.
function sectionSequence(questions: Question[], declared: number) {
  const seen = new Set<string>();
  let title = "";
  let local = 0;
  let shared = false;
  let prior: ReturnType<typeof splitSharedMaterial> = null;
  for (const [i, q] of questions.entries()) {
    const next = printedSection(q.sourceLabel);
    const group = splitSharedMaterial(q.stem);
    if (!next || !group || group.blankMarker || q.extractionIssues?.some(issue => issue.field === "sharedMaterial")) return false;
    if (title !== next) {
      if (seen.has(next) || (title && local < 2) || group.firstNumber !== q.number || i >= declared) return false;
      seen.add(next);
      title = next;
      local = 0;
    }
    if (printedQuestionNumber(q.sourceLabel) !== String(++local)) return false;
    if (group.firstNumber !== q.number && (group.firstNumber !== prior?.firstNumber || materialLayers(group.text).base !== materialLayers(prior.text).base)) return false;
    if (group.firstNumber !== q.number) shared = true;
    prior = group;
  }
  return shared && seen.size >= 2 && local >= 2;
}

// Workbook / compendium chapters use hierarchical dotted numbers (e.g. 2.1.1, 2.2.1).
// Accept an understated preliminary meta count when the full streamed sequence is
// strictly increasing across every printed dotted number and reaches the final page.
function dottedBookSequence(questions: Question[]) {
  if (questions.length < 2) return false;
  const seen = new Set<string>();
  let prevPrefix = "";
  let prevItem = 0;
  for (const q of questions) {
    const label = q.sourceLabel?.trim() ?? "";
    const match = /(?:^|\s)(\d+\.\d+)\.([1-9]\d*)\s*$/.exec(label);
    if (!match) return false;
    const prefix = match[1];
    const item = Number(match[2]);
    const full = `${prefix}.${item}`;
    if (seen.has(full)) return false;
    if (prevPrefix) {
      if (prefix === prevPrefix && item !== prevItem + 1) return false;
      if (prefix !== prevPrefix && item !== 1) return false;
    }
    seen.add(full);
    prevPrefix = prefix;
    prevItem = item;
  }
  return true;
}

/** A model's preliminary count can omit individual blanks. Keep a complete
 * source-labelled sequence available for human review. Never override an
 * independent page inventory, a missing item, an interrupted stream or a retry. */
export function materialCountForReview(input: {
  questions: Question[]; declared?: number; inventory?: number; done: boolean;
  interrupted: boolean; pageCount: number;
  sectionInventory?: Array<{ printed: string; page: number }>;
}) {
  const { questions, declared } = input;
  if (input.inventory != null || input.interrupted || !input.done || !declared || questions.length === declared) return null;
  const sectioned = sectionSequence(questions, declared);
  // A smaller stream can be a real truncation. Require independent PDF
  // evidence for every printed label and start page in repeated sections.
  const dottedBook = questions.length > declared && dottedBookSequence(questions);
  if (questions.length < declared && (!sectioned || input.sectionInventory?.length !== questions.length ||
      !input.sectionInventory.every((row, i) => row.printed === printedQuestionNumber(questions[i].sourceLabel) &&
        row.page === questions[i].page))) return null;
  const labels = new Set<string>();
  let priorPage = 0;
  let priorBlank: ReturnType<typeof splitSharedMaterial> = null;
  let numberedGroup = false;
  let printedTail = false;
  let priorPrinted: string | undefined;
  for (const [i, question] of questions.entries()) {
    const label = question.sourceLabel?.trim();
    if (question.number !== String(i + 1) || !label || labels.has(label) || !question.stem.trim() ||
      question.page < 1 || question.page > input.pageCount || question.page < priorPage ||
      question.extractionIssues?.some(issue => ["duplicate_question", "after_done", "unreadable_question"].includes(issue.code))) return null;
    labels.add(label);
    priorPage = question.page;
    if (sectioned || dottedBook) continue;
    const printed = printedQuestionNumber(label);
    if (printed) {
      if (printed !== question.number) return null;
      if (i >= declared) printedTail = true;
    } else {
      if (!/写作|作文|翻译|writing|translation/i.test(label) || question.type !== "answer") return null;
      if (i === declared && i === questions.length - 1 && priorPrinted === String(declared) &&
          /写作|作文|writing/i.test(label) && question.page === input.pageCount) printedTail = true;
    }
    priorPrinted = printed;
    const group = splitSharedMaterial(question.stem);
    if (group?.blankMarker && priorBlank?.blankMarker && group.firstNumber === priorBlank.firstNumber &&
        group.text === priorBlank.text && group.blankMarker !== priorBlank.blankMarker) numberedGroup = true;
    priorBlank = group;
  }
  return (sectioned || dottedBook || (numberedGroup && printedTail)) && priorPage === input.pageCount ? questions.length : null;
}
