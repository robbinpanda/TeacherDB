import assert from "node:assert/strict";
import test from "node:test";
import { presetPaperTemplates, sectionsFromTemplate } from "../lib/paper-templates.ts";
import { paperSelection, sectionsAfterPartChoice, subjectPaperTemplate, teachingSectionIndex } from "../lib/subject-papers.ts";
import { attachSharedMaterial } from "../lib/shared-material.ts";
import { teachingDistribution } from "../lib/teaching-draft.ts";

const homework = presetPaperTemplates.find(t => t.id === "preset-homework");
const math = presetPaperTemplates.find(t => t.id === "preset-middle-math-exam");
const english = subjectPaperTemplate("英语", "high", homework);

function mixed(id = "mixed", number = "1") {
  return {
    id, number, source: { documentId: "d", origin: "original" }, type: "answer",
    stem: "阅读材料并作答。\n（1）选择正确的标题。A. Sea B. Lake\n（2）写一封回信。",
    options: [], assets: [], answer: "（1）A\n（2）略。", analysis: "",
    tags: ["教材·听力进阶", "用途·邮件练习"],
    parts: [
      { key: "1", type: "single", tags: ["任务·阅读理解"] },
      { key: "2", type: "answer", tags: ["任务·书面表达"] },
    ],
  };
}
function standalone(id, type) {
  return { ...mixed(id), type, stem: "独立任务", tags: [], answer: "", parts: [] };
}
function material(q) {
  const { stem } = attachSharedMaterial(q.stem, { firstNumber: "1", text: "A lake near the sea." }, q.number);
  return { ...q, stem };
}
const assignment = (sections, id) => sections.find(s => s.questionIds.includes(id));
function change(template, sections, current, next, manual = []) {
  return sectionsAfterPartChoice(sections, current, next, group => sectionsFromTemplate(template, group), new Set(manual));
}

test("按教学任务组卷只看选中的小问，切模板、统计和恢复整题一致", () => {
  const original = mixed();
  const [first] = paperSelection([original], { mixed: ["1"] });
  assert.equal(first.type, "single");
  assert.deepEqual(teachingDistribution([first]).types, { 单选题: 1 });
  assert.equal(teachingDistribution([first]).knowledge["任务·书面表达"], undefined);
  const before = sectionsFromTemplate(english, [original]);
  assert.equal(assignment(before, "mixed").title, "五、翻译与写作");
  const after = change(english, before, [original], first);
  assert.equal(assignment(after, "mixed").title, "四、阅读理解");
  assert.deepEqual(after, sectionsFromTemplate(english, [first]));
  assert.deepEqual(change(english, after, [first], original), before);
  assert.equal(original.parts.length, 2);
  assert.match(original.stem, /写一封回信/);
});

test("换教材、地区和使用场景不改变教学分节，旧式内容标签继续生效", () => {
  const contextual = ["教材·听力练习", "用途·写作训练", "地区·实验新区", "课程标准·探究", "情境·职业实践", "校本·邮件模板"];
  for (const [subject, stage, tag, expected] of [
    ["英语", "high", "任务·阅读理解", 3],
    ["英语", "primary", "能力·语境选词", 1],
    ["数学", "middle", "统计与概率", 2],
    ["化学", "high", "物质结构", 0],
    ["历史", "middle", "材料·史料", 1],
    ["第二外语", "adult", "任务·情境会话", 0],
    ["专业实务", "vocational", "任务·实操", 1],
  ]) {
    const q = { ...standalone("row", "single"), tags: [tag] };
    assert.equal(teachingSectionIndex([q], subject, stage), expected, tag);
    q.tags.push(...contextual, "教材·几何新编");
    assert.equal(teachingSectionIndex([q], subject, stage), expected, tag);
  }
});

test("按题型组卷跟随实际作答形式，无法独立对齐答案时保留原组", () => {
  const original = mixed();
  const [first] = paperSelection([original], { mixed: ["1"] });
  for (const [template, target] of [[math, "choice"], [homework, "basic"]]) {
    const before = sectionsFromTemplate(template, [original]);
    const after = change(template, before, [original], first);
    assert.equal(assignment(after, "mixed").id, target);
    assert.deepEqual(after, sectionsFromTemplate(template, [first]));
    const ambiguous = { ...original, answer: "两问的综合说明" };
    const [unsafe] = paperSelection([ambiguous], { mixed: ["1"] });
    assert.equal(unsafe, ambiguous);
    assert.equal(change(template, before, [ambiguous], unsafe), before);
  }
});

test("混合材料组一起迁移，已反排的小题、相邻题序与分值规则不被重置", () => {
  const parent = material(mixed());
  const neighbour = material({ ...standalone("other", "single"), number: "2" });
  const a = standalone("a", "single"), b = standalone("b", "single"), c = standalone("c", "answer");
  const basis = [b, a, c, parent, neighbour];
  const sections = sectionsFromTemplate(math, basis);
  const prior = assignment(sections, "mixed");
  assert.equal(prior.id, "material-mixed");
  prior.questionIds.reverse();
  assignment(sections, "a").defaultScore = 7;
  const [first] = paperSelection([parent], { mixed: ["1"] });
  const after = change(math, sections, basis, first);
  const choices = assignment(after, "mixed");
  assert.deepEqual(choices.questionIds, ["b", "a", "other", "mixed"]);
  assert.equal(choices.defaultScore, 7);
  assert.deepEqual(assignment(after, "c").questionIds, ["c"]);
  assert.deepEqual(prior.questionIds, ["other", "mixed"]);
  // A newly mixed group needs a dedicated section even when none existed yet.
  const restored = change(math, after.filter(s => s.id !== "material-mixed"), [b, a, neighbour, first, c], parent);
  assert.deepEqual(assignment(restored, "mixed").questionIds, ["other", "mixed"]);
  assert.deepEqual(assignment(restored, "b").questionIds, ["b", "a"]);
  assert.equal(assignment(restored, "mixed").id, "material-mixed");
});

test("手动指定分区、改标题、穿插题目或拆组后只切换内容，不替老师重新排版", () => {
  const original = material(mixed());
  const other = material({ ...standalone("other", "answer"), number: "2" });
  const extra = standalone("extra", "answer");
  const [first] = paperSelection([original], { mixed: ["1"] });
  const group = [original, other, extra];
  const fresh = () => sectionsFromTemplate(math, group);
  const manual = fresh();
  assert.equal(change(math, manual, group, first, ["other"]), manual);
  const renamed = fresh();
  assignment(renamed, "mixed").title = "专题任务";
  assert.equal(change(math, renamed, group, first), renamed);
  const interleaved = fresh();
  assignment(interleaved, "mixed").questionIds = ["mixed", "extra", "other"];
  assert.equal(change(math, interleaved, group, first), interleaved);
  const split = fresh();
  assignment(split, "mixed").questionIds = ["mixed", "extra"];
  split.find(s => s.id === "fill").questionIds.push("other");
  assert.equal(change(math, split, group, first), split);
});
