import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catalogCsv, teachingCatalog } from "../lib/teaching-catalog.ts";
import { gradeStageRules, educationStages, contextualPresetTags, subjects } from "../lib/education-taxonomy.ts";
import { paperFolderSuggestions, subjectSections, teachingSectionIndex } from "../lib/subject-papers.ts";
import { builtInTeachingSkill } from "../lib/teaching-skill-catalog.ts";
import { tagFacet } from "../lib/teaching-tags.ts";

test("公开 CSV 与内置目录相同，所有年级和学科均可照表组卷", () => {
  const csv = catalogCsv();
  assert.equal(readFileSync(new URL("../public/teaching-tags.csv", import.meta.url), "utf8").replaceAll("\r\n", "\n"), csv);
  assert.ok(csv.startsWith("\ufeff"));
  const catalog = teachingCatalog();
  assert.equal(catalog.length, subjects.length * educationStages.length);
  assert.equal(catalog.length, 140);
  assert.equal(new Set(catalog.map(r => r.label + r.subject)).size, catalog.length);
  assert.equal(csv.trimEnd().split("\n").length, catalog.length + 1);
  assert.equal(catalog.reduce((count, r) => count + r.grades.length, 0), 520);
  for (const row of catalog) {
    const { stage, subject, tags, grades, activity, sections, folders } = row;
    assert.deepEqual(new Set(Object.values(tags).flat()), new Set(contextualPresetTags(subject, stage)));
    for (const [facet, list] of Object.entries(tags)) assert.ok(list.every(name => tagFacet(name) === facet));
    assert.ok(tags.任务.includes("任务·" + activity));
    assert.ok(folders.length && sections.length);
    assert.deepEqual([...sections, ...folders], paperFolderSuggestions(subject, stage));
    for (const grade of grades) assert.ok(builtInTeachingSkill(subject, grade).includes(activity));
    for (const name of Object.values(tags).flat()) {
      const index = teachingSectionIndex([{ type: "fill", tags: [name], stem: "示例" }], subject, stage);
      assert.ok(sections[index], subject + stage + name);
    }
  }
  for (const subject of subjects) {
    assert.equal(new Set(catalog.filter(r => r.subject === subject).map(r => r.activity)).size, gradeStageRules.length);
  }
});

test("学段切换时保留学科特点，阶段目标决定分区", () => {
  function heading(subject, stage, name) {
    const index = teachingSectionIndex([{ type: "answer", tags: ["任务·" + name], stem: "独立问题" }], subject, stage);
    return subjectSections(subject, stage)[index];
  }
  assert.equal(heading("英语", "primary", "看图写话"), "看图表达");
  assert.equal(heading("英语", "vocational", "回复客户邮件"), "邮件与翻译");
  assert.equal(heading("英语", "higher", "文献阅读"), "文献阅读");
  assert.equal(heading("英语", "adult", "提取出行信息"), "实用阅读");
  assert.equal(heading("科学", "higher", "评价研究设计"), "研究与论证");
  assert.equal(heading("专业实务", "vocational", "按工单完成操作"), "工单与操作");
  assert.equal(heading("美术", "adult", "编排图文版面"), "场景应用");
  assert.equal(heading("数学", "preschool", "游戏"), "游戏与操作");
});
