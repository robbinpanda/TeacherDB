import { teachingActivity } from "./teaching-activities.ts";
import type { EducationStage, EducationSubject } from "./education-taxonomy.ts";

/** These are teaching suggestions, not a curriculum or a judgement about a learner. */
export const generalTeachingTags = {
  用途: ["课前诊断", "课堂练习", "单元复习", "错因辨析", "迁移拓展"],
  要求: ["识记", "理解", "应用", "分析", "评价", "创造"],
  材料: ["共用材料", "短文", "多文本", "非连续性文本", "图表", "实物", "音频", "视频"],
  任务: ["判断", "配对", "排序", "简答", "操作", "口述", "开放探究"],
  能力: ["提取信息", "比较归纳", "解释原因", "证据推理", "表达交流"],
  情境: ["日常生活", "校园", "社会", "自然环境", "科技", "职业实践"],
};
export const stageSkills: Record<EducationStage, string[]> = {
  preschool: ["听指令", "看图指认", "游戏观察", "动作模仿"],
  primary: ["图文对应", "具体操作", "分步表达", "生活应用"],
  middle: ["概念辨析", "多步推理", "变量分析", "材料整合"],
  high: ["模型迁移", "综合论证", "跨文本比较", "方案评价"],
  vocational: ["识读工单", "规范操作", "过程检查", "故障判断"],
  higher: ["理论推导", "文献研读", "研究设计", "批判性评价"],
  adult: ["生活沟通", "岗位应用", "经验迁移", "项目实践"],
};
type Profile = { 任务: string[]; 能力: string[]; 材料: string[] };
export const subjectSkills: Record<EducationSubject, Profile> = {
  英语: { 任务: ["听力理解", "词义辨析", "语法填空", "选词填空", "完形填空", "阅读理解", "选句填空", "七选五", "任务型阅读", "概要写作", "翻译", "书面表达", "读后续写"], 能力: ["细节定位", "主旨概括", "推理判断", "词义猜测", "标题选择", "指代判断", "作者意图", "举例作用", "论证方式", "篇章衔接", "固定搭配", "语境选词", "听辨信息", "信息整合"], 材料: ["对话", "记叙文", "说明文", "议论文", "应用文", "广告公告", "词库"] },
  语文: { 任务: ["识字正音", "积累默写", "语言运用", "古诗鉴赏", "文言翻译", "现代文阅读", "整本书阅读", "写作"], 能力: ["字形辨析", "概括段意", "细节定位", "修辞赏析", "人物分析", "说明方法", "论证分析", "观点比较", "审题立意"], 材料: ["诗歌", "文言文", "记叙文", "说明文", "议论文", "小说", "散文"] },
  数学: { 任务: ["口算", "列式计算", "应用题", "作图", "证明", "建模"], 能力: ["运算求解", "空间想象", "逻辑推理", "数形结合", "分类讨论", "数据分析"], 材料: ["几何图", "函数图像", "统计图", "方格图", "坐标系", "示意图", "界面截图"] },
  科学: { 任务: ["观察记录", "实验探究", "方案设计"], 能力: ["分类观察", "提出假设", "控制变量", "解释现象", "改进方案"], 材料: ["观察日志", "装置图", "数据表"] },
  物理: { 任务: ["估测", "作图", "实验探究", "计算", "情境综合", "定性分析"], 能力: ["受力分析", "读数", "单位换算", "建立模型", "控制变量", "误差分析", "电路故障判断", "图像分析"], 材料: ["电路图", "运动图像", "装置图", "数据表"] },
  化学: { 任务: ["不定项选择", "方程式书写", "物质推断", "实验探究", "流程分析", "定量计算"], 能力: ["守恒分析", "现象判断", "变量控制", "证据推断", "实验设计", "方案评价", "反应条件分析", "结构推断", "滴定终点判断", "定量关系分析"], 材料: ["装置图", "流程图", "结构式", "数据表"] },
  生物: { 任务: ["识图", "实验探究", "遗传推演", "情境综合"], 能力: ["结构与功能", "对照实验", "曲线解读", "读表分析", "因果推断", "方案评价"], 材料: ["显微图", "系谱图", "食物网", "生长曲线", "数据表"] },
  历史: { 任务: ["年代排序", "史料分析", "历史论述"], 能力: ["时空定位", "史料实证", "立场辨析", "因果解释", "比较变迁"], 材料: ["史料", "年表", "历史地图", "实物史料"] },
  地理: { 任务: ["读图", "区域比较", "区位分析", "野外考察"], 能力: ["空间定位", "读图判向", "区域认知", "过程分析", "人地协调"], 材料: ["地图", "等值线图", "气候图", "遥感影像", "景观照片", "示意图", "地形剖面图"] },
  道德与法治: { 任务: ["情境判断", "案例分析", "观点辨析"], 能力: ["规则理解", "权利义务辨析", "价值判断", "提出建议"], 材料: ["案例", "漫画", "条文"] },
  思想政治: { 任务: ["观点辨析", "议题论证", "材料分析"], 能力: ["概念辨析", "联系实际", "政策解读", "辩证思考"], 材料: ["时事", "条文", "统计图"] },
  信息技术: { 任务: ["程序阅读", "代码补全", "上机操作", "算法设计"], 能力: ["抽象建模", "跟踪执行", "调试纠错", "数据处理"], 材料: ["源代码", "流程图", "数据表", "界面截图"] },
  音乐: { 任务: ["听辨", "视唱", "演奏", "创编"], 能力: ["节奏模仿", "音色辨识", "作品鉴赏", "合作表现"], 材料: ["谱例", "演出片段"] },
  美术: { 任务: ["作品鉴赏", "临摹", "创意设计"], 能力: ["观察造型", "色彩搭配", "图像解读", "构图分析"], 材料: ["作品图", "草图"] },
  体育与健康: { 任务: ["动作示范", "技能测评", "规则判断"], 能力: ["动作协调", "战术判断", "自我监测"], 材料: ["动作序列", "比赛片段"] },
  劳动: { 任务: ["制作", "操作演示", "成果展示"], 能力: ["工具选择", "流程规划", "质量检验"], 材料: ["步骤图", "任务单"] },
  通用技术: { 任务: ["制图", "技术试验", "设计方案"], 能力: ["识图", "设计分析", "方案优化"], 材料: ["工程图", "模型"] },
  第二外语: { 任务: ["听力理解", "阅读理解", "情境会话", "翻译", "书面表达"], 能力: ["语音辨识", "语境选词", "推理判断", "篇章衔接"], 材料: ["对话", "应用文", "短篇故事"] },
  专业实务: { 任务: ["实操", "案例分析", "项目答辩"], 能力: ["流程规划", "工具选择", "质量检验", "沟通协作"], 材料: ["工单", "技术文档", "评分量规"] },
  综合实践: { 任务: ["调查", "观察记录", "项目展示"], 能力: ["问题发现", "协作探究", "反思改进"], 材料: ["活动记录", "任务单", "评分量规"] },
};

export function teachingTags(subject: EducationSubject, stage: EducationStage) {
  const profile = subjectSkills[subject];
  const tags = Object.entries(generalTeachingTags).flatMap(([facet, values]) => {
    const extra = Object.hasOwn(profile, facet) ? profile[facet as keyof Profile] : [];
    return [...new Set([...extra, ...values])].map(value => facet + "·" + value);
  });
  const grammar = subject === "英语" && stage !== "preschool"
    ? (stage === "primary" ? ["名词", "代词", "介词", "时态", "疑问句"] :
        ["时态语态", "非谓语动词", "主谓一致", "名词性从句", "定语从句", "状语从句", "连接词", "介词", "代词", "情态动词", "比较等级", "词形转换"])
    : [];
  return [...new Set(["任务·" + teachingActivity(subject, stage), ...tags, ...stageSkills[stage].map(value => "能力·" + value), ...grammar.map(value => "语法·" + value)])];
}

export function tagFacet(name: string) {
  const prefix = name.split("·", 1)[0];
  return name.includes("·") && ["任务", "能力", "要求", "材料", "情境", "用途", "语法", "词汇", "词组", "生词", "文内高频", "教材", "地区", "课程标准"].includes(prefix) ? prefix : "内容";
}

export function subjectFocus(subject: EducationSubject) {
  const p = subjectSkills[subject];
  return "核对" + p.材料.join("、") + "与任务的对应关系，区分" + p.任务.join("、") + "。缺少依赖材料时标记复核。";
}

const stopWords = new Set(("a an the for and that there these those their theirs her she his him its this then them was are you your our ours ours will would could should might must has have had did does not can how why who what when where which whose with from into they about many much some more such one two other each only than most also all but just out over under were may been being like because even very after before through both well still any first another people said says").split(" "));
// Match complete alphabetic tokens, including accented Latin, Greek and
// Cyrillic. Do not split an accented word into apparently frequent fragments.
const words = /[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu;
export function wordCounts(passage: string) {
  const counts = new Map<string, number>();
  const lowercase = new Set<string>();
  for (const [word] of passage.normalize("NFC").matchAll(words)) {
    const key = word.toLowerCase();
    if (key.length < 3 || key.length > 26 || !/\p{Ll}/u.test(key) || /\p{Lo}/u.test(key) || stopWords.has(key)) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (key === word) lowercase.add(key);
  }
  // Exclude likely proper names and acronyms. Count exact surface forms, not lemmas.
  return [...counts].filter(([word]) => lowercase.has(word)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function frequentWords(passage: string) {
  return wordCounts(passage).filter(([, count]) => count >= 3).slice(0, 5);
}

export function lexicalTag(tag: string, text: string, passage: string, teacher = false) {
  if (tag.length > 32) return false;
  const match = /^(词汇|词组|生词|文内高频)·(\p{L}[\p{L}\p{M}]*(?:['’-]\p{L}[\p{L}\p{M}]*)*(?: \p{L}[\p{L}\p{M}]*(?:['’-]\p{L}[\p{L}\p{M}]*)*){0,5})$/u.exec(tag.normalize("NFC"));
  if (!match) return false;
  const [, facet, surface] = match;
  const term = surface.toLowerCase();
  if (facet === "文内高频") return frequentWords(passage).some(([word]) => word === term);
  if (facet === "生词" && !teacher) return false;
  if (facet !== "生词" && (facet === "词组") !== term.includes(" ")) return false;
  const value = text.normalize("NFC").toLowerCase().replace(/\s+/g, " ");
  // Only letters, internal apostrophes/hyphens and spaces passed the grammar above.
  return new RegExp("(?:^|[^\\p{L}\\p{M}'’-])" + term + "(?![\\p{L}\\p{M}'’-])", "u").test(value);
}

export const teachingTagPrompt = [
  "作答形式 type 只用 single（唯一选择）、multiple（多选或不定项）、fill（补空）、answer（解释、写作或操作等）。有 A/B 材料但要求说明理由不是单选。",
  "混合小问题整题type=answer、options=[]，每问的选项紧随原小问逐字放在stem原位。小问单独判断作答形式：要求求解或计算且未印出填空线的用answer，补空才用fill。不要把答案页的横线或省略步骤当作填空。",
  "tags 最多 8 项，从目录逐字选与本题直接相关的任务、能力、材料、内容等。题面能确认具体概念时，优先细标签，不把干扰选项、答案或邻题作为考查内容。不强求知识点，不推测难度、教材或用途。大题只标共性，各小问分别标自己的考查目标，勿把同组其他小问的标签复制过来。",
  "英语或第二外语阅读的 tags 逐问写任务·阅读理解、具体能力和 1 至 2 个原文中值得积累的词汇或搭配。允许目录外的词汇·单词或词组·连续短语（如词组·look after），优先提取与该问有关的搭配，逐字取自原文，最多 3 项，不造词，不判定生词、词频。",
  "大题有（1）（2）或①②等可作答小问时，stem仍逐字保留所有原题和编号，另给parts数组，每项{key,type,tags}。key为原顺序数字字符串，例（1）为1，（2）内的①为2.1。嵌套只列有印刷编号的最细层。例（3）含两条或多条横线但没有①②时只给 key=3，禁止输出 3.1 和 3.2。若（1）（2）等均为独立设问必须列出所有小问，不按空格个数新增。不要省略章名与原题号sourceLabel。不把公式编号、段落序号、写作要求、备选项或解题步骤当小问。无则省略。",
].join("\n");
