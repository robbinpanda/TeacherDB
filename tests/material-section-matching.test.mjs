import assert from "node:assert/strict";
import test from "node:test";
import { answerNumberIndex, matchAnswerBatch } from "../lib/answer-matching.ts";
import { normalizeStreamedQuestion } from "../lib/document-extraction.ts";
import { printedQuestionNumber, restoreSharedMaterial, splitSharedMaterial } from "../lib/shared-material.ts";

const passage = "Read (1) __ and (2) __.";
const pool = "A. one B. two";
const savedText = passage + "\n【共用选项】\n" + pool;
const wrong = "A. left B. right";
function blank(index, shared, previous, sourceLabel = "Section A " + index, offset = 7) {
  return normalizeStreamedQuestion({
    number: String(index + offset), sourceLabel, type: "fill", options: [], stem: "", needsHumanReview: false,
    sharedMaterial: { firstNumber: String(1 + offset), blankMarker: "(" + index + ") __", ...shared },
  }, { pageCount: 1, allowedTags: [], previous });
}
const firstBlank = () => blank(1, { text: passage + "\n" + pool, optionPool: pool });

test("同组第二空重复发送正文和选项时先去重再比对，材料、词库与空号均可单独复用", () => {
  const first = firstBlank();
  assert.equal(splitSharedMaterial(first.stem).text, savedText);
  for (const shared of [
    {}, { optionPool: pool }, { text: passage }, { text: passage, optionPool: pool },
    { text: passage + "\n" + pool, optionPool: pool }, { text: pool + "\n" + passage, optionPool: pool },
    { text: savedText }, { text: savedText, optionPool: pool },
    { text: passage + "\n" + pool, optionPool: pool, blankMarker: undefined },
  ]) {
    const second = blank(2, shared, first);
    assert.equal(second.needsHumanReview, false, JSON.stringify(shared));
    const member = splitSharedMaterial(second.stem);
    assert.equal(member.text, savedText);
    assert.equal(member.blankMarker, "(2) __");
    assert.equal(restoreSharedMaterial("", member, second, { type: "fill", options: [], sharedMaterial: shared })?.stem, second.stem);
  }
});

test("缺少一侧印刷号时仍核对明确的板块名，不把另一节的材料和词库接过来", () => {
  for (const [before, after] of [["Section A 1", "Section B"], ["Section A", "Section B 2"], ["Section A", "Section B"]]) {
    const a = blank(1, { text: passage, optionPool: pool }, undefined, before, 0);
    assert.equal(a.needsHumanReview, false);
    const second = blank(2, {}, a, after, 0);
    assert.equal(second.needsHumanReview, true, before + " / " + after);
    assert.equal(splitSharedMaterial(second.stem), null);
  }
});

test("同锚点后续成员不能换池、跨板块、重复词库或将有词库题改成无选项题", () => {
  const first = firstBlank();
  for (const shared of [
    { text: passage, optionPool: wrong }, { text: passage + "\n【共用选项】\n" + wrong },
    { text: passage, optionPool: null, openBlank: true }, { text: passage, optionPool: "", openBlank: true },
    { text: passage + "\n" + pool + "\n" + pool, optionPool: pool },
    { text: passage + "\n" + wrong, optionPool: pool }, { text: "Different (2) __.", optionPool: pool },
  ]) {
    const second = blank(2, shared, first);
    assert.equal(second.needsHumanReview, true, JSON.stringify(shared));
    assert.equal(splitSharedMaterial(second.stem), null);
  }
  const open = blank(1, { text: passage, openBlank: true });
  assert.equal(blank(2, { text: passage, optionPool: pool }, open).needsHumanReview, true);
  assert.equal(blank(2, {}, first, "Section B 2").needsHumanReview, true);
});

test("重识别明确返回相悖锚点、正文或选项时，普通阅读和词库空格均不移接", () => {
  const reading = { number: "8", sourceLabel: "Section A 1", type: "answer",
    stem: "【共用材料·原题8起】\n" + passage + "\n【本题】\nFind the evidence." };
  for (const q of [reading, firstBlank()]) {
    const saved = splitSharedMaterial(q.stem);
    const restore = sharedMaterial => restoreSharedMaterial(saved.blankMarker ? "" : saved.child, saved, q, {
      type: q.type, options: [], sharedMaterial,
    });
    assert.equal(restore({ firstNumber: "8", text: passage })?.stem, q.stem);
    for (const shared of [{ firstNumber: "1" }, { text: "A different text." }, { optionPool: wrong },
      { text: passage + "\n【共用选项】\n" + wrong }, { blankMarker: "(2) __" }]) {
      assert.equal(restore(shared), null, JSON.stringify(shared));
    }
  }
});

test("截取原卷第21至22题时，印刷组首也须先映射到同一卷内组再校验词库", () => {
  const text = "The (21) __ or the (22) __.";
  const read = (index, previous, shared) => normalizeStreamedQuestion({
    number: String(index), type: "fill", sourceLabel: "Reading " + (20 + index), options: [], stem: "", needsHumanReview: false,
    sharedMaterial: { firstNumber: "21", blankMarker: "(" + (20 + index) + ") __", ...shared },
  }, { pageCount: 1, allowedTags: [], previous });
  const first = read(1, undefined, { text, optionPool: pool });
  assert.equal(splitSharedMaterial(first.stem).firstNumber, "1");
  assert.equal(read(2, first, { text, optionPool: wrong }).needsHumanReview, true);
  const next = read(2, first, {});
  assert.equal(next.needsHumanReview, false);
  const group = splitSharedMaterial(next.stem);
  assert.equal(group.firstNumber, "1");
  assert.equal(group.optionPool, pool);
  const restore = firstNumber => restoreSharedMaterial("", group, next, { type: "fill", options: [], sharedMaterial: { firstNumber } });
  assert.equal(restore("21")?.stem, next.stem);
  assert.equal(restore("22"), null);
});

function targets(...labels) {
  return labels.map((sourceLabel, i) => ({
    id: "q" + i, number: String(i + 1), sourceLabel, status: "approved", stem: "Read.",
    answer: "", analysis: "", updatedAt: "initial",
  }));
}
function matched(rows) {
  const answers = rows.map(({ id, sourceLabel, number }, i) => ({ id, sourceLabel, number, answer: String(i), confidence: 1 }));
  return matchAnswerBatch(rows, answers, null, "now").matches.map(q => q.id);
}

test("同一板块同一题号的不同印刷格式不可当作独立定位，待审核题也参与重号判定", () => {
  for (const alias of ["听力第1题", "听力 （1）", "听力 １.", "听力 1、", "听力 第（1）题"]) {
    const rows = targets("听力 1", alias, "阅读 1");
    assert.deepEqual(matched(rows), ["q2"], alias);
    rows[1].status = "pending";
    assert.deepEqual(matched(rows), ["q2"], alias);
  }
  for (const bare of ["第1题", "Q1", "No. 1", "#1", "Question 1", "题号：1"]) {
    const rows = targets(bare, "Section A 1");
    assert.deepEqual(matched(rows), ["q1"], bare);
  }
});

test("不同板块同号及数字标题保持独立，解析题号前不能抹去数字间的空格", () => {
  for (const labels of [["听力第1题", "阅读 1."], ["Unit 1 1", "Unit 2 1"], ["Part 1 1", "Part 11"],
    ["Section A １", "Section B 1"], ["Section Q 1", "Section R (1)"]]) {
    const rows = targets(...labels);
    assert.deepEqual(matched(rows), ["q0", "q1"], labels.join("/"));
    if (labels[1] !== "Part 11") assert.ok(rows.every(q => answerNumberIndex(rows)(q).needsSection));
  }
  assert.equal(printedQuestionNumber("Unit 1 １"), "1");
  const q = blank(1, { text: passage, optionPool: pool }, undefined, "Unit 1 １");
  assert.equal(q.needsHumanReview, false);
  const result = { type: "fill", options: [], sourceLabel: "Unit 1 1" };
  assert.equal(restoreSharedMaterial("", splitSharedMaterial(q.stem), q, result)?.stem, q.stem);
  assert.equal(restoreSharedMaterial("", splitSharedMaterial(q.stem), q, { ...result, sourceLabel: "Unit 11" }), null);
});
