import test from "node:test";
import assert from "node:assert/strict";
import { presetTags } from "../lib/education-taxonomy.ts";
import { normalizeStreamedQuestion } from "../lib/document-extraction.ts";
import { subjectHints, visualTags } from "../lib/subject-topics.ts";
import { subjectSections, teachingSectionIndex } from "../lib/subject-papers.ts";

test("学科细标签只用对应范围、当前题和对应小问中的依据", () => {
  const math = new Set(presetTags("数学", "middle"));
  assert.deepEqual(subjectHints("数学", "合并同类项。 A.平面向量 B.方程组", math), ["同类项"]);
  assert.deepEqual(subjectHints("数学", "请选择。①求定义域 ②求中位数", math), []);
  assert.deepEqual(subjectHints("数学", "求解方程组", new Set(presetTags("数学", "primary"))), []);
  assert.deepEqual(subjectHints("英语", "讨论方程组", math), []);
  assert.deepEqual(subjectHints("数学", "用向量表示。", math), ["平面向量"]);
  const q = normalizeStreamedQuestion({
    number: "1", type: "answer", firstLinePage: 1, tags: ["数与式"],
    sharedMaterial: { firstNumber: "1", text: "在定义域复习课上进行两项独立练习。" },
    stem: "完成练习。\n（1）解方程组。\n（2）将多项式因式分解。",
    answer: "中位数", options: [{ key: "A", content: "分式方程" }],
    parts: ["1", "2"].map(key => ({ key, type: "answer", tags: [] })),
  }, { pageCount: 1, subject: "数学", allowedTags: [...math] });
  assert.deepEqual(q.tags, ["数与式"]);
  assert.deepEqual(q.parts.map(p => p.tags), [["方程组"], ["因式分解"]]);
});

test("地理内容与材料可分别筛选，按任务、图表和区域综合编排", () => {
  const geo = new Set(presetTags("地理", "high"));
  const tags = subjectHints("地理", "请依据等高线地形图，判断岩溶地貌的分布。", geo);
  assert.ok(tags.includes("喀斯特地貌") && tags.includes("材料·等值线图"));
  const section = values => subjectSections("地理", "high")[teachingSectionIndex([{ tags: values, stem: "比较区域。" }], "地理", "high")];
  assert.equal(section(tags), "读图与分析");
  assert.equal(section(["岩石"]), "地理概念");
  assert.equal(section(["任务·区位分析"]), "区域综合");
  assert.ok(subjectHints("地理", "解释对流层里的现象", geo).includes("大气分层"));
});

test("题图只能补材料类型，不凭答案图、图形选项或图注猜测学科内容", () => {
  const math = new Set(presetTags("数学", "middle"));
  const figure = (label, role = "question", kind = "figure") => ({ label, role, kind });
  assert.deepEqual(visualTags(["统计"], [figure("折线图"), figure("条形图")], math), ["统计", "材料·统计图"]);
  assert.deepEqual(visualTags([], [figure("向量示意图"), figure("坐标系")], math), ["材料·示意图", "材料·坐标系"]);
  assert.deepEqual(visualTags([], [figure("选项A", "question", "graph"), figure("函数图像", "answer")], math), []);
  assert.deepEqual(visualTags([], [figure("函数图像")], new Set(["函数"])), []);
  assert.deepEqual(visualTags([], [figure("等高线地形图")], new Set(presetTags("地理", "high"))), ["材料·等值线图"]);
});
