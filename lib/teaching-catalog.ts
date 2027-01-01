import { educationStages, gradesByStage, contextualPresetTags, subjects } from "./education-taxonomy.ts";
import { teachingActivity } from "./teaching-activities.ts";
import { paperFolderSuggestions, subjectSections } from "./subject-papers.ts";
import { tagFacet } from "./teaching-tags.ts";

const facets = ["内容", "任务", "能力", "材料", "要求", "情境", "用途", "语法", "课程标准"] as const;

// Pure built-ins only. The downloadable guide never contains profile, school,
// student, user-created tags or text from uploaded material.
export function teachingCatalog() {
  return educationStages.flatMap(({ value: stage, label }) => subjects.map(subject => {
    const tags = contextualPresetTags(subject, stage);
    const sections = subjectSections(subject, stage);
    const folders = paperFolderSuggestions(subject, stage).filter(name => !sections.includes(name));
    const grouped = Object.fromEntries(facets.map(facet => [facet, tags.filter(tag => tagFacet(tag) === facet)]));
    return { stage, label, subject, grades: gradesByStage[stage], activity: teachingActivity(subject, stage),
      folders, sections, tags: grouped };
  }));
}

export function catalogCsv() {
  const header = ["学段", "学科", "年级或学习阶段", "活动示例", "用途文件夹", "组卷分区及分区文件夹", ...facets, "按原文补充"];
  const body = teachingCatalog().map(item => [
    item.label, item.subject, item.grades.join("、"), item.activity, item.folders.join("、"), item.sections.join("、"),
    ...facets.map(facet => item.tags[facet].join("、")),
    ["英语", "第二外语"].includes(item.subject) ? "词汇·单词、词组·连续短语、生词·教师标注、文内高频·原文至少三次" : "",
  ]);
  return "\ufeff" + [header, ...body].map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(",")).join("\n") + "\n";
}
