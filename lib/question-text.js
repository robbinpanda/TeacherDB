/**
 * @param {string} stem
 * @param {string} number
 * @param {string} [sourceLabel]
 * @param {number | null} [difficulty]
 */
export function stripLeadingQuestionNumber(stem, number, sourceLabel, difficulty) {
  let cleaned = stem.trimStart();
  if (typeof sourceLabel === "string") {
    const dotted = /(\d+(?:\.\d+)+)\s*$/.exec(sourceLabel.trim());
    if (dotted) {
      const escaped = dotted[1].replaceAll(".", "\\.");
      cleaned = cleaned.replace(new RegExp("^" + escaped + "(?:\\s*[.．、。]?\\s+|\\s*(?=[*★☆]))"), "").trimStart();
    }
  }
  if (/^[1-9]\d*$/.test(number)) {
    cleaned = cleaned.replace(new RegExp("^\\s*" + number + "\\s*(?:[.．](?!\\d)|[、。])\\s*"), "").trimStart();
  }
  if (typeof difficulty === "number" && difficulty >= 1 && difficulty <= 5) {
    cleaned = cleaned.replace(/^(?:[*★☆]{1,5}|(?:\*\s*){1,5})\s+/, "").trimStart();
  }
  return cleaned;
}
