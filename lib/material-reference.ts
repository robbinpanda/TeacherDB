import { extendMaterial, materialLayers } from "./material-supplement.ts";
import { consecutiveBlank, materialAnchorNumber, printedQuestionNumber, printedSection, readMaterial, splitSharedMaterial } from "./shared-material.ts";
import type { Question } from "./types";

type Prior = Pick<Question, "number" | "stem" | "extractionIssues" | "sourceLabel">;

/** An omitted heading is common. Two explicit headings or question numbers
 * that disagree, however, must never carry a short cross-question reference. */
function printedSuccessor(previous: unknown, next: unknown) {
  const before = printedQuestionNumber(previous), after = printedQuestionNumber(next);
  if (before && after && Number(after) !== Number(before) + 1) return false;
  const title = (label: unknown, printed?: string) => typeof label === "string"
    ? (printed ? printedSection(label) : label).normalize("NFKC").replace(/\s+/g, "") : "";
  const left = title(previous, before), right = title(next, after);
  return !left || !right || left === right;
}

/** A reading section can give one instruction for passages A, B and C.
 * Transfer only that literal preamble, with proof of both passage order and
 * section identity. The previous article, options and figures stay behind. */
function readingDirections(text: string, prior: string, label: unknown, previous: unknown) {
  const section = printedSection(label);
  if (!/\bsection\s+[a-z]\b/i.test(section) || section !== printedSection(previous) ||
      !printedSuccessor(previous, label) || /\bDirections?\s*[:：]/i.test(text)) return "";
  const next = text.match(/^\(([B-Z])\)[ \t]*\r?\n/);
  const source = prior.match(/^((?:Section\s+[A-Z][ \t]*\r?\n)?Directions?\s*[:：][\s\S]{1,1000}?)\s*\n\(([A-Z])\)[ \t]*\r?\n/i);
  if (!source || !next || source[2].charCodeAt(0) + 1 !== next[1].charCodeAt(0) ||
      !/\bpassages\b/i.test(source[1]) || /\n\s*\([A-Z]\)/.test(source[1])) return "";
  const ownTitle = source[1].match(/^Section\s+[A-Z]\b/i);
  if (ownTitle && !section.toLowerCase().endsWith(ownTitle[0].toLowerCase())) return "";
  return source[1].trimEnd() + "\n\n";
}

/** A short reference is valid only inside the same contiguous run of questions.
 * The caller supplies a single document's immediately preceding item, including on resume.
 * Never inherit prompts, answers, blank numbers or labels from the previous item. */
export function resolveMaterial(raw: unknown, number: string, prior?: Prior, sourceLabel?: unknown, onConflict?: () => void) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const ref = raw as Record<string, unknown>;
  const group = prior && Number(prior.number) + 1 === Number(number) &&
    !prior.extractionIssues?.some(issue => issue.field?.startsWith("sharedMaterial")) ? splitSharedMaterial(prior.stem) : null;
  const anchor = materialAnchorNumber(ref.firstNumber, number, printedQuestionNumber(sourceLabel));
  const inherit = group && group.firstNumber === anchor && prior;
  if (inherit && !printedSuccessor(prior.sourceLabel, sourceLabel)) return { ...ref, firstNumber: null };
  const [previousText, previousPool, extra] = inherit ? group.text.split("\n【共用选项】\n") : [];
  const { base, supplement } = materialLayers(previousText ?? "");
  const compact = ref.text === undefined && (ref.optionPool === undefined || ref.optionPool === previousPool);
  if (compact && (!inherit || extra !== undefined)) return raw;
  if (!compact && typeof ref.text !== "string") return raw;
  let optionPool = compact ? previousPool : ref.optionPool;
  let text = compact ? base : String(ref.text).trim();
  if (inherit && !compact) {
    // A member may repeat the full printed exercise, including the pool.
    // Compare both parts with its anchor before accepting a fresh copy.
    const supplied = readMaterial(text, ref.optionPool === undefined ? previousPool : ref.optionPool);
    if (supplied.invalid || supplied.pool !== (previousPool ?? "")) return { ...ref, firstNumber: null };
    text = supplied.passage;
    optionPool = previousPool;
  }
  if (group && !inherit && anchor === number && !ref.blankMarker && !optionPool && !group.blankMarker) {
    text = readingDirections(text, group.text, sourceLabel, prior?.sourceLabel) + text;
  }
  if (inherit && text !== base && text !== previousText) return { ...ref, firstNumber: null };
  if (inherit && prior.extractionIssues?.some(issue => issue.field === "context.supplement")) onConflict?.();
  const active = inherit && supplement && Number(supplement.first) < Number(number) &&
    Number(number) <= Number(supplement.last);
  if (ref.supplement != null) {
    const extended = !active && !optionPool && !ref.blankMarker && extendMaterial(text, number, ref.supplement);
    if (!extended) onConflict?.();
    else text = extended;
  }
  if (active && text === base && !optionPool && !ref.blankMarker) text = previousText;
  if (!inherit || !prior || !group) return { ...ref, text, ...(optionPool ? { optionPool } : {}) };
  // A leading declaration can describe a complete grammar exercise. Only
  // propagate it for consecutive printed blanks under the same explicit title.
  const before = printedQuestionNumber(prior.sourceLabel), next = printedQuestionNumber(sourceLabel);
  const sameExercise = before && next && printedSection(sourceLabel) &&
    printedSection(sourceLabel) === printedSection(prior.sourceLabel) && Number(next) === Number(before) + 1;
  const inheritOpen = group.openBlank && ref.openBlank === undefined && !optionPool && sameExercise;
  const blank = sameExercise && group.blankMarker && ref.blankMarker === undefined && before && next
    ? consecutiveBlank(text, group.blankMarker, before, next) : "";
  return { ...ref, text, ...(optionPool ? { optionPool } : {}), ...(inheritOpen ? { openBlank: true } : {}),
    ...(blank ? { blankMarker: blank } : {}) };
}
