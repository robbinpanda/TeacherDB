import { paperFigureCaption } from "./material-groups.ts";
import type { PaperSettings } from "./paper-templates.ts";
import type { Question, QuestionAsset } from "./types.ts";

export type PaperFigure = { asset: QuestionAsset; caption: string; compact: boolean };
type Option = NonNullable<Question["options"]>[number] & { picture?: PaperFigure };

const keyOf = (key: string) => key.normalize("NFKC").trim().replace(/[.、]$/, "").toUpperCase();

// A label can contain the solution or refer to several options. Accept only
// complete, unambiguous option identifiers. Never infer a key from crop order.
function labelKey(label: string) {
  const match = /^(?:选项([A-Z0-9])|([A-Z0-9])选项)(?:图|图片)?$/.exec(label.normalize("NFKC").replace(/\s+/g, "").toUpperCase());
  return match?.[1] ?? match?.[2];
}

function figureNumber(label: string) {
  // Retain a reference such as 图7乙, but never expose free-form model descriptions.
  return /^(?:图|表)\s*(?:\d{1,4}(?:-\d{1,3})?[甲乙丙丁戊己庚辛壬癸]?|[甲乙丙丁戊己庚辛壬癸])(?:\([a-fA-F甲乙丙丁]\))?(?=$|[\s:、,])/
    .exec(label.normalize("NFKC").trim())?.[0];
}

function materialCaption(label: string) {
  const match = /^【(共用图|补充图|材料图·卷内至[1-9]\d{0,2})】\s*(.*)/.exec(label);
  if (!match) return;
  const reference = figureNumber(match[2]);
  return match[1].split("·")[0] + (reference ? "（" + reference + "）" : "");
}

/** Shared by the browser and DOCX after passage-level crop deduplication. */
export function planPaperFigures(question: Pick<Question, "options">, assets: QuestionAsset[], number: string,
  settings: Pick<PaperSettings, "style" | "assetLayouts">, available: (asset: QuestionAsset) => boolean) {
  const { style, assetLayouts } = settings;
  const options: Option[] = (question.options ?? []).map(({ key, content }) => ({ key, content }));
  const seen = new Set<string>();
  let missing = false;
  const entries = assets.flatMap(asset => {
    if (asset.role !== "question" || seen.has(asset.id)) return [];
    if (!available(asset)) { missing = true; return []; }
    seen.add(asset.id);
    const layout = assetLayouts[asset.id];
    const custom = !!layout?.caption && !/^第 \d+ 题的图片$/.test(layout.caption);
    const manual = !!layout && !!(custom || layout.x || layout.y || layout.scale !== 100 || layout.placement !== "after-stem");
    const key = labelKey(asset.label || "");
    const matches = key ? options.filter(option => keyOf(option.key) === key) : [];
    return [{ asset, layout, manual, custom, option: matches.length === 1 ? matches[0] : undefined }];
  });
  const standalone = entries.filter(({ asset, option, manual }) => {
    if (!option || manual || entries.filter(entry => entry.option === option).length !== 1) return true;
    option.picture = { asset, caption: "第 " + number + " 题选项 " + option.key, compact: true };
    if (option.content.trim() === "见选项图") option.content = "";
    return false;
  });

  const pageWidth = style.pageSize === "A3" ? [297, 420] : [210, 297];
  const width = ((pageWidth[style.orientation === "landscape" ? 1 : 0] - style.marginLeft - style.marginRight
    - (style.columns === 2 ? 10 : 0)) / style.columns - style.questionIndent) * 96 / 25.4;
  const before: PaperFigure[][] = [], after: PaperFigure[][] = [];
  standalone.forEach(({ asset, layout, manual, custom, option }, index) => {
    const compact = !manual && standalone.length > 1;
    const material = materialCaption(asset.label || "");
    let caption = paperFigureCaption(layout?.caption, number);
    if (option) caption = "第 " + number + " 题选项 " + option.key + (custom ? " · " + caption : "");
    else if (!custom && (material || compact)) {
      caption = "第 " + number + " 题 · " + (material ?? figureNumber(asset.label || "") ?? "配图 " + (index + 1));
    }
    const figure = { asset, caption, compact };
    const rows = layout?.placement === "before-answer" ? after : before;
    const small = (item: PaperFigure) => item.compact && item.asset.kind !== "table"
      && (item.asset.width ?? 0) <= Math.min(360, width * 0.85);
    const last = rows.at(-1);
    if (last?.length === 1 && width >= 235 && small(last[0]) && small(figure)) last.push(figure);
    else rows.push([figure]);
  });

  const optionRows: Option[][] = [];
  if (options.some(option => option.picture)) {
    const short = options.every(o => o.content.length <= 22 && !/\n|\$\$/.test(o.content));
    const tiny = options.every(o => o.content.length <= 6 && (!o.picture || (o.picture.asset.width ?? Infinity) <= width / 4 - 20));
    const wide = options.some(o => o.picture && (o.picture.asset.width ?? 0) > width * 0.85);
    const columns = !short || wide || width < 235 || style.optionColumns === 1 ? 1
      : style.optionColumns === 4 && width >= 520 && tiny ? 4 : 2;
    for (let i = 0; i < options.length; i += columns) optionRows.push(options.slice(i, i + columns));
  }
  return { before, after, optionRows, missing, width };
}
