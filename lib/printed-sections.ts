export type PrintedSectionInventory = Array<{ printed: string; page: number }>;

type Row = { page: number; text: string; x?: number };
const ordinals = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
const instructionsTitle = /^(?:特别提示|考生注意|注意事项|答题说明|考试须知)/;
const answerTitle = /^(?:参考答案|答案(?:及|与|和|解析|要点|[:：]|$)|试题解析|解析(?:[:：]|$)|评分(?:标准|要点|细则)|答题纸|答题卡)/;

/** Latin digits and CJK punctuation can round to adjacent baselines. Reassemble
 * this page's rows for label evidence only, without changing the strict text pass. */
export function printedPageRows(page: number, lines: Array<[number, Array<{ x: number; text: string }>]>) {
  const rows: Row[] = [];
  for (let i = 0; i < lines.length; i++) {
    const [y, current] = lines[i];
    const next = lines[i + 1];
    const fragments = current.slice();
    if (next && y - next[0] === 1) {
      fragments.push(...next[1]);
      i++;
    }
    fragments.sort((a, b) => a.x - b.x);
    rows.push({ page, text: fragments.map(part => part.text).join(""), x: fragments.find(part => part.text.trim())?.x });
  }
  return rows;
}

/**
 * Secondary evidence for papers that restart at 1 under each printed title.
 * Do not infer headings from a reset, or infer the total from a partial text layer.
 */
export function collectPrintedSections(rows: readonly Row[], pageCount: number): PrintedSectionInventory | undefined {
  const result: PrintedSectionInventory = [];
  const pages = new Set<number>();
  let section = 0, local = 0, lastPage = 0;
  let left: number | undefined;
  let instructions = false;
  for (const row of rows) {
    if (!Number.isInteger(row.page) || row.page < 1 || row.page < lastPage || row.page > pageCount) return;
    lastPage = row.page;
    const text = row.text.trim().replace(/[０-９]/g, d => String(d.charCodeAt(0) - 0xff10));
    if (!text) continue;
    if (text.includes("\uFFFD")) return;
    const compact = text.replace(/\s/g, "");
    if (answerTitle.test(compact)) return;
    if (!section && instructionsTitle.test(compact)) instructions = true;
    const heading = text.match(/^(?:第\s*([一二三四五六七八九十]+)\s*(?:部分|大题)|([一二三四五六七八九十]+)(?:\s*[、.．]|\s+))\s*(.*)$/);
    if (heading) {
      if ((heading[1] ?? heading[2]) !== ordinals[section] || (section && local < 2)) return;
      const title = heading[3].replace(/\s/g, "");
      if (!/[a-zA-Z\u4e00-\u9fff]/.test(title) || answerTitle.test(title) || instructionsTitle.test(title)) return;
      section++;
      local = 0;
      continue;
    }
    // Decimal data like 0.1000 are common inside chemistry and physics stems.
    if (/^\d+\.\d/.test(text)) continue;
    const item = text.match(/^(\d+)\s*[.．、]\s*(.*)$/);
    if (!item) continue;
    if (!section) {
      if (instructions) continue;
      return;
    }
    if (item[1] !== String(local + 1) || !/[a-zA-Z\u4e00-\u9fff=？?]/.test(item[2]) || /^[A-D\s、,，]+$/i.test(item[2])) return;
    if (row.x !== undefined) {
      left ??= row.x;
      if (!Number.isFinite(row.x) || Math.abs(row.x - left) > 16) return;
    }
    local++;
    pages.add(row.page);
    result.push({ printed: item[1], page: row.page });
  }
  if (section < 2 || local < 2 || pages.size !== pageCount) return;
  return result;
}
