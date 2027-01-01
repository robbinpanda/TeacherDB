// Store a readable, self-contained stem so old libraries, backups and single-question
// exports still work. The anchor is the first document-local sequence number;
// printed blank numbers are stored separately and can restart in each section.
const header = /^【共用材料·原题([1-9]\d{0,5})起】\n/;
const boundary = "\n【本题】\n";
const poolBoundary = "\n【共用选项】\n";
const blankPrefix = "原卷空格：";
const openPrefix = "原卷空格（无选项）：";
type Choice = { type: unknown; options: unknown; sourceLabel?: unknown };

function printedLabel(sourceLabel: unknown) {
  if (typeof sourceLabel !== "string") return;
  // Split before removing spaces. In "Unit 2 1", the unit does not belong
  // to the printed question number. Leave the actual title untouched.
  const digits = sourceLabel.replace(/[０-９]/g, value => value.normalize("NFKC"));
  const match = /(?<!\d)([1-9]\d{0,5})(?:\s*[)）]?\s*题)?[.．、)）\s]*$/.exec(digits);
  if (!match) return;
  const section = sourceLabel.slice(0, match.index).trimEnd().replace(/(?:第\s*)?[(（]$|第$/, "").trim();
  return { number: match[1], section };
}

export function printedQuestionNumber(sourceLabel: unknown): string | undefined {
  return printedLabel(sourceLabel)?.number;
}

/** Stable title for sections whose local numbering restarts at one. */
export function printedSection(label: unknown) {
  return printedLabel(label)?.section ?? "";
}

// An excerpt may start at printed question 21 while the local sequence starts
// at 1. Translate only anchors that cannot be a preceding local sequence.
export function materialAnchorNumber(first: unknown, number: string, printed?: string) {
  return typeof first === "string" && /^[1-9]\d{0,5}$/.test(first) && printed && Number(first) > Number(number)
    ? String(Number(number) - (Number(printed) - Number(first))) : first;
}

function validPool(pool: string) {
  // Record labels first. Consuming the first character of each word here would
  // mistake "A. B. left" for a complete first option. In PDF text a missing
  // space before a label is common, but "USA." is not an option marker.
  const labels = [...pool.matchAll(/([A-Z])[.．、)）]/g)].filter(match => {
    const before = pool[match.index - 1];
    const after = pool[match.index + 2];
    return !before || /\s/.test(before) || (/[a-z]/.test(before) && (!after || /\s/.test(after)));
  });
  if (labels.length < 2 || labels.length > 26) return false;
  const heading = pool.slice(0, labels[0].index).trim();
  if (heading && !/^(?:word bank|options|choices|词库|备选词|备选项|共用选项)[：:]?$/i.test(heading)) return false;
  return labels.every((label, i) => label[1] === String.fromCharCode(65 + i) &&
    /[\p{L}\p{N}]/u.test(pool.slice(label.index + label[0].length, labels[i + 1]?.index)));
}

export function readMaterial(source: string, external: unknown) {
  // The persisted text includes its labelled pool, so re-reading a saved item
  // must not append that pool a second time or count it as a possible blank.
  const [body, embedded, extra] = source.split(poolBoundary);
  const declared = typeof external === "string" ? external.trim() : "";
  const pool = embedded?.trim() ?? declared;
  const passage = declared && embedded === undefined ? body.replace(declared, "").trim() : body.trim();
  const invalid = extra !== undefined || (!!declared && embedded !== undefined && declared !== pool) ||
    (external != null && typeof external !== "string") ||
    (embedded !== undefined && !pool) || (!!pool && (!validPool(pool) || passage.includes(pool)));
  return { passage, pool, invalid, text: pool ? passage + poolBoundary + pool : passage };
}

function uniqueBlank(passage: string, marker: string, printed: string) {
  if (!marker || marker.length > 60 || !/^[\d\s_＿—–()（）\[\]【】.、-]+$/.test(marker) ||
      !/[_＿]{2,}|[—–]{2,}/.test(marker)) return false;
  const digits = marker.match(/\d+/g);
  const start = passage.indexOf(marker);
  if (digits?.length !== 1 || digits[0] !== printed || start < 0 || passage.indexOf(marker, start + 1) >= 0 ||
      /\d/.test(passage[start - 1] ?? "") || /\d/.test(passage[start + marker.length] ?? "")) return false;
  // A second blank bearing the same number can have a different underline
  // length or bracket style. Plain mentions of the number are harmless.
  const target = start + marker.search(/\d/);
  for (const match of passage.matchAll(/\d+/g)) {
    if (match.index === target || match[0] !== printed) continue;
    const end = match.index + printed.length;
    if (/(?:[_＿]{2}|[—–]{2})[\s(（【\[]*$/.test(passage.slice(Math.max(0, match.index - 12), match.index)) ||
        /^[\s)）】\].、]*(?:[_＿]{2}|[—–]{2})/.test(passage.slice(end, end + 12))) return false;
  }
  return true;
}

/** A compact continuation sometimes omits blankMarker. Only continue an
 * already anchored exercise when the next printed number has exactly one
 * matching blank in the same literal text. The option pool is never searched. */
export function consecutiveBlank(passage: string, previous: string, before: string, next: string) {
  if (Number(before) + 1 !== Number(next) || !uniqueBlank(passage, previous, before)) return "";
  const start = passage.indexOf(previous) + previous.length;
  const remainder = passage.slice(start);
  const match = /(?:[_＿]{2,}|[—–]{2,})[ \t]*[(（【\[]?\d{1,6}[)）】\]]?(?:[ \t]*(?:[_＿]{2,}|[—–]{2,}))?|[(（【\[]?\d{1,6}[)）】\].、]?[ \t]*(?:[_＿]{2,}|[—–]{2,})/.exec(remainder);
  if (!match || /[_＿]{2,}|[—–]{2,}/.test(remainder.slice(0, match.index))) return "";
  return uniqueBlank(passage, match[0], next) ? match[0] : "";
}

// A model may quote a few words on either side of the blank. Accept that only
// when the whole quote occurs literally and the blank itself is unambiguous.
// Keep the hint words in the passage, never in the child's identifier.
function verifiedMarker(passage: string, value: unknown, printed: string) {
  const quote = typeof value === "string" ? value.trim() : "";
  if (!quote || quote.length > 100 || !passage.includes(quote)) return "";
  if (uniqueBlank(passage, quote, printed)) return quote;
  const matches = [...quote.matchAll(/(?:[_＿]{2,}|[—–]{2,})\s*[(（【\[]?\d{1,6}[)）】\]]?(?:\s*(?:[_＿]{2,}|[—–]{2,}))?|[(（【\[]?\d{1,6}[)）】\].、]?\s*(?:[_＿]{2,}|[—–]{2,})/g)];
  if (matches.length !== 1 || !uniqueBlank(passage, matches[0][0], printed)) return "";
  const context = quote.replace(matches[0][0], "");
  if (/\d(?![\d%％])|[_＿]{2}|[—–]{2}/.test(context)) return "";
  return matches[0][0];
}

export function attachSharedMaterial(stem: string, raw: unknown, number: string, choice?: Choice) {
  if (raw == null) return { stem, incomplete: false };
  const item = typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const source = typeof item.text === "string" ? item.text.trim() : "";
  const { passage, pool, invalid, text } = readMaterial(source, item.optionPool);
  const printed = printedQuestionNumber(choice?.sourceLabel);
  const original = printed ?? number;
  const first = materialAnchorNumber(item.firstNumber, number, printed);
  // Cloze rows sometimes consist only of the original number and options.
  // Accept that shape only when a literal, unique, numbered blank in the same
  // material anchors this child. Do not use an arbitrary number in prose.
  const marker = verifiedMarker(passage, item.blankMarker, original);
  const open = item.openBlank === true;
  if (stem.trim() && (open || (item.blankMarker && !marker))) {
    return { stem: [text, stem].filter(Boolean).join("\n\n"), incomplete: true };
  }
  if (!stem.trim()) {
    const options = Array.isArray(choice?.options) ? choice.options : [];
    const keys = options.map(option => typeof option?.key === "string" ? option.key.trim() : "");
    const validChoices = (choice?.type === "single" || choice?.type === "multiple") &&
      options.length >= 2 && options.length <= 20 &&
      keys.every(Boolean) && new Set(keys).size === keys.length &&
      options.every(option => typeof option?.content === "string" && option.content.trim());
    const noChoices = choice?.options === undefined || (Array.isArray(choice.options) && !options.length);
    const usesPool = (choice?.type === "fill" || choice?.type === "single") && noChoices;
    const validOpen = choice?.type === "fill" && noChoices && !pool && item.optionPool == null;
    const validFormat = open ? validOpen : pool ? usesPool : validChoices;
    if (invalid || !validFormat || !marker ||
        typeof first !== "string" || !/^[1-9]\d{0,5}$/.test(first) || Number(first) > Number(number)) {
      return { stem, incomplete: true };
    }
    stem = (open ? openPrefix : blankPrefix) + marker;
  }
  if (typeof first !== "string" || !/^[1-9]\d{0,5}$/.test(first) ||
      Number(first) > Number(number) || invalid || !passage || text.includes(boundary.trim()) ||
      text.length + stem.length + 40 > 50_000) {
    // Keep readable evidence (including the child prompt), but don't invent an
    // anchor or treat this as a confirmed group.
    return { stem: [text, stem].filter(Boolean).join("\n\n"), incomplete: true };
  }
  return { stem: `【共用材料·原题${first}起】\n${text}${boundary}${stem}`, incomplete: false };
}

export function splitSharedMaterial(stem: string) {
  const match = header.exec(stem);
  const end = match ? stem.indexOf(boundary, match[0].length) : -1;
  if (!match || end < 0) return null;
  const text = stem.slice(match[0].length, end);
  const child = stem.slice(end + boundary.length);
  const openBlank = child.startsWith(openPrefix);
  const prefix = openBlank ? openPrefix : blankPrefix;
  const blankMarker = child.startsWith(prefix) ? child.slice(prefix.length) : undefined;
  const optionPool = text.split(poolBoundary)[1];
  return text.trim() && child.trim() ? {
    firstNumber: match[1], text, child, blankMarker,
    ...(optionPool ? { optionPool } : {}), ...(openBlank ? { openBlank: true } : {}),
  } : null;
}

/** A corrected crop may update the answer but cannot move a blank to another
 * position or replace a saved pool with the options of a neighbouring item. */
export function restoreSharedMaterial(
  stem: string, saved: ReturnType<typeof splitSharedMaterial>,
  question: { number: string; type: string; sourceLabel?: string | null },
  result: Record<string, unknown>,
) {
  // Section A and B can both have a printed "1". Check the complete identity
  // before attaching any text, including ordinary questions and non-blank children.
  const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, "");
  const source = question.sourceLabel ?? "";
  if (result.number != null && (typeof result.number !== "string" && typeof result.number !== "number"
    || String(result.number) !== question.number)) return null;
  if (result.sourceLabel != null && (typeof result.sourceLabel !== "string" ||
      normalize(result.sourceLabel) !== normalize(source) || printedQuestionNumber(result.sourceLabel) !== printedQuestionNumber(source))) return null;
  const shared = result.sharedMaterial as Record<string, unknown> | undefined;
  if (saved) {
    if (shared != null && (typeof shared !== "object" || Array.isArray(shared))) return null;
    if (shared?.firstNumber != null && materialAnchorNumber(shared.firstNumber, question.number, printedQuestionNumber(source)) !== saved.firstNumber) return null;
    if ([result.optionPool, shared?.optionPool].some(value => value != null && value !== saved.optionPool)) return null;
    if (shared?.text != null) {
      if (typeof shared.text !== "string") return null;
      const supplied = readMaterial(shared.text.trim(), saved.optionPool);
      if (supplied.invalid || supplied.text !== saved.text) return null;
    }
    if (shared?.openBlank != null && shared.openBlank !== Boolean(saved.openBlank)) return null;
    if (!saved.blankMarker && (result.blankMarker != null || shared?.blankMarker != null)) return null;
  }
  if (saved?.blankMarker !== undefined) {
    if (stem || !saved.blankMarker || (question.type === "fill" && !saved.optionPool && !saved.openBlank)) return null;
    const printed = printedQuestionNumber(source) ?? question.number;
    if ([result.blankMarker, shared?.blankMarker].some(value => value != null && verifiedMarker(saved.text.split(poolBoundary)[0], value, printed) !== saved.blankMarker)) return null;
  }
  const material = attachSharedMaterial(stem, saved, question.number, {
    type: result.type, options: result.options, sourceLabel: source,
  });
  if (!stem && (!saved?.blankMarker || material.incomplete || !material.stem)) return null;
  return material;
}
