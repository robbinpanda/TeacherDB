// Store a readable, self-contained stem so old libraries, backups and single-question
// exports still work. The group anchor is the first printed top-level number, not a
// generated row id; grouping is always scoped to the source document.
const header = /^【共用材料·原题([1-9]\d{0,5})起】\n/;
const boundary = "\n【本题】\n";

export function attachSharedMaterial(stem: string, raw: unknown, number: string, choice?: { type: unknown; options: unknown }) {
  if (raw == null) return { stem, incomplete: false };
  const item = typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const text = typeof item.text === "string" ? item.text.trim() : "";
  const first = item.firstNumber;
  // Cloze rows sometimes consist only of the original number and options.
  // Accept that shape only when a literal, unique, numbered blank in the same
  // material anchors this child. Do not use an arbitrary number in prose.
  const marker = typeof item.blankMarker === "string" ? item.blankMarker.trim() : "";
  if (!stem.trim()) {
    const occurrences = marker ? text.split(marker).length - 1 : 0;
    const start = text.indexOf(marker);
    const joinsNumber = /\d/.test(text[start - 1] ?? "") || /\d/.test(text[start + marker.length] ?? "");
    const digits = marker.match(/\d+/g);
    const hasBlank = /[_＿]{2,}|[—–]{2,}/.test(marker);
    const onlyBlankNotation = /^[\d\s_＿—–()（）\[\]【】.、-]+$/.test(marker);
    const options = Array.isArray(choice?.options) ? choice.options : [];
    const keys = options.map(option => typeof option?.key === "string" ? option.key.trim() : "");
    const validChoices = (choice?.type === "single" || choice?.type === "multiple") &&
      options.length >= 2 && options.length <= 20 &&
      keys.every(Boolean) && new Set(keys).size === keys.length &&
      options.every(option => typeof option?.content === "string" && option.content.trim());
    if (!validChoices || marker.length > 60 || occurrences !== 1 || joinsNumber || !hasBlank || !onlyBlankNotation ||
        digits?.length !== 1 || digits[0] !== number ||
        typeof first !== "string" || !/^[1-9]\d{0,5}$/.test(first) || Number(first) > Number(number)) {
      return { stem, incomplete: true };
    }
    stem = "原卷空格：" + marker;
  }
  if (typeof first !== "string" || !/^[1-9]\d{0,5}$/.test(first) ||
      Number(first) > Number(number) || !text || text.includes(boundary.trim()) ||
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
  const blankMarker = child.startsWith("原卷空格：") ? child.slice("原卷空格：".length) : undefined;
  return text.trim() && child.trim() ? { firstNumber: match[1], text, child, blankMarker } : null;
}
