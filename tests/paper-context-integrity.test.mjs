import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { attachSharedMaterial } from "../lib/shared-material.ts";
import { importedDocumentId, sectionQuestionAssets } from "../lib/material-groups.ts";
import { normalizePaperSettings, defaultAssetLayout, presetPaperTemplates, sectionsFromTemplate } from "../lib/paper-templates.ts";
import { selectedParts, suggestedParts } from "../lib/question-parts.ts";
import { subjectPaperTemplate } from "../lib/subject-papers.ts";
import { buildPaperDocx } from "../lib/word-export.ts";
import { zipEntry } from "./helpers/zip-entry.mjs";

const source = { documentId: "reading", documentName: "阅读材料", subject: "英语", grade: "八年级", origin: "original" };
const figure = { id: "map", url: "/api/files/map", role: "question", label: "交通图", width: 100, height: 100 };
function item(stem, answer = "（1）甲\n（2）乙", analysis = "") {
  return {
    id: "q", number: "1", type: "answer", stem, answer, analysis, source,
    tags: [], parts: suggestedParts(stem), options: [], assets: [figure],
  };
}

function checkWhole(question, pick, warning) {
  assert.ok(question.parts.length > 1);
  const result = selectedParts(question, pick);
  assert.match(result.warning, warning, question.stem);
  assert.equal(result.question, question);
  assert.deepEqual(result.question.assets, [figure]);
}

test("抽问前检查前后引用、隐含条件、相邻图文、答案和解析", () => {
  for (const sentence of ["乙车行驶同样的路程用了4小时，求速度。", "将所得结果乘以2。", "把解代入 $2x + 4$。",
    "How long would it take to travel the same distance?"]) {
    checkWhole(item("（1）已知速度为每小时40千米，时间2小时，求路程。\n（2）" + sentence), ["2"], /依赖/);
  }
  for (const reference of ["根据第（2）问所列词填空。", "参考第二问的结果。", "Refer to Part 2."]) {
    checkWhole(item("（1）" + reference + "\n（2）列举三个同义词。"), ["1"], /依赖/);
  }
  checkWhole(item("（1）计算。\n（2）推理。", "（1）参考第（2）问。\n（2）乙"), ["1"], /依赖/);
  checkWhole(item("（1）计算。\n（2）推理。", "", "（1）甲\n（2）取上一问的结果。"), ["2"], /依赖/);
  const independent = item("（1）天气如何？\n（2）求面积。\n（3）根据第（1）问选择衣物。", "");
  const kept = selectedParts(independent, ["1", "3"]);
  assert.equal(kept.warning, undefined);
  assert.doesNotMatch(kept.question.stem, /求面积/);
});

test("中英文补充材料位于两问之间，抽前问或后问都不能拆散题面", () => {
  for (const heading of ["Text B:", "Passage II.", "Source (2)", "材料乙：", "图表二", "背景：", "【补充条件】"]) {
    const reading = item("Text A: The sky is blue.\n（1）Which colour?\n" + heading + " The bus leaves at five.\n（2）When does it leave?");
    for (const pick of [["1"], ["2"]]) checkWhole(reading, pick, /补充材料/);
  }
});

test("带答案汇总的前缀不可切分，普通标题可以安全保留", () => {
  const stem = "观察地图。\n（1）看图答题。\n（2）指出道路。";
  const key = "（1）Xylophone\n（2）Yellow";
  const summary = "参考答案 1. Xylophone 2. Yellow\n" + key;
  checkWhole(item(stem, summary), ["2"], /答案或解析/);
  checkWhole(item(stem, key, summary), ["2"], /答案或解析/);
  const result = selectedParts(item(stem, "参考答案：\n" + key, "Solutions:\n" + key), ["2"]);
  assert.equal(result.warning, undefined);
  assert.equal(result.question.stem, "观察地图。\n（2）指出道路。");
  assert.equal(result.question.answer, "参考答案：\n（2）Yellow");
  assert.equal(result.question.analysis, "Solutions:\n（2）Yellow");
  assert.deepEqual(result.question.assets, [figure]);
});

register("../server/server-only-loader.mjs", import.meta.url);
await import("tsx/esm");
const { PaperPrintable } = await import("../components/PaperPrintable.tsx");
const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WoTsoEAAAAASUVORK5CYII=", "base64");
const images = new Map([["map", { data: image, type: "png", width: 1, height: 1 }]]);
const template = subjectPaperTemplate("英语", "middle", presetPaperTemplates.find(t => t.id === "preset-homework"));
const passage = "The ferry follows a route marked in blue.";
const first = item(attachSharedMaterial("（1）Find the start.\n（2）Name the colour.", { firstNumber: "1", text: passage }, "1").stem,
  "（1）Xylophone\n（2）Blue");
first.sourceLabel = "四、阅读理解 第31题";
const second = { ...item("Write an email.", ""), id: "b", number: "2", tags: ["任务·书面表达"], assets: [] };

function childrenOf(node, tag) {
  if (Array.isArray(node)) return node.flatMap(child => childrenOf(child, tag));
  if (!node?.props) return [];
  return node.type === tag ? [node.props.children] : childrenOf(node.props.children, tag);
}
function printBlocks(input, preserveQuestionNumbers = false) {
  const printed = PaperPrintable({ ...input, preserveQuestionNumbers });
  return printed.props.children.find(child => child.props.blocks).props.blocks;
}
async function wordXml(input, pictures = images) {
  const result = await buildPaperDocx({ ...input, images: pictures });
  return zipEntry(result.bytes, "word/document.xml").toString();
}
function paper(questions, overrides = {}) {
  const settings = normalizePaperSettings({
    sections: sectionsFromTemplate(template, questions), partSelections: { q: ["2"] }, ...overrides,
  }, questions);
  return { title: "班级练习", subtitle: "", questions, settings, includeAnswers: true };
}

test("自动标题按可见板块编号，空板块、手改标题和原卷不被重写", async () => {
  const input = paper([first, second]);
  const headings = raw => printBlocks(input, raw).flatMap(block => childrenOf(block.heading, "h2"));
  assert.deepEqual(headings(false), ["一、阅读理解", "二、翻译与写作"]);
  assert.deepEqual(headings(true), ["四、阅读理解", "五、翻译与写作"]);
  const xml = await wordXml(input);
  assert.match(xml, /一、阅读理解.*二、翻译与写作/s);
  assert.doesNotMatch(xml, /四、阅读理解|五、翻译与写作|Xylophone/);
  assert.match(xml, /The ferry follows.*Name the colour.*Blue/s);
  input.settings.sections[3].title = "四、海岸阅读";
  assert.deepEqual(headings(false), ["四、海岸阅读", "二、翻译与写作"]);
  assert.match(await wordXml(input), /四、海岸阅读/);
  const single = paper([first]);
  assert.deepEqual(childrenOf(printBlocks(single)[0].heading, "h2"), ["一、阅读理解"]);
  assert.match(await wordXml(single), /一、阅读理解/);
});

test("调整缩放再移题，题图与默认图注随新题号，原卷和自定义标签保持原意", async () => {
  const input = paper([first, second], { assetLayouts: { map: { ...defaultAssetLayout(1), scale: 120 } } });
  input.settings.sections.reverse();
  const reordered = printBlocks(input);
  assert.deepEqual(reordered.map(b => b.id), ["b", "q"]);
  assert.deepEqual(childrenOf(reordered[1].content, "figcaption"), ["第 2 题的图片"]);
  assert.match(await wordXml(input), /descr="第 2 题的图片"/);
  const original = printBlocks(input, true)[1];
  assert.equal(original.number, "31");
  assert.deepEqual(childrenOf(original.content, "figcaption"), ["第 31 题的图片"]);
  input.settings.assetLayouts.map.caption = "第 1 站至第 2 站水路示意图";
  assert.deepEqual(childrenOf(printBlocks(input)[1].content, "figcaption"), [input.settings.assetLayouts.map.caption]);
  assert.match(await wordXml(input), /descr="第 1 站至第 2 站水路示意图"/);
});

const cropBox = { x: 10, y: 20, width: 25, height: 30 };
function crop(id, page = 1, override = {}) {
  return { ...figure, id, page, sourceKey: "lab/page-" + page, url: "/api/files/" + id,
    cropKey: "lab/crop-" + id, bbox: cropBox, ...override };
}
function chemistry(n, assets) {
  return {
    ...item(attachSharedMaterial("判断反应" + n + "。", { firstNumber: "1", text: "观察以下实验装置。" }, String(n)).stem, ""),
    id: "lab-" + n, number: String(n), assets, source: { ...source, documentId: "lab", subject: "化学" },
  };
}
const picturesOf = rows => new Map(rows.flatMap(row => row.assets.filter(a => a.url).map(a => [a.id, images.get("map")])));
const drawings = xml => xml.match(/<w:drawing>/g)?.length ?? 0;
const visible = input => printBlocks(input).map(block => childrenOf(block.content, "figcaption"));

test("同组跨页化学图按首次实际引用出现，独立选题仍有图，答案图不参与去重", async () => {
  const rows = [
    chemistry(1, []),
    chemistry(2, [crop("a"), crop("answer-a", 1, { role: "answer" })]),
    chemistry(3, [crop("b"), crop("c", 2), crop("answer-b", 1, { role: "answer" })]),
    chemistry(4, [crop("d"), crop("e", 2), crop("f", 2, { bbox: { ...cropBox, x: 10.01 } })]),
  ];
  const snapshot = structuredClone(rows);
  const paperInput = paper(rows);
  const pictures = picturesOf(rows);
  assert.deepEqual(visible(paperInput), [[], ["第 2 题的图片"], ["第 3 题的图片"], ["第 4 题的图片"]]);
  const teacher = await wordXml(paperInput, pictures);
  assert.equal(drawings(teacher), 5);
  assert.match(teacher, /判断反应2。.*descr="第 2 题的图片".*判断反应3。.*descr="第 3 题的图片"/s);
  assert.equal(drawings(await wordXml({ ...paperInput, includeAnswers: false }, pictures)), 3);
  const alone = paper([rows[2]]);
  assert.equal(visible(alone)[0].length, 2);
  assert.equal(drawings(await wordXml(alone, pictures)), 3);
  assert.deepEqual(rows, snapshot);
});

test("跨来源、锚点、板块及手动插入其他题之后都重新展示所需图", async () => {
  const a = chemistry(1, [crop("a")]);
  const b = chemistry(2, [crop("b")]);
  const gap = { ...chemistry(3, []), stem: "另一道独立题。" };
  const pictures = picturesOf([a, b]);
  const section = (id, rows) => ({ id, title: "实验", questionIds: rows.map(q => q.id), defaultScore: 0 });
  for (const groups of [[[a, gap, b]], [[a], [b]],
    [[a, { ...b, source: { ...b.source, documentId: "lab-2" } }]],
    [[a, { ...b, stem: b.stem.replace("原题1起", "原题2起") }]],
    [[a, { ...b, stem: b.stem.replace("实验装置", "实验设备") }]]]) {
    const input = paper(groups.flat(), { sections: groups.map((rows, i) => section("s" + i, rows)) });
    assert.equal(visible(input).flat().length, 2);
    assert.equal(drawings(await wordXml(input, pictures)), 2);
  }
  const reverse = paper([a, b], { sections: [section("reverse", [b, a])] });
  assert.deepEqual(visible(reverse), [["第 1 题的图片"], []]);
});

test("无效定位、不同裁剪和人工图注不能互相覆盖，缺图不能占用后续引用", async () => {
  const a = chemistry(1, [crop("a")]);
  const b = chemistry(2, [crop("b")]);
  const count = (rows, layouts = {}) => sectionQuestionAssets(rows, layouts, asset => !!asset.url).flat().length;
  assert.equal(count([a, b]), 1);
  for (const invalid of [undefined, {}, { ...cropBox, width: 0 }, { ...cropBox, height: -1 }, { ...cropBox, x: -1 },
    { ...cropBox, y: 80 }, { ...cropBox, height: NaN }, { ...cropBox, x: "10" }]) {
    assert.equal(count([a, b].map(q => ({ ...q, assets: [crop(q.id, 1, { bbox: invalid })] }))), 2);
  }
  assert.equal(count([a, b].map(q => ({ ...q, assets: [crop(q.id, 0)] }))), 2);
  assert.equal(count([a, { ...b, assets: [crop("b", 1, { sourceKey: "different-page" })] }]), 2);
  for (const origin of ["imported", "generated"]) {
    const originSource = { ...a.source, origin, documentId: importedDocumentId(true) };
    assert.equal(count([a, b].map(q => ({ ...q, source: originSource }))), 2);
  }
  const custom = paper([a, b], { assetLayouts: { b: { ...defaultAssetLayout(2), caption: "变化后的温度曲线" } } });
  assert.deepEqual(visible(custom), [["第 1 题的图片"], ["变化后的温度曲线"]]);
  assert.equal(drawings(await wordXml(custom, picturesOf([a, b]))), 2);
  const absent = [{ ...a, assets: [crop("a", 1, { url: null })] }, b];
  assert.deepEqual(visible(paper(absent)), [[], ["第 2 题的图片"]]);
  const missing = await buildPaperDocx({ ...paper(absent), images: picturesOf(absent) });
  assert.deepEqual(missing.missingImages, ["1"]);
  assert.match(zipEntry(missing.bytes, "word/document.xml").toString(), /descr="第 2 题的图片"/);
});
