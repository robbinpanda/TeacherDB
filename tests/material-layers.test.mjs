import assert from "node:assert/strict";
import test from "node:test";
import { normalizeIsolatedQuestion } from "../lib/question-extraction.ts";
import { materialDisplay, materialGroups, sectionQuestionAssets } from "../lib/material-groups.ts";
import { restoreSharedMaterial, splitSharedMaterial } from "../lib/shared-material.ts";
import { materialCountForReview } from "../lib/material-count.ts";
import { selectedParts } from "../lib/question-parts.ts";
import { needsStructureReview } from "../lib/structure-review.ts";

const candidates = Array.from({ length: 6 }, (_, i) => ({
  id: "c" + i, page: 1 + Math.floor(i / 2), pageWidth: 800, pageHeight: 1100,
  x: 40, y: i % 2 ? 520 : 100, width: 250, height: 130,
}));
const fig = (n, label = "图" + n, role = "question") => ({ id: "c" + n, label, role, kind: "figure" });
const first = { firstNumber: "1", text: "同一片林地的两次调查结果如下图。", figureIds: ["c0"] };
const ref = { firstNumber: "1" };
const extra = { throughNumber: "3", text: "第二次调查增加一个取样点。", figureIds: ["c2"] };
function q(n, previous, changes = {}, sources = candidates) {
  const row = normalizeIsolatedQuestion({
    number: String(n), sourceLabel: "一、林地调查 " + n, stem: "描述你的发现。", type: "answer",
    sharedMaterial: n === 1 ? first : ref, firstLinePage: Math.min(n, 3),
    assets: [], expectedImageCount: changes.assets?.length ?? 0, missingImages: [],
    needsHumanReview: false, unlocatedImages: false, ...changes,
  }, { previous, subject: "生物", pageCount: 3, candidates: sources, allowedTags: ["任务·识图"] });
  return { ...row, source: { documentId: "forest", origin: "original" } };
}
const start = () => q(1, undefined, { assets: [fig(0), fig(1, "选项B"), fig(3, "答案图", "answer")] });
const extend = one => q(2, one, { sharedMaterial: { ...ref, supplement: extra }, assets: [fig(2)] });

test("单独抽取跨页小问时保留大背景、适用条件和两层图，绝不继承选项图或解析图", () => {
  const one = start();
  one.assets[0].cropKey = "owned-by-q1";
  const two = extend(one);
  const three = q(3, JSON.parse(JSON.stringify(two)), {
    stem: "（1）指出位置。\n（2）解释差异。",
    parts: [{ key: "1", type: "answer", tags: [] }, { key: "2", type: "answer", tags: ["任务·识图"] }],
    assets: [fig(0), fig(4)],
  });
  const four = q(4, three);
  for (const row of [one, two, three, four]) {
    assert.equal(needsStructureReview(row.extractionIssues), false);
    assert.ok(row.stem.includes(first.text));
  }
  assert.equal(two.assets[0].cropKey, undefined);
  assert.notEqual(two.assets[0].id, one.assets[0].id);
  assert.deepEqual(three.assets.map(a => a.page).sort(), [1, 2, 3]);
  assert.deepEqual(four.assets.map(a => a.page), [1]);
  assert.equal(four.stem.includes(extra.text), false);
  const picked = selectedParts(three, ["2"]);
  assert.equal(picked.warning, undefined);
  assert.ok(picked.question.stem.includes(first.text) && picked.question.stem.includes(extra.text));
  assert.equal(picked.question.stem.includes("指出位置"), false);
  assert.equal(picked.question.assets.length, 3);
  assert.deepEqual(picked.question.tags, ["任务·识图"]);
  assert.deepEqual(materialGroups([four, three, one, two]).map(group => group.map(item => item.number)), [["1", "2", "3", "4"]]);
  assert.equal(materialDisplay(two, one).passage, "【补充材料】\n" + extra.text);
  assert.equal(materialDisplay(three, two).passage, "");
  assert.match(materialDisplay(four, three).passage, /原共用材料/);
  assert.equal(materialDisplay(three).passage, first.text + "\n【补充材料】\n" + extra.text);
  assert.deepEqual(sectionQuestionAssets([one, two, three, four], {}, () => true).map(list => list.length), [2, 1, 1, 0]);
  const shared = splitSharedMaterial(three.stem);
  assert.equal(restoreSharedMaterial(shared.child, shared, three, { type: "answer" }).stem, three.stem);
});

test("逐图和补充材料重复声明相同起止题时只保存一次，截止题冲突则送审", () => {
  const one = start();
  const scopes = throughNumber => q(2, one, {
    sharedMaterial: { ...ref, supplement: extra }, assets: [{ ...fig(2), throughNumber }],
  });
  const two = scopes("3");
  assert.ok(!needsStructureReview(two.extractionIssues));
  const three = q(3, two);
  assert.deepEqual([two, three, q(4, three)].map(r => r.assets.length), [2, 2, 1]);
  for (const end of ["2", "4"]) {
    const bad = scopes(end);
    assert.ok(needsStructureReview(bad.extractionIssues));
    assert.equal(q(3, bad).assets.length, 0);
  }
});

test("补充范围须明确有界，前后内容冲突送审，跨题组、跨断点和选项池不可借用", () => {
  const one = start();
  for (const throughNumber of [undefined, "1", "3.5", "2000", 4]) {
    const row = q(2, one, { sharedMaterial: { ...ref, supplement: { ...extra, throughNumber } } });
    assert.ok(row.extractionIssues.some(i => i.code === "supplement_conflict"));
    assert.ok(!row.stem.includes(extra.text));
  }
  const justTwo = q(2, one, { sharedMaterial: { ...ref, supplement: { text: extra.text, throughNumber: "2" } } });
  assert.ok(justTwo.stem.includes(extra.text));
  assert.equal(q(3, justTwo).stem.includes(extra.text), false);
  const two = extend(one);
  const conflict = q(3, two, { sharedMaterial: { ...ref, supplement: { text: "新原文", throughNumber: "5" } } });
  assert.ok(needsStructureReview(conflict.extractionIssues));
  assert.ok(conflict.stem.includes(extra.text));
  const other = q(3, two, { sharedMaterial: { firstNumber: "3", text: first.text } });
  assert.equal(other.stem.includes(extra.text), false);
  assert.equal(other.assets.length, 0);
  for (const row of [q(4, two), q(3, two, { sharedMaterial: { ...ref, text: "另一片林地" } }),
    q(3, two, { sharedMaterial: null })]) assert.equal(row.assets.length, 0);
  const pool = q(1, undefined, { sharedMaterial: { ...first, optionPool: "A. wet B. dry", supplement: extra } });
  assert.ok(pool.extractionIssues.some(i => i.code === "supplement_conflict"));
});

test("共用图须来自该题已选的真实题图，标签伪装、重复编号、换框及角色冲突均不能静默继承", () => {
  for (const figureIds of [["c1"], ["c2"], ["c3"], ["c0", "c0"], ["c6"], "c0"]) {
    const one = q(1, undefined, { sharedMaterial: { ...first, figureIds },
      assets: [fig(0, "【共用图】局部"), fig(1, "选项A"), fig(3, "图3", "answer")] });
    assert.ok(one.extractionIssues.some(i => i.code === "shared_figure_conflict"));
    assert.equal(q(2, one).assets.length, 0);
  }
  const one = start();
  const changed = q(2, one, {}, candidates.map(c => ({ ...c, x: 90 })));
  assert.ok(needsStructureReview(changed.extractionIssues));
  assert.equal(changed.assets.length, 0);
  const answer = q(2, one, { assets: [fig(0, "解析", "answer")] });
  assert.equal(answer.assets.length, 1);
  assert.equal(answer.assets[0].role, "answer");
  assert.ok(needsStructureReview(answer.extractionIssues));
});

test("不定项只更正本题或对应子问，不吸收材料、其他小问和选项里的作答说明", () => {
  const multiple = stem => q(1, undefined, { stem, type: "single", sharedMaterial: null }).type;
  for (const text of ["填写序号。（不定项）", "（不定项选择）判断正误。", "请选择(多选题)"]) assert.equal(multiple(text), "multiple");
  for (const text of ["请辨析不定项与单选。", "请指出。 A.（多选） B. 单选"]) assert.equal(multiple(text), "single");
  assert.equal(q(1, undefined, { type: "single", sharedMaterial: { ...first, text: "选项说明（不定项）" } }).type, "single");
  const mixed = q(1, undefined, { type: "single", stem: "（1）选出所有符合项。（不定项）\n（2）选出唯一答案。",
    parts: ["1", "2"].map(key => ({ key, type: "single", tags: [] })) });
  assert.equal(mixed.type, "answer");
  assert.deepEqual(mixed.parts.map(p => p.type), ["multiple", "single"]);
});

test("分节重号且中途补充条件时仍按完整大组核对，独立页码清单优先", () => {
  const one = start(), two = extend(one), three = q(3, two);
  const four = q(4, three, { sourceLabel: "二、森林 1", sharedMaterial: { firstNumber: "4", text: "森林调查" } });
  const five = q(5, four, { sourceLabel: "二、森林 2", sharedMaterial: { firstNumber: "4" } });
  const input = { questions: [one, two, three, four, five], declared: 4, done: true, interrupted: false, pageCount: 3 };
  assert.equal(materialCountForReview(input), 5);
  assert.equal(materialCountForReview({ ...input, inventory: 4 }), null);
});
