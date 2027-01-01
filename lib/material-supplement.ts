// The source document may add conditions halfway through a long context.
// Keep a readable copy with each dependent question. The range uses internal
// consecutive numbers, never a section-local printed number.
const marker = /\n【补充材料·卷内([1-9]\d{0,5})至([1-9]\d{0,5})】\n/;

export function materialLayers(text: string) {
  const match = marker.exec(text);
  if (match && match.index && Number(match[1]) <= Number(match[2])) {
    const detail = text.slice(match.index + match[0].length);
    if (detail.trim() && !marker.test(detail)) return {
      base: text.slice(0, match.index),
      supplement: { first: match[1], last: match[2], text: detail },
    };
  }
  return { base: text };
}

export function extendMaterial(base: string, number: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { throughNumber, text } = value as Record<string, unknown>;
  if (typeof throughNumber !== "string" || !/^[1-9]\d{0,5}$/.test(throughNumber) ||
      Number(throughNumber) < Number(number) || Number(throughNumber) > 999 ||
      !base.trim() || typeof text !== "string" || !text.trim() || base.includes(text.trim()) ||
      /【(?:本题|补充材料·卷内|共用材料·原题|共用选项)/.test(text) || marker.test(base)) return null;
  return base + "\n【补充材料·卷内" + number + "至" + throughNumber + "】\n" + text.trim();
}

export function visibleMaterial(text: string, preceding?: string) {
  const { base, supplement } = materialLayers(text);
  if (text === preceding) return "";
  if (!supplement && preceding && materialLayers(preceding).supplement && materialLayers(preceding).base === base) {
    return "【以下各题只使用原共用材料】";
  }
  return [preceding && materialLayers(preceding).base === base ? "" : base,
    supplement && "【补充材料】\n" + supplement.text].filter(Boolean).join("\n");
}
