import assert from "node:assert/strict";
import test from "node:test";
import { passageChunks } from "../lib/material-groups.ts";
import { normalizePaperSettings, presetPaperTemplates, sectionsFromTemplate } from "../lib/paper-templates.ts";
import { selectedParts } from "../lib/question-parts.ts";
import { attachSharedMaterial, splitSharedMaterial } from "../lib/shared-material.ts";
import { subjectPaperTemplate } from "../lib/subject-papers.ts";
import { buildPaperDocx } from "../lib/word-export.ts";
import { zipEntry } from "./helpers/zip-entry.mjs";

const passage = "The school ferry leaves at noon. Bring a blue ticket.";
const homework = presetPaperTemplates.find(template => template.id === "preset-homework");

function item(number, type, child, { doc = "ferry", text = passage, firstNumber = "9" } = {}) {
  const material = attachSharedMaterial(child, { firstNumber, text }, String(number));
  assert.equal(material.incomplete, false);
  return {
    id: doc + "-" + number, number: String(number), type, stem: material.stem,
    source: { documentId: doc, documentName: "课堂练习", subject: "英语", grade: "七年级", origin: "original" },
    tags: ["任务·阅读理解"], assets: [], answer: "", analysis: "",
    options: type === "single" ? [{ key: "A", content: "A ferry" }, { key: "B", content: "A train" }] : [],
  };
}

function reading(doc) {
  return [
    item(9, "single", "Which vehicle is mentioned?", { doc }),
    item(10, "answer", "When does it leave?", { doc }),
    item(11, "fill", "Bring a ____ ticket.", { doc }),
  ];
}

const ids = questions => questions.map(q => q.id);
const sectionIds = sections => sections.map(section => section.questionIds);
const section = (id, questions) => ({ ...homework.config.sections[0], id, questionIds: ids(questions) });

async function wordText(questions, settings, includeAnswers = false) {
  const result = await buildPaperDocx({
    title: "课堂练习", subtitle: "", questions, settings, includeAnswers, images: new Map(),
  });
  return zipEntry(result.bytes, "word/document.xml").toString().replace(/<[^>]+>/g, "");
}

test("默认组卷和重新套版都按数字原序连排混合材料组，去掉重复选择", () => {
  const [a, b, c] = reading();
  const picked = [c, a, b, a];
  const expected = [ids([a, b, c])];
  const nonempty = sections => sectionIds(sections).filter(group => group.length);
  assert.deepEqual(nonempty(sectionsFromTemplate(homework, picked)), expected);
  assert.deepEqual(nonempty(normalizePaperSettings({}, picked).sections), expected);
  assert.deepEqual(ids(picked), ids([c, a, b, a]));
});

test("同名原卷、同文同号交错选入时，每份原卷独立成组", () => {
  const left = reading("first");
  const right = reading("second");
  const picked = [right[2], left[1], right[0], left[0], right[1], left[2]];
  const groups = sectionIds(sectionsFromTemplate(homework, picked));
  assert.equal(groups.flat().length, picked.length);
  for (const group of [left, right]) {
    const block = groups.find(items => items.includes(group[0].id));
    assert.ok(block);
    const start = block.indexOf(group[0].id);
    assert.deepEqual(block.slice(start, start + group.length), ids(group));
  }
});

test("英语任务模板把简答阅读小题留在阅读组，独立写作另归写作板块", () => {
  const [a, b, c] = reading();
  const writing = { ...b, id: "email", number: "12", stem: "Write an email to the captain.", tags: ["任务·书面表达"] };
  const template = subjectPaperTemplate("英语", "middle", homework);
  const sections = sectionsFromTemplate(template, [c, writing, b, a]);
  assert.deepEqual(sections.find(s => s.title.includes("阅读"))?.questionIds, ids([a, b, c]));
  assert.deepEqual(sections.find(s => s.title.includes("写作"))?.questionIds, [writing.id]);
});

test("长材料分段供预览分页时逐字可还原，切点不能破坏行内公式", () => {
  const formula = "$v = 2.5 + 1.5$";
  const passage = "观察".repeat(85) + formula + "，请记录单位。\n" + "怎样设计下一次试验？".repeat(35);
  const chunks = passageChunks(passage);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(""), passage);
  assert.ok(chunks.some(chunk => chunk.includes(formula)));
});

test("手动分节重开时尊重调序，重复 ID 只取首次，删除的题不占位", () => {
  const [a, b, c] = reading();
  const first = section("first", [c, b, c]);
  const second = section("second", [b, a]);
  first.questionIds.unshift("no-longer-in-paper");
  const saved = { sections: [first, second] };
  const hydrated = normalizePaperSettings(saved, [a, b, c]);
  assert.deepEqual(sectionIds(hydrated.sections), [ids([c, b]), [a.id]]);
  const restored = normalizePaperSettings(JSON.parse(JSON.stringify(hydrated)), [a, b, c]);
  assert.deepEqual(sectionIds(restored.sections), sectionIds(hydrated.sections));
});

test("Word 默认模板保留材料一次及所有小题和选项，单抽非首题仍有原文", async () => {
  const [a, b, c] = reading();
  const picked = [b, c, a];
  const all = await wordText(picked, normalizePaperSettings({}, picked));
  assert.equal(all.split(passage).length - 1, 1);
  assert.match(all, /Which vehicle.*A train.*When does it leave.*Bring a/s);
  assert.doesNotMatch(all, /【共用材料|【本题】/);
  const only = await wordText([b], normalizePaperSettings({}, [b]));
  assert.ok(only.includes(passage));
  assert.match(only, /When does it leave/);
  assert.doesNotMatch(only, /Which vehicle|A train/);
});

test("Word 手动跨节、跨卷、换锚点或改动材料后均重新排印必要背景", async () => {
  const [a, b] = reading();
  const separate = await wordText([a, b], normalizePaperSettings({
    sections: [section("one", [a]), section("two", [b])],
  }, [a, b]));
  assert.equal(separate.split(passage).length - 1, 2);
  const amended = "The school ferry leaves at sunset.";
  const picked = [
    a, b, item(12, "answer", "How late?", { firstNumber: "12" }),
    item(13, "answer", "Which ticket?", { firstNumber: "12", doc: "another" }),
    item(14, "answer", "What changed?", { firstNumber: "12", doc: "another", text: amended }),
  ];
  const together = await wordText(picked, normalizePaperSettings({ sections: [section("one", picked)] }, picked));
  assert.equal(together.split(passage).length - 1, 3);
  assert.equal(together.split(amended).length - 1, 1);
});

function experiment() {
  const question = item(12, "answer", "水位记录。\n（1）描述变化。\n（2）读取刻度。\n①起点为____。\n②终点为____。", {
    text: "雨量筒在两次观测时分别显示三格和七格。", firstNumber: "12", doc: "lab",
  });
  return {
    ...question, source: { ...question.source, subject: "科学", grade: "五年级" },
    tags: ["材料·观察日志"], assets: [{ id: "scale", role: "question", label: "刻度图" }],
    parts: [
      { key: "1", type: "answer", tags: ["能力·比较归纳"] },
      { key: "2.1", type: "fill", tags: ["能力·提取信息"] },
      { key: "2.2", type: "fill", tags: ["任务·观察记录"] },
    ],
    answer: "（1）升高。\n（2）读数。\n①三格。\n②七格。",
    analysis: "（1）前后比较。\n（2）看刻度。\n①左侧刻度。\n②右侧刻度。",
  };
}

test("嵌套小问单抽保留共用材料、题图、上层指令与原序号，按路径对齐答案解析和标签", () => {
  const original = experiment();
  const snapshot = structuredClone(original);
  const { question, warning } = selectedParts(original, ["2.2"]);
  assert.equal(warning, undefined);
  const material = splitSharedMaterial(question.stem);
  assert.equal(material.text, splitSharedMaterial(original.stem).text);
  assert.equal(material.child, "水位记录。\n（2）读取刻度。\n②终点为____。");
  assert.equal(question.answer, "（2）读数。\n②七格。");
  assert.equal(question.analysis, "（2）看刻度。\n②右侧刻度。");
  assert.equal(question.type, "fill");
  assert.deepEqual(question.assets, snapshot.assets);
  assert.deepEqual(question.parts, [snapshot.parts[2]]);
  assert.deepEqual(new Set(question.tags), new Set(["材料·观察日志", "任务·观察记录"]));
  assert.deepEqual(original, snapshot);
});

test("多选小问按原题顺序组合，同一上层说明仅保留一次，全选不改原卷", () => {
  const source = experiment();
  const result = selectedParts(source, ["2.2", "2.1"]);
  assert.equal(result.warning, undefined);
  assert.equal(splitSharedMaterial(result.question.stem).child, "水位记录。\n（2）读取刻度。\n①起点为____。\n②终点为____。");
  assert.equal(result.question.answer, "（2）读数。\n①三格。\n②七格。");
  assert.deepEqual(selectedParts(source, ["2.2", "1", "2.1"]), { question: source });
  assert.deepEqual(selectedParts(source, []), { question: source });
});

test("依赖写在上层说明或解析中也不能丢掉前问", () => {
  const q = experiment();
  for (const source of [
    { ...q, stem: q.stem.replace("读取刻度。", "根据前问读取刻度。") },
    { ...q, analysis: q.analysis.replace("左侧刻度。", "Use the previous result.") },
  ]) {
    const result = selectedParts(source, ["2.1"]);
    assert.ok(result.warning);
    assert.deepEqual(result.question, source);
  }
});

test("省略必要前问、选择失效、答案或解析错位及配套选项或解析图均回退整题并告知老师", () => {
  const q = experiment();
  for (const [overrides, key] of [
    [{ stem: q.stem.replace("终点为", "根据前问计算差值为") }, "2.2"],
    [{ stem: q.stem.replace("终点为", "Use the previous result") }, "2.2"],
    [{ stem: q.stem.replace("（2）读取", "材料二：雨量筒每格代表两毫米。\n（2）读取") }, "2.2"],
    [{}, "3"],
    [{ answer: "三格、七格。" }, "2.2"],
    [{ analysis: "（1）比较。\n（2）读数。" }, "2.2"],
    [{ options: [{ key: "A", content: "甲" }, { key: "B", content: "乙" }] }, "1"],
    [{ assets: [{ id: "solution", role: "answer" }] }, "1"],
  ]) {
    const original = { ...q, ...overrides };
    const result = selectedParts(original, [key]);
    assert.ok(result.warning, JSON.stringify(overrides));
    assert.deepEqual(result.question, original);
  }
});

test("保存后重开再导出 Word，试卷与答案卷都只含所选小问及其必要背景", async () => {
  const q = { ...experiment(), assets: [] };
  const saved = normalizePaperSettings({ partSelections: { [q.id]: ["2.2"] } }, [q]);
  const restored = normalizePaperSettings(JSON.parse(JSON.stringify(saved)), [q]);
  assert.deepEqual(restored.partSelections?.[q.id], ["2.2"]);
  for (const includeAnswers of [false, true]) {
    const text = await wordText([q], restored, includeAnswers);
    assert.match(text, /雨量筒.*水位记录.*读取刻度.*②终点为/s);
    assert.doesNotMatch(text, /描述变化|起点为|升高|左侧刻度/);
    if (includeAnswers) assert.match(text, /②七格.*②右侧刻度/s);
    else assert.doesNotMatch(text, /②七格|右侧刻度/);
  }
});
