import test from "node:test";
import assert from "node:assert/strict";
import { collectPrintedSections, printedPageRows } from "../lib/printed-sections.ts";
import { corroborateSourceQuestionInventory } from "../lib/source-question-inventory.ts";

const page = (n, ...lines) => lines.map(text => ({ page: n, text }));
const sample = [
  ...page(1, "特别提示：", "1．本试卷分两部分", "2．填涂须知",
    "一 物质结构", "１．判断构型。", "2 ． 1 mol 晶体中含有多少粒子？", "0.1000 mol/L", "（1）说明依据"),
  ...page(2, "3．写出化学式。", "二、能量变化", "1. 作图。", "2、计算反应热。"),
];

test("有明确连续标题、从 1 重启的分节保留各题印号和原页，不覆盖严格题数", () => {
  assert.deepEqual(collectPrintedSections(sample, 2), [
    { printed: "1", page: 1 }, { printed: "2", page: 1 }, { printed: "3", page: 2 },
    { printed: "1", page: 2 }, { printed: "2", page: 2 },
  ]);
  assert.equal(corroborateSourceQuestionInventory(sample, 2), null);
  assert.deepEqual(collectPrintedSections(page(1,
    "第一部分 解析几何", "1. 初步结论", "2. 解释理由",
    "第二部分 计算并写出答案", "1．2+3=__", "2．3+4=__"), 1)?.map(item => item.printed), ["1", "2", "1", "2"]);
});

test("无标题、连续通号、断号、孤题、缺节及尾部未完成的分节均不作旁证", () => {
  const a = ["一、观察", "1. 甲", "2. 乙"];
  const b = ["二、计算", "1. 丙", "2. 丁"];
  for (const rows of [
    [...a], [...a.slice(1), ...b.slice(1)], [...a, "二、计算", "3. 丙", "4. 丁"],
    [...a, "二、计算", "1. 丙", "3. 丁"], [...a, ...b, "2. 重号"],
    [...a.slice(0, 2), ...b], [...a, ...b.slice(0, 2)], [...a, ...a],
    [...a, "三、计算", ...b.slice(1)], [...a, ...b, "三、"], [...a, ...b, "三、说明"],
    ["1. 其他材料的题目", ...a, ...b], [...a, "二、计算", "1.", "2. 丁"],
  ]) assert.equal(collectPrintedSections(page(1, ...rows), 1), undefined, rows.join(" / "));
});

test("印号、顿号和分值跨同一行相邻基线时按横坐标拼接，不修改严格盘点的行", () => {
  const lines = [
    [492, [{ x: 43, text: "1" }, { x: 64, text: "4" }]],
    [491, [{ x: 48, text: "、（" }, { x: 72, text: "分）求速度" }]],
    [490, [{ x: 99, text: "注" }]],
    [470, [{ x: 43, text: "2、求时间" }]],
  ];
  const original = structuredClone(lines);
  assert.deepEqual(printedPageRows(2, lines), [
    { page: 2, text: "1、（4分）求速度", x: 43 },
    { page: 2, text: "注", x: 99 },
    { page: 2, text: "2、求时间", x: 43 },
  ]);
  assert.deepEqual(lines, original);
});

test("扫描或识别异常、页码逆序、多栏错列、答案与评分段落不能伪装成分节", () => {
  assert.equal(collectPrintedSections(sample, 3), undefined);
  assert.equal(collectPrintedSections([...sample, ...page(3, "第 3 页")], 3), undefined);
  assert.equal(collectPrintedSections([...sample, ...page(1, "页码逆序")], 2), undefined);
  assert.equal(collectPrintedSections([...sample, ...page(2, "文字损坏 \uFFFD")], 2), undefined);
  const positions = sample.map(row => ({ ...row, x: 54 }));
  assert.equal(collectPrintedSections(positions, 2)?.length, 5);
  positions.at(-1).x = 310;
  assert.equal(collectPrintedSections(positions, 2), undefined);
  for (const footer of ["参 考 答 案 及 评 分 标 准", "答案与解析", "三、评分要点", "答题卡"]) {
    assert.equal(collectPrintedSections([...sample, ...page(2, footer, "1. 甲", "2. 乙")], 2), undefined);
  }
  assert.equal(collectPrintedSections(page(1, "一、判断", "1. A", "2. C", "二、选择", "1. B", "2. D"), 1), undefined);
});
