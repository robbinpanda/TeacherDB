import test from "node:test";
import assert from "node:assert/strict";
import { relatedFigures, toggleFigure } from "../lib/review-figures.ts";

const chart = (id, label, y = 20) => ({
  id, label, role: "question", page: 2, kind: "graph", bbox: { x: 5, y, width: 75, height: 20 },
  sourceKey: "original", cropKey: "old-copy", url: "/file/old-copy",
});
const item = (n, assets, origin = "original") => ({
  number: String(n), id: "item" + n, source: { documentId: "same", origin }, assets,
  stem: "【共用材料·原题1起】\n在三次试验中记录观察结果。\n【本题】\n第" + n + "次观察到什么？",
});
const pages = new Set([1, 2]);

test("同组跨页题图按框合并、可独立增删，重裁剪时不沿用其他题目的地址和编号", () => {
  const one = item(1, [chart("a", "实验图"), chart("b", "折线图", 5)]);
  const two = item(2, [chart("c", "图1")]);
  const three = item(3, []);
  const rows = relatedFigures(three, [one, two, three], pages);
  assert.deepEqual(rows.map(row => row.numbers), [["1"], ["1", "2"]]);
  const added = toggleFigure(three.assets, rows[1]);
  assert.equal(added.length, 1);
  assert.notEqual(added[0].id, "a");
  assert.deepEqual(added[0].bbox, one.assets[0].bbox);
  assert.notEqual(added[0].bbox, one.assets[0].bbox);
  for (const key of ["sourceKey", "cropKey", "url"]) assert.ok(!(key in added[0]));
  assert.deepEqual(toggleFigure(added, rows[1]), added);
  three.assets = added;
  const after = relatedFigures(three, [one, two, three], pages);
  assert.equal(after[1].selectedId, added[0].id);
  assert.deepEqual(toggleFigure(added, after[1]), []);
  assert.equal(one.assets[0].cropKey, "old-copy");
  assert.equal(two.assets.length, 1);
});

test("不从其他原卷、同卷不同组、答案、选项、合成页面或缺页中借图", () => {
  const one = item(1, []);
  const other = item(2, [chart("a", "图1")]);
  for (const excluded of [
    { ...other, source: { ...other.source, sourceRemoved: true } },
    { ...other, source: { ...other.source, documentId: "other" } },
    { ...other, stem: other.stem.replace("1起", "2起") },
    { ...other, stem: other.stem.replace("三次", "六次") },
    item(2, other.assets, "imported"), item(2, other.assets, "generated"),
    item(2, [chart("b", "选项A"), chart("c", "A. 上升"), chart("d", "答案图"), chart("e", "表格", 110)]),
  ]) assert.deepEqual(relatedFigures(one, [one, excluded], pages), []);
  assert.deepEqual(relatedFigures(one, [one, other], new Set([1])), []);
  const solution = item(3, [{ ...chart("answer", "图1"), role: "answer" }]);
  assert.deepEqual(relatedFigures(one, [one, other, solution], pages), []);
  const mixed = item(3, [chart("answer", "【共用图】选项Ａ")]);
  assert.deepEqual(relatedFigures(one, [one, other, mixed], pages), []);
  const full = Array.from({ length: 32 }, (_, i) => chart("b" + i, "本题插图", 30 + i));
  const row = relatedFigures(one, [one, other], pages)[0];
  assert.equal(toggleFigure(full, row), full);
});
