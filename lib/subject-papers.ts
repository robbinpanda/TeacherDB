import type { EducationStage } from "./education-taxonomy";
import type { PaperSection, PaperSettings, PaperTemplate, PaperTemplateSection } from "./paper-templates";
import type { QuestionWithSource } from "./types";
import { allQuestionTags, selectedParts } from "./question-parts.ts";
import { materialGroupKey } from "./material-groups.ts";
import { splitSharedMaterial } from "./shared-material.ts";

const foreign = ["听力与口语", "语言运用", "完形与选词", "阅读理解", "翻译与写作"];
const science = ["概念与应用", "实验与探究", "情境综合"];
const humanities = ["基础辨析", "材料研读", "综合论述"];
const practice = ["观察与辨识", "操作与表现", "创作与评价"];
const sectionNumbers = "一二三四五六七八九十";
export function subjectSections(subject: string, stage: EducationStage) {
  if (stage === "preschool") return ["听看与指认", "游戏与操作", "讲述与展示"];
  if (["英语", "第二外语"].includes(subject)) {
    if (stage === "primary") return ["听说活动", "词句与配对", "选词补全", "图文阅读", "看图表达"];
    if (stage === "vocational") return ["岗位会话", "职业用语", "语境选词", "工作文书阅读", "邮件与翻译"];
    if (stage === "higher") return ["听辨与报告", "学术表达", "语篇补全", "文献阅读", "翻译与写作"];
    if (stage === "adult") return ["情境交流", "日常用语", "语境补全", "实用阅读", "应用写作"];
    return foreign;
  }
  if (stage === "higher") return ["基本原理", "材料与方法", "研究与论证"];
  if (stage === "adult") return ["基础与识读", "场景应用", "综合实践"];
  if (stage === "vocational") return ["岗位规范", "工单与操作", "综合考核"];
  if (subject === "语文") return ["积累与运用", "古诗文阅读", "现代文阅读", "表达与写作"];
  if (subject === "地理") return ["地理概念", "读图与分析", "区域综合"];
  if (["物理", "化学", "生物", "科学"].includes(subject)) return science;
  if (["历史", "道德与法治", "思想政治"].includes(subject)) return humanities;
  if (["信息技术", "通用技术", "专业实务"].includes(subject)) return ["基础与识读", "分析与调试", "实践与设计"];
  if (subject === "数学") return ["数与运算", "图形与空间", "数据与应用", "综合探究"];
  return practice;
}

/** Suggestions only. Existing folders and teacher-defined titles are never renamed. */
export function paperFolderSuggestions(subject: string, stage: EducationStage) {
  const purposes = stage === "preschool" ? ["活动观察", "成长记录"] :
    stage === "vocational" ? ["岗位训练", "技能考核"] :
    stage === "higher" ? ["课程作业", "研讨课", "期末考核"] :
    stage === "adult" ? ["生活应用", "岗位训练", "阶段自评"] :
    stage === "primary" ? ["课堂活动", "单元练习", "错题复习"] : ["单元练习", "阶段测评", "错题复习"];
  return [...new Set([...subjectSections(subject, stage), ...purposes])];
}

export function teachingSectionIndex(group: QuestionWithSource[], subject: string, stage: EducationStage) {
  // A book title or school-specific usage label can mention a different task.
  // Keep old, unprefixed content tags and the pedagogical facets used for placement.
  const tags = group.flatMap(allQuestionTags)
    .filter(tag => !tag.includes("·") || /^(任务|能力|材料|语法|内容)·/.test(tag)).join(" ");
  const shared = group.length > 1 || !!splitSharedMaterial(group[0].stem);
  const open = group.some(q => q.type === "answer");
  if (stage === "preschool") return /口述|讲述|展示|表达/.test(tags) ? 2 : /操作|游戏|动作/.test(tags) ? 1 : 0;
  if (["英语", "第二外语"].includes(subject)) {
    if (/听力|听辨|口语|音频|会话|听指令|情景对话/.test(tags)) return 0;
    if (/语法填空/.test(tags)) return 1;
    if (/选句填空|七选五/.test(tags)) return 3;
    if (/完形|选词填空|词库/.test(tags)) return 2;
    if (/翻译|写作|书面表达|续写|邮件|摘要|看图写话/.test(tags)) return 4;
    return shared || /阅读|选句|七选五|主旨|推理判断|猜词|段落衔接|出行信息/.test(tags) ? 3 : 1;
  }
  if (["higher", "adult", "vocational"].includes(stage)) {
    if (/答辩|论证|设计|评估|评价|项目|综合|研究/.test(tags)) return 2;
    return shared || open || /识读工单|工单|实操|操作|实验|调试|演示|实践|场景|应用/.test(tags) ? 1 : 0;
  }
  if (subject === "语文") {
    if (/文言|古诗|诗歌/.test(tags)) return 1;
    if (/作文|写作|习作|看图写话/.test(tags)) return 3;
    return shared || /阅读|赏析|文本/.test(tags) ? 2 : 0;
  }
  if (subject === "数学") {
    if (shared || /证明|探究|综合/.test(tags)) return 3;
    if (/几何|图形|图像|空间|三角形|四边形|圆|梯形|正多边形|平面向量|轴对称|作图/.test(tags)) return 1;
    return /统计|概率|应用|数据|中位数|众数|方差|平均数/.test(tags) ? 2 : 0;
  }
  if (subject === "地理") {
    if (shared || /区域比较|区域认知|区位分析|综合分析|野外考察/.test(tags)) return 2;
    return /读图|地图|等值线|气候图|图表|影像|照片|示意图|剖面图|空间定位/.test(tags) ? 1 : 0;
  }
  const plan = subjectSections(subject, stage);
  if (plan === science) return shared || /情境综合/.test(tags) ? 2 : /实验|探究|测量|装置/.test(tags) ? 1 : 0;
  if (plan === humanities) return /论述|论证/.test(tags) ? 2 : shared || /材料|史料|地图|案例/.test(tags) ? 1 : 0;
  return /设计|创作|创编|评价|项目/.test(tags) ? 2 : shared || open || /操作|调试|演奏|表现/.test(tags) ? 1 : 0;
}

/** Use exactly the same fallback to the whole item as print and Word export. */
export function paperSelection(questions: QuestionWithSource[], selections: PaperSettings["partSelections"]) {
  return questions.map(q => selectedParts(q, selections?.[q.id]).question);
}

/** Reclassify only the edited material group. Do not rebuild the teacher's
 * sections, undo explicit moves, or bring a manually split passage back together. */
export function sectionsAfterPartChoice(
  sections: PaperSection[], current: QuestionWithSource[], changed: QuestionWithSource,
  arrange: (group: QuestionWithSource[]) => PaperSection[], manual: ReadonlySet<string>,
) {
  const key = materialGroupKey(changed);
  const group = current.filter(q => q.id === changed.id || (key && materialGroupKey(q) === key));
  if (!group.length || group.some(q => manual.has(q.id))) return sections;
  const from = arrange(group).find(s => s.questionIds.length);
  const to = arrange(group.map(q => q.id === changed.id ? changed : q)).find(s => s.questionIds.length);
  if (!from || !to || from.id === to.id) return sections;
  const source = sections.find(s => s.id === from.id);
  const target = sections.find(s => s.id === to.id);
  if (!source || source.title !== from.title || (target ? target.title !== to.title : to.id !== "material-mixed")) return sections;
  const members = new Set(group.map(q => q.id));
  const position = source.questionIds.findIndex(id => members.has(id));
  if (position < 0) return sections;
  const ordered = source.questionIds.slice(position, position + members.size);
  if (ordered.length !== members.size || !ordered.every(id => members.has(id))) return sections;
  const next = sections.map(section => {
    if (section === source) return { ...section, questionIds: section.questionIds.filter(id => !members.has(id)) };
    if (section === target) return { ...section, questionIds: [...section.questionIds, ...ordered] };
    return section;
  });
  if (!target) next.push({ ...to, questionIds: ordered });
  return next;
}

/** Only generated titles follow the visible section order. Teachers' headings stay verbatim. */
export function paperSectionTitle(section: PaperSection, settings: PaperSettings, visibleIndex: number) {
  if (typeof section.id !== "string") return section.title;
  const index = Number(section.id.match(/^teaching-(\d+)$/)?.[1]);
  if (!Number.isInteger(index)) return section.title;
  const name = subjectSections(settings.subject, settings.stage)[index];
  if (!name || section.title !== sectionNumbers[index] + "、" + name) return section.title;
  return (sectionNumbers[visibleIndex] ?? String(visibleIndex + 1)) + "、" + name;
}

export function subjectPaperTemplate(subject: string, stage: EducationStage, base: PaperTemplate): PaperTemplate {
  const titles = subjectSections(subject, stage);
  const sections: PaperTemplateSection[] = titles.map((title, index) => ({
    id: "teaching-" + index, title: sectionNumbers[index] + "、" + title, scoreDetail: "",
    defaultScore: 0, acceptedTypes: ["single", "multiple", "fill", "answer"],
  }));
  return { ...base, id: "teaching-" + stage + "-" + subject, subject, stage, name: subject + " · 按教学任务组卷",
    description: "按照任务与材料分节，同组连排，分值由教师设置。",
    config: { ...base.config, byTeachingTask: true, sections, notice: "", infoFields: ["姓名", "班级"] } };
}
