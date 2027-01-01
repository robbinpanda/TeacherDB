import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { require as tsxRequire } from "tsx/cjs/api";
import { extendMaterial } from "../lib/material-supplement.ts";
import { planPaperFigures } from "../lib/paper-figures.ts";
import { paginatePaper } from "../lib/paper-pagination.ts";
import { defaultAssetLayout, normalizePaperSettings } from "../lib/paper-templates.ts";
import { attachSharedMaterial } from "../lib/shared-material.ts";
import { buildPaperDocx } from "../lib/word-export.ts";
import { zipEntry } from "./helpers/zip-entry.mjs";

// Resolve the actual Next image component (a CommonJS default export) in Node.
const { PaperPrintable } = tsxRequire("../components/PaperPrintable.tsx", import.meta.url);

function picture(id, label = "", fields = {}) {
  return { id, url: "/api/files/" + id, kind: "figure", role: "question", width: 165, height: 95, label, ...fields };
}
const options = ["B", "A", "D", "C"].map(key => ({ key, content: key === "D" ? "$H_2O$ 溶液" : "见选项图" }));
const shuffled = [picture("c", "选项 Ｃ"), picture("d", "选项D"), picture("a", "选项A图"), picture("b", "B选项")];
const solution = picture("solution", "选项A", { role: "answer" });
function paper(assets, extra = {}, settings = {}) {
  const questions = [{
    id: "q1", number: "11", stem: "选择对应的结构式。", type: "single", options, assets, tags: [],
    answer: "密封答案", analysis: "教师解析[[image:1]][[image:1]]",
    source: { documentId: "experiment", subject: "化学", grade: "高一" }, ...extra,
  }];
  return { questions, settings: normalizePaperSettings(settings, questions), title: "结构练习", subtitle: "", includeAnswers: false };
}
function plan({ questions: [question], settings }) {
  return planPaperFigures(question, question.assets, "1", settings, a => !!a.url);
}
function preview(input) {
  const blocks = PaperPrintable(input).props.children.find(node => node.props.blocks).props.blocks;
  const html = blocks.map(b => renderToStaticMarkup(b.content)).join("");
  return { blocks, html };
}
async function docx(input) {
  // Distinct bytes let us check the actual image in each option cell, not just its label.
  const images = new Map();
  for (const [i, { id, width, height, url }] of input.questions.flatMap(q => q.assets).entries()) {
    if (!url) continue;
    const data = await sharp({ create: { width, height, channels: 3, background: { r: i * 15 % 255, g: 110, b: 70 } } }).png().toBuffer();
    images.set(id, { data, width, height, type: "png" });
  }
  const { bytes, missingImages } = await buildPaperDocx({ ...input, images });
  const xml = zipEntry(bytes, "word/document.xml").toString();
  const relations = zipEntry(bytes, "word/_rels/document.xml.rels").toString().match(/<Relationship [^>]+>/g);
  const imageBytes = cell => {
    const id = cell.match(/r:embed="([^"]+)"/)[1];
    const relation = relations.find(r => r.includes('Id="' + id + '"'));
    return zipEntry(bytes, "word/" + relation.match(/Target="([^"]+)"/)[1]);
  };
  return { images, xml, missingImages, imageBytes };
}

test("图形选项按原选项顺序绑定，网页与 DOCX 内嵌图逐一对应，图文和公式同时保留", async () => {
  const input = paper([...shuffled, solution]);
  const original = structuredClone(input);
  const { html } = preview(input);
  const { images, xml, missingImages, imageBytes } = await docx(input);
  const cells = xml.match(/<w:tc>.*?<\/w:tc>/gs);
  assert.equal(cells.length, 4);
  assert.deepEqual(missingImages, []);
  assert.deepEqual([...html.matchAll(/data-option-key="(.)"/g)].map(m => m[1]), ["B", "A", "D", "C"]);
  assert.deepEqual([...html.matchAll(/<img [^>]*src="\/api\/files\/([^"]+)"/g)].map(m => m[1]), ["b", "a", "d", "c"]);
  for (const [i, { key }] of options.entries()) {
    assert.ok(cells[i].includes(">" + key + ". </w:t>"));
    assert.ok(cells[i].includes('descr="第 1 题选项 ' + key + '"'));
    assert.deepEqual(imageBytes(cells[i]), images.get(key.toLowerCase()).data);
  }
  assert.equal(xml.match(/<w:drawing>/g).length, 4);
  assert.equal(xml.match(/<w:cantSplit\/>/g).length, 2);
  assert.equal(xml.match(/<w:tblLayout w:type="fixed"\/>/g).length, 2);
  assert.match(cells[2], /<m:oMath>.*溶液.*<w:drawing>/s);
  assert.match(html, /data-option-key="D".*class="katex".*溶液.*\/files\/d/s);
  assert.doesNotMatch(xml + html, /见选项图|密封答案|教师解析|\/files\/solution/);
  assert.deepEqual(input, original);

  const teacher = { ...input, includeAnswers: true };
  assert.equal(preview(teacher).html.match(/<img [^>]*\/files\/solution/g).length, 1);
  const answers = await docx(teacher);
  assert.equal(answers.xml.match(/<w:drawing>/g).length, 5);
  assert.match(answers.xml, /密封答案.*教师解析.*<w:drawing>/s);
});

test("只省略有图选项的纯占位，缺图、缺标签和诊断文字不能按数组下标误绑定", async () => {
  const input = paper([picture("a", "选项A", { url: null }), picture("b", "B选项"), picture("c", "C"),
    picture("hidden", "正确选项A，答案是蓝色"), picture("d", "选项D（正确）")]);
  assert.deepEqual(plan(input).optionRows.flat().map(o => o.picture?.asset.id), ["b", undefined, undefined, undefined]);
  const { xml, missingImages } = await docx(input);
  const { html } = preview(input);
  assert.deepEqual(missingImages, ["1"]);
  for (const result of [xml, html]) {
    assert.equal(result.match(/见选项图/g).length, 2);
    assert.doesNotMatch(result, /正确|答案是蓝色/);
  }
  assert.equal(xml.match(/<w:drawing>/g).length, 4);
  assert.equal(html.match(/<img /g).length, 4);
});

test("重复键或重复标签不擅自挑图，重复资产只出一次，保留教师放置与图注", async () => {
  const duplicates = paper([picture("a1", "选项A"), picture("a2", "A选项"), shuffled[3], shuffled[3]]);
  assert.deepEqual(plan(duplicates).optionRows.flat().map(o => o.picture?.asset.id), ["b", undefined, undefined, undefined]);
  assert.equal(preview(duplicates).html.match(/<img /g).length, 3);
  const sameKeys = paper(shuffled, { options: [{ key: "A", content: "甲" }, { key: "ａ", content: "乙" }] });
  assert.deepEqual(plan(sameKeys).optionRows, []);
  assert.equal(plan(sameKeys).before.flat().length, 4);
  const layout = { ...defaultAssetLayout(3), caption: "实验室手绘图", scale: 115, x: 8, y: 7, placement: "before-answer" };
  const input = paper(shuffled, {}, { assetLayouts: { c: layout, b: defaultAssetLayout(9) } });
  assert.deepEqual(plan(input).after.flat().map(f => f.asset.id), ["c"]);
  const { html } = preview(input);
  const { xml } = await docx(input);
  assert.match(html, /data-option-key="C".*见选项图.*translate\(8px, 7px\) scale\(1\.15\).*实验室手绘图/s);
  assert.match(xml, /C\. .*见选项图.*<w:t[^>]*>第 1 题选项 C · 实验室手绘图<\/w:t>/s);
  assert.equal(xml.match(/<w:drawing>/g).length, 4);
});

test("六幅小图按行分页，图号保留且不输出自由说明，题干、作答区只出现一次", async () => {
  const assets = Array.from({ length: 6 }, (_, i) => picture("fig" + i,
    i ? "结构式为正确答案" : "图7乙：提示答案", { height: 210 }));
  const input = paper(assets, { type: "answer", options: [] }, {
    style: { orientation: "landscape", marginTop: 45, marginBottom: 45 },
    answerSpaces: { q1: 310 },
  });
  const { blocks, html } = preview(input);
  assert.deepEqual(plan(input).before.map(row => row.map(f => f.asset.id)), [["fig0", "fig1"], ["fig2", "fig3"], ["fig4", "fig5"]]);
  assert.equal(html.match(/paper-figure-row/g).length, 3);
  assert.equal(html.match(/paper-question-line/g).length, 1);
  assert.equal(html.match(/<img /g).length, 6);
  assert.deepEqual(blocks.map(b => [b.answer, b.minimumBlank]), [[false, 0], [false, 0], [true, 310]]);
  assert.match(renderToStaticMarkup(blocks[1].heading), /第 1 题（续）/);
  const pages = paginatePaper(blocks.map((b, i) => ({ ...b, contentHeight: i ? 175 : 210, headingHeight: 28 })), 420, 120, 24);
  const placed = pages.flatMap(p => p.columns.flat());
  assert.deepEqual(placed.filter(item => !item.continuation).map(item => item.index), [0, 1, 2]);
  assert.equal(placed.reduce((sum, item) => sum + item.blank, 0), 310);
  const { xml } = await docx(input);
  assert.equal(xml.match(/<w:cantSplit\/>/g).length, 3);
  assert.equal(xml.match(/<w:drawing>/g).length, 6);
  assert.match(xml, /<w:t[^>]*>第 1 题 · 图7乙<\/w:t>.*第 1 题 · 配图 6/s);
  assert.doesNotMatch(html + xml, /正确答案|提示答案/);
  const large = plan(paper([assets[0], picture("t", "表2", { kind: "table" }), assets[1], picture("wide", "通式", { width: 890 })]));
  assert.deepEqual(large.before.map(row => row.length), [1, 1, 1, 1]);
});

test("共用图和补充图按实际引用去重，独立抽题还原上下文，选项图各归本题", async () => {
  const base = "用下述装置记录温度。";
  const added = extendMaterial(base, "2", { throughNumber: "3", text: "另取少量样品。" });
  const crop = (id, x, label) => picture(id, label, { page: 1, sourceKey: "experiment/one", bbox: { x, y: 5, width: 8, height: 8 } });
  const questions = ["1", "2", "3"].map(number => ({
    ...paper([]).questions[0], id: "q" + number, number,
    stem: attachSharedMaterial("判断第" + number + "组。", { firstNumber: "1", text: number === "1" ? base : added }, number).stem,
    assets: [
      crop("base" + number, 5, "【共用图】图1：不应透出"),
      ...(number === "1" ? [] : [crop("supp" + number, 15, "【补充图】图2：不应透出")]),
      ...shuffled.map(p => picture(p.id + number, p.label)),
    ],
  }));
  for (const rows of [questions, [questions[0]], [questions[2]]]) {
    const input = { ...paper([]), questions: rows, settings: normalizePaperSettings({}, rows) };
    const { html } = preview(input);
    const { xml } = await docx(input);
    const supplemented = rows.some(row => row.number !== "1");
    const count = 1 + Number(supplemented) + rows.length * 4;
    assert.equal(html.match(/<img /g).length, count);
    assert.equal(xml.match(/<w:drawing>/g).length, count);
    const cells = xml.match(/<w:tc>.*?<\/w:tc>/gs);
    assert.equal(cells.filter(cell => /题选项 [A-D]/.test(cell)).length, rows.length * 4);
    assert.equal(cells.length, rows.length * 4 + (rows.length === 1 && supplemented ? 2 : 0));
    for (const result of [html, xml]) {
      assert.equal(result.split(base).length, 2);
      assert.equal(result.split("另取少量样品。").length, supplemented ? 2 : 1);
      assert.match(result, /共用图（图1）.*题选项 B/s);
      if (supplemented) assert.match(result, /补充图（图2）.*题选项 B/s);
      assert.doesNotMatch(result, /不应透出|见选项图|【补充材料·卷内/);
    }
  }
});

test("窄栏长题干可在完整句子后续排，分值、编号、填空与公式各保留一次", () => {
  const stem = "观察图中六种不同结构，分别描述其几何特点。".repeat(13) + "计算 $a+b$。";
  const input = paper(Array.from({ length: 6 }, (_, i) => picture("fig" + i)), { type: "fill", stem, options: [] },
    { style: { columns: 2, bodySize: 14, lineHeight: 2, marginLeft: 25, marginRight: 25 } });
  const { blocks, html } = preview(input);
  assert.ok(blocks.length >= 3);
  assert.equal(html.match(/观察图中六种不同结构/g).length, 13);
  assert.equal(html.match(/<b>1\.<\/b>/g).length, 1);
  assert.equal(html.match(/class="paper-fill-blank"/g).length, 1);
  assert.equal(html.match(/class="paper-question-score"/g).length, 1);
  assert.equal(html.match(/class="katex"/g).length, 1);
  assert.equal(html.match(/<img /g).length, 6);
});

test("限范围材料图可单独抽取，图签保留原图号，省去内部卷内范围与解题提示", async () => {
  const input = paper([...shuffled, picture("local", "【材料图·卷内至27】 图4甲：答案应选B")]);
  const { html } = preview(input);
  const { xml } = await docx(input);
  assert.equal(html.match(/<img /g).length, 5);
  assert.equal(xml.match(/<w:drawing>/g).length, 5);
  assert.match(html, /<figcaption>第 1 题 · 材料图（图4甲）<\/figcaption>.*data-option-key="B"/s);
  assert.match(xml, /<w:t[^>]*>第 1 题 · 材料图（图4甲）<\/w:t>.*题选项 B/s);
  assert.doesNotMatch(html + xml, /卷内至|答案应选B|见选项图/);
});
