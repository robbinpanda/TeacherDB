import assert from "node:assert/strict";
import test from "node:test";
import { normalizeIsolatedQuestion } from "../lib/question-extraction.ts";
import { splitSharedMaterial } from "../lib/shared-material.ts";
import { materialCountForReview } from "../lib/material-count.ts";
import { needsStructureReview } from "../lib/structure-review.ts";

const candidates = [1, 2, 3].map(n => ({ id: String(n), page: 1, pageWidth: 900, pageHeight: 1200,
  width: 120, height: 180, x: n * 140, y: 200 }));
const image = (id, label = "实验图") => ({ id, kind: "figure", role: "question", label });
const first = { firstNumber: "1", text: "请比较三个时段的树影变化。" };
const ref = { firstNumber: "1" };
function row(number, previous, changes = {}) {
  return normalizeIsolatedQuestion({
    number: String(number), sourceLabel: "甲 " + number, firstLinePage: 1,
    sharedMaterial: number === 1 ? first : ref, type: "answer", stem: "记录影长。",
    assets: [], missingImages: [], expectedImageCount: changes.assets?.length ?? 0,
    unlocatedImages: false, needsHumanReview: false, ...changes,
  }, { pageCount: 3, candidates, allowedTags: [], previous });
}

test("同一组可有起止题不同的共用图，单题图不能向后传，手绘框不能冒充候选图", () => {
  const one = row(1, undefined, { assets: [image("1"), image("2")],
    sharedMaterial: { ...first, figureRanges: [{ id: "1", throughNumber: "3" }] } });
  const two = row(2, one, { assets: [image("3")], sharedMaterial: { ...ref, figureRanges: [{ id: "3", throughNumber: "4" }] } });
  const three = row(3, two);
  const four = row(4, three);
  const five = row(5, four);
  const ids = q => q.assets.map(a => Math.round(a.bbox.x * 9 / 140)).sort();
  assert.deepEqual([one, two, three, four, five].map(ids), [[1, 2], [1, 3], [1, 3], [3], []]);
  assert.ok(![one, two, three, four, five].some(q => needsStructureReview(q.extractionIssues)));
  const moved = structuredClone(one);
  moved.assets[0].bbox.width += 5;
  assert.ok(needsStructureReview(row(2, moved).extractionIssues));
});

test("每张材料图只延续到各自的末题，换组或缺乏证据时停止继承", () => {
  const span = (id, throughNumber) => ({ ...image(id), throughNumber });
  const one = row(1, undefined, { assets: [span("1", "2"), span("2", "3"), span("3", null)] });
  const two = row(2, one), three = row(3, two);
  assert.deepEqual([one, two, three, row(4, three)].map(q => q.assets.length), [3, 2, 1, 0]);
  assert.equal(three.assets[0].bbox.x, one.assets[1].bbox.x);
  assert.equal(row(2, one, { sharedMaterial: { ...first, firstNumber: "2" } }).assets.length, 0);
  for (const changes of [
    { assets: [span("1", "0")] }, { assets: [span("1", 2)] }, { assets: [span("1", "9999")] },
    { assets: [span("1", "2")], sharedMaterial: null },
    { assets: [span("1", "2")], sharedMaterial: { ...first, figureIds: ["1"] } },
    { assets: [{ ...span("1", "2"), label: "选项A" }] },
    { assets: [{ ...span("1", "2"), role: "answer" }] },
    { assets: [span("99", "2")] },
    { assets: [span("1", "2")], sharedMaterial: { ...first, figureRanges: [{ id: "1", throughNumber: "3" }] } },
  ]) {
    const bad = row(1, undefined, changes);
    assert.ok(needsStructureReview(bad.extractionIssues));
    assert.equal(row(2, bad).assets.length, 0);
  }
});

test("混合无效声明、选项图和错题号不传播；材料冲突持续提醒到新组", () => {
  for (const [figureIds, label] of [[["1", "missing"], "实验图"], [["1"], "A. 试管"], [["1"], "A项"]]) {
    const one = row(1, undefined, { sharedMaterial: { ...first, figureIds }, assets: [image("1", label)] });
    const two = row(2, one), three = row(3, two);
    assert.equal(three.assets.length, 0);
    assert.ok([one, two, three].every(q => needsStructureReview(q.extractionIssues)));
    assert.equal(needsStructureReview(row(4, three, { sharedMaterial: { firstNumber: "4", text: first.text } }).extractionIssues), false);
  }
  const start = row(1, undefined, { sharedMaterial: { ...first, figureIds: ["1"] }, assets: [image("1")] });
  for (const change of [{ sourceLabel: "乙 1" }, { sourceLabel: "甲 3" }, { sourceLabel: "乙 2" },
    { sharedMaterial: { ...ref, text: "其他实验" } }]) {
    const bad = row(2, start, change);
    assert.ok(needsStructureReview(bad.extractionIssues));
    assert.equal(bad.assets.length, 0);
    assert.equal(splitSharedMaterial(bad.stem), null);
  }
});

test("短引用只可在同板块、无独立题干且当前印号的空格唯一时恢复，绝不复用上一空", () => {
  for (const [type, options, extra] of [
    ["fill", [], { optionPool: "A. dark B. warm C. hot" }],
    ["fill", [], { openBlank: true }],
    ["single", [{ key: "A", content: "red" }, { key: "B", content: "gold" }], {}],
  ]) {
    const blank = (number, previous, text, override) => row(number, previous, {
      sourceLabel: "Part B (" + (number + 10) + ")", type, options, stem: "",
      sharedMaterial: number === 1 ? { ...ref, text, blankMarker: "(11) __", ...extra } : ref, ...override,
    });
    const text = "It is (11) __ and (12) __ or (13) __ today.";
    const one = blank(1, undefined, text);
    const two = blank(2, one);
    const three = blank(3, two);
    assert.equal(splitSharedMaterial(two.stem)?.blankMarker, "(12) __");
    assert.equal(splitSharedMaterial(three.stem)?.blankMarker, "(13) __");
    for (const failure of [
      blank(2, one, null, { sharedMaterial: { ...ref, blankMarker: "(11) __" } }),
      blank(2, one, null, { sourceLabel: "Part A (12)" }),
      blank(2, blank(1, undefined, text + " Again __12__.")),
      blank(2, blank(1, undefined, text.replace("(12)", "(112)"))),
      blank(2, blank(1, undefined, text.replace("(12)", "(13) __ or (12)"))),
    ]) {
      assert.equal(failure.stem, "");
      assert.equal(failure.needsHumanReview, true);
    }
  }
});

test("初报偏大时，只有独立 PDF 逐题印号、页码和完整分节均一致才可交教师核对", () => {
  const a = row(1), b = row(2, a);
  const c = row(3, b, { sourceLabel: "乙 1", firstLinePage: 2, sharedMaterial: { firstNumber: "3", text: "比较温度。" } });
  const d = row(4, c, { sourceLabel: "乙 2", firstLinePage: 2, sharedMaterial: { firstNumber: "3" } });
  const sectionInventory = ["1", "2", "1", "2"].map((printed, i) => ({ printed, page: i < 2 ? 1 : 2 }));
  const run = changes => materialCountForReview({ questions: [a, b, c, d], sectionInventory, declared: 6, done: true, interrupted: false, pageCount: 2, ...changes });
  assert.equal(run(), 4);
  for (const change of [{ done: false }, { interrupted: true }, { sectionInventory: undefined }, { inventory: 6 },
    { sectionInventory: sectionInventory.slice(0, 3) }, { sectionInventory: sectionInventory.map(x => ({ ...x, printed: "1" })) },
    { sectionInventory: sectionInventory.map(x => ({ ...x, page: 2 })) },
    { declared: 3, questions: [a, b, c, d].map(q => ({ ...q, stem: q.stem.replace(/原题\d+起/, "原题" + q.number + "起") })) },
  ]) assert.equal(run(change), null);
});
