import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStreamedQuestion } from "../lib/document-extraction.ts";
import { materialDisplay } from "../lib/material-groups.ts";
import { normalizePaperSettings } from "../lib/paper-templates.ts";
import { printedQuestionNumber, restoreSharedMaterial, splitSharedMaterial } from "../lib/shared-material.ts";
import { buildPaperDocx } from "../lib/word-export.ts";
import { zipEntry } from "./helpers/zip-entry.mjs";

const text = "Is this kite (1) __? Check the (2) __ before you decide.";
const pool = "A. mineB. criteriaC. hers";
const group = { firstNumber: "8", text, optionPool: pool, blankMarker: "(1) __" };
const options = [{ key: "A", content: "mine" }, { key: "B", content: "hers" }];

function recognize(shared = {}, row = {}, previous) {
  const question = normalizeStreamedQuestion({
    number: "8", sourceLabel: "二、选词填空 第1题", stem: "", type: "fill", options: [],
    needsHumanReview: false, answer: "A", analysis: "", ...row, sharedMaterial: { ...group, ...shared },
  }, { pageCount: 1, allowedTags: ["任务·选词填空"], previous });
  return { ...question, source: { documentId: "kites", subject: "英语", grade: "八年级", origin: "original" } };
}

function reextract(q, response = {}) {
  return restoreSharedMaterial(response.stem ?? "", splitSharedMaterial(q.stem), q, {
    type: "fill", options: [], ...response,
  });
}

function assertRejected(q) {
  assert.equal(q.needsHumanReview, true);
  assert.ok(q.extractionIssues?.some(issue => issue.code === "shared_material_incomplete"));
  assert.equal(q.stem, "");
}

test("分节重编号兼容三类印刷题号，重新框选空题干填空仍保留原号、原词库和空选项", () => {
  for (const sourceLabel of ["1", "第1题", "二、完形填空 1"]) {
    assert.equal(printedQuestionNumber(sourceLabel), "1");
    const q = recognize({}, { sourceLabel });
    assert.equal(q.needsHumanReview, false);
    assert.equal(q.type, "fill");
    assert.deepEqual(q.options, []);
    const saved = splitSharedMaterial(q.stem);
    assert.equal(saved.firstNumber, "8");
    assert.equal(saved.text, text + "\n【共用选项】\n" + pool);
    assert.equal(saved.child, "原卷空格：(1) __");
    assert.equal(saved.optionPool, pool);
    assert.deepEqual(reextract(q), { stem: q.stem, incomplete: false });
    assert.deepEqual(reextract(q, { sharedMaterial: group }), { stem: q.stem, incomplete: false });
  }
});

test("只识别原卷一段时将印刷组首映射到内部序号，空格仍按原号定位", () => {
  const passage = "The first (21) __ and the next (22) __.";
  const q = recognize({ firstNumber: "21", text: passage, blankMarker: "(22) __" }, { number: "2", sourceLabel: "第22题" });
  assert.equal(splitSharedMaterial(q.stem)?.firstNumber, "1");
  assert.equal(reextract(q)?.stem, q.stem);
  assertRejected(recognize({ firstNumber: "21", text: passage, blankMarker: "(21) __" }, { number: "2", sourceLabel: "22" }));
});

test("材料和词库的多次读写不增添副本，兼容 OCR 粘连、换行及不同选项标点", () => {
  for (const optionPool of [pool, "A.mine  B.criteria C.hers", "Word Bank: A. ready B. well", "A．mine\nB、criteria\nC）hers", "A. Mr. Jones lives in the USA. B. I live in France."]) {
    for (const source of [text, optionPool + "\n" + text, text + "\n" + optionPool, text + "\n【共用选项】\n" + optionPool]) {
      const q = recognize({ text: source, optionPool });
      assert.equal(q.needsHumanReview, false, source);
      assert.equal(splitSharedMaterial(q.stem).text, text + "\n【共用选项】\n" + optionPool);
      assert.equal(reextract(q)?.stem, q.stem);
    }
  }
});

test("空值、缺项、重复、乱序和伪装成选项的缩写不构成有效词库", () => {
  for (const optionPool of [null, "", [], "A. mine", "B. hers C. mine", "A. mine C. hers",
    "A. B. mine", "A. mine B.", "A. mine B. hers B. criteria", "A. mineB. criteriaC.",
    "A. the USA. near the club.", "Class A. only. B. no more."]) {
    assertRejected(recognize({ optionPool }));
  }
  for (const bad of [{ options }, { options: [null] }, { options: "[]" }, { type: "answer" }]) {
    assertRejected(recognize({}, bad));
  }
  assertRejected(recognize({ text: text + "\n【共用选项】\nA. different B. pool" }));
});

test("空格必须唯一出现在正文，拒绝重复、同号不同横线、他题空格、词库中的空格和大号子串", () => {
  for (const shared of [
    { text: text + " Again (1) __." },
    { text: text + " Again 1.____." },
    { text: text + " Again ____（1）。" },
    { text: text + " Again [1] ＿＿." },
    { blankMarker: "(2) __" },
    { blankMarker: "(1)" },
    { blankMarker: "(1) __ (2)" },
    { text: "There is no blank.", optionPool: "A. mine B. code (1) __" },
    { text: "Use 11 __ only.", blankMarker: "1 __" },
    { text: "Use __12 only.", blankMarker: "__1" },
  ]) assertRejected(recognize(shared));
  assert.equal(recognize({ text: text + " Page 1." }).needsHumanReview, false);
});

test("重识别拒绝替换词库、错空、邻题选项或另起题干，无标识的旧填空不能推断词库", () => {
  const q = recognize();
  for (const response of [
    { stem: "What is his name?" }, { options }, { type: "single", options },
    { number: "2" }, { sourceLabel: "二、选词填空 第2题" },
    { sharedMaterial: { blankMarker: "(2) __" } }, { blankMarker: "(2) __" },
    { sharedMaterial: { optionPool: "A. blue B. pink" } }, { sharedMaterial: { text: "Another (1) __." } },
  ]) assert.equal(reextract(q, response), null);
  const legacy = { ...q, stem: q.stem.replace("【共用选项】\n", "") };
  assert.equal(reextract(legacy), null);
  assert.equal(reextract(legacy, { type: "single", options }), null);
  assert.equal(reextract({ ...q, stem: q.stem.replace(text, text + " (1) __") }), null);
  assert.equal(reextract({ ...q, stem: q.stem.replace("原卷空格：(1)", "原卷空格：(2)") }), null);
});

test("普通完形仍要求本题独立选项，不接受空数组或将单选改为填空", () => {
  const q = recognize({ optionPool: undefined }, { type: "single", options });
  assert.equal(q.needsHumanReview, false);
  assert.equal(reextract(q, { type: "single", options })?.stem, q.stem);
  assert.equal(reextract(q, { type: "single", options: [] }), null);
  assert.equal(reextract(q), null);
});

test("组内后续空只引用相邻题的材料与词库，不能借用上一空的题号或无选项声明", () => {
  const ref = { text: undefined, optionPool: undefined, blankMarker: "(2) __" };
  const row = { number: "9", sourceLabel: "第2题", answer: "B" };
  const first = recognize();
  const second = recognize(ref, row, first);
  assert.equal(second.needsHumanReview, false);
  assert.equal(splitSharedMaterial(second.stem).text, splitSharedMaterial(first.stem).text);
  assert.equal(splitSharedMaterial(second.stem).blankMarker, "(2) __");
  assert.equal(reextract(second)?.stem, second.stem);
  assertRejected(recognize({ ...ref, blankMarker: undefined }, row, first));
  assertRejected(recognize({ ...ref, firstNumber: "7" }, row, first));
  assertRejected(recognize(ref, { ...row, number: "10" }, first));
  const openFirst = recognize({ optionPool: undefined, openBlank: true });
  assertRejected(recognize(ref, row, openFirst));
  const openSecond = recognize({ ...ref, openBlank: true }, row, openFirst);
  assert.equal(openSecond.needsHumanReview, false);
  assert.equal(reextract(openSecond)?.stem, openSecond.stem);
});

test("语法填空显式声明无选项后保留括号提示词、原卷空号和可重识别的独立标识", () => {
  const passage = "The birds (1) __ (fly) south each winter. This year they (2) __ (leave) in October.";
  const shared = { text: passage, optionPool: undefined, openBlank: true };
  const q = recognize(shared, { sourceLabel: "三、语法填空 1", answer: "fly" });
  assert.equal(q.needsHumanReview, false);
  const saved = splitSharedMaterial(q.stem);
  assert.equal(saved.openBlank, true);
  assert.equal(saved.optionPool, undefined);
  assert.equal(saved.text, passage);
  assert.equal(saved.blankMarker, "(1) __");
  assert.deepEqual(reextract(q), { stem: q.stem, incomplete: false });
  assert.equal(reextract(q, { options }), null);
  assert.equal(reextract(q, { type: "single" }), null);
  assert.equal(reextract(q, { sharedMaterial: { openBlank: "true" } }), null);
  assert.equal(reextract(q, { sharedMaterial: { blankMarker: "(2) __" } }), null);
  const second = recognize({ ...shared, blankMarker: "(2) __" }, { number: "9", sourceLabel: "第2题", answer: "left" });
  assert.equal(reextract(second)?.stem, second.stem);
  assert.equal(materialDisplay(second, q).passage, "");
});

test("无词库填空缺少布尔开关或题号不匹配时不得把共用材料当独立题干", () => {
  const shared = { optionPool: undefined, openBlank: true };
  for (const openBlank of [undefined, false, 1, "true", "false"]) {
    assertRejected(recognize({ ...shared, openBlank }));
  }
  for (const bad of [{ optionPool: pool }, { text: text + " (1) __" }, { blankMarker: "(2) __" }, { blankMarker: "" }]) {
    assertRejected(recognize({ ...shared, ...bad }));
  }
  for (const row of [{ type: "single" }, { type: "answer" }, { options }, { options: "[]" }]) {
    assertRejected(recognize(shared, row));
  }
});

test("混排后预览和 Word 各显示一次词库，抽出第二空仍带全文及词库", async () => {
  const first = recognize();
  const second = recognize({ blankMarker: "(2) __" }, { number: "9", sourceLabel: "第2题", answer: "B" });
  assert.equal(materialDisplay(second, first).passage, "");
  assert.equal(materialDisplay(second).passage, splitSharedMaterial(first.stem).text);
  for (const questions of [[second, first], [second]]) {
    const settings = normalizePaperSettings({}, questions);
    const file = await buildPaperDocx({ title: "课堂练习", subtitle: "", questions, settings, includeAnswers: false, images: new Map() });
    const body = zipEntry(file.bytes, "word/document.xml").toString().replace(/<[^>]+>/g, "");
    assert.equal(body.split("【共用选项】").length - 1, 1);
    assert.equal(body.split(pool).length - 1, 1);
    assert.equal(body.split("Is this kite").length - 1, 1);
    assert.ok(body.includes("原卷空格：(2)"));
    assert.equal(body.includes("原卷空格：(1)"), questions.length === 2);
  }
});
