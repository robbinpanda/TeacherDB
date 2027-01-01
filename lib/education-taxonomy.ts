import { teachingTags } from "./teaching-tags.ts";

export const educationStages = [
  { value: "preschool", label: "学前", defaultGrade: "幼儿园大班" },
  { value: "primary", label: "小学", defaultGrade: "六年级" },
  { value: "middle", label: "初中", defaultGrade: "九年级" },
  { value: "high", label: "高中", defaultGrade: "高三" },
  { value: "vocational", label: "中职", defaultGrade: "中职一年级" },
  { value: "higher", label: "高校", defaultGrade: "大一" },
  { value: "adult", label: "成人", defaultGrade: "成人基础" },
] as const;

export type EducationStage = (typeof educationStages)[number]["value"];

export const subjects = ["数学", "语文", "英语", "物理", "化学", "生物", "科学", "历史", "地理", "道德与法治", "信息技术",
  "思想政治", "音乐", "美术", "体育与健康", "劳动", "通用技术", "第二外语", "专业实务", "综合实践"] as const;
export type EducationSubject = (typeof subjects)[number];

// Keep canonical subject names stable, including the existing skill identifiers.
const informationTechnologyAliases = ["计算机", "信息科技"] as const;

export function canonicalEducationSubject(value: unknown): EducationSubject | undefined {
  if (typeof value !== "string") return undefined;
  const subject = value.trim();
  if ((informationTechnologyAliases as readonly string[]).includes(subject)) return "信息技术";
  if (subject === "政治") return "思想政治";
  if (subject === "体育") return "体育与健康";
  if (subject === "生物学") return "生物";
  return subjects.find(item => item === subject);
}

/** Existing alias-scoped rows remain readable without changing stored data. */
export function educationSubjectVariants(value: string): string[] {
  const canonical = canonicalEducationSubject(value) ?? value;
  if (canonical === "信息技术") return [canonical, ...informationTechnologyAliases];
  if (canonical === "思想政治") return [canonical, "政治"];
  if (canonical === "体育与健康") return [canonical, "体育"];
  if (canonical === "生物") return [canonical, "生物学"];
  return [canonical];
}

export const chinaRegions = [
  "全国", "北京", "天津", "河北", "山西", "内蒙古", "辽宁", "吉林", "黑龙江",
  "上海", "江苏", "浙江", "安徽", "福建", "江西", "山东", "河南", "湖北", "湖南",
  "广东", "广西", "海南", "重庆", "四川", "贵州", "云南", "西藏", "陕西", "甘肃",
  "青海", "宁夏", "新疆", "香港", "澳门", "台湾",
] as const;

export type ChinaRegion = (typeof chinaRegions)[number];

const commonTextbookEditions = ["人教版", "北师大版", "苏教版"];
const textbookBySubject: Partial<Record<EducationSubject, string[]>> = {
  数学: ["人教A版", "人教B版", "北师大版", "苏教版", "沪教版", "浙教版", "华师大版", "冀教版", "青岛版"],
  语文: ["国家统编版", "人教版"],
  英语: ["人教PEP版", "外研版", "译林版", "沪教牛津版", "冀教版", "北京版"],
  物理: ["人教版", "沪科版", "苏科版", "教科版", "粤沪版"],
  化学: ["人教版", "鲁教版", "沪教版"],
  生物: ["人教版", "济南版", "苏教版", "北师大版"],
  科学: ["教科版", "浙教版", "苏教版", "华师大版"],
  历史: ["国家统编版", "人教版"],
  地理: ["人教版", "湘教版", "中图版", "商务星球版"],
  道德与法治: ["国家统编版", "人教版"],
  信息技术: ["人教版", "浙教版", "教科版", "粤教版"],
};

export const gradesByStage: Record<EducationStage, string[]> = {
  primary: ["一年级", "二年级", "三年级", "四年级", "五年级", "六年级"],
  middle: ["七年级", "八年级", "九年级"],
  high: ["高一", "高二", "高三"],
  preschool: ["幼儿园小班", "幼儿园中班", "幼儿园大班"],
  vocational: ["中职一年级", "中职二年级", "中职三年级"],
  higher: ["大一", "大二", "大三", "大四", "研究生"],
  adult: ["成人基础", "成人进阶", "成人专项"],
};

// Rules are evaluated in order by both the browser and SQLite. For example,
// 研一 and 大专一年级 must be classified before matching 一 in school grades.
export const gradeStageRules: { stage: EducationStage; contains: string[]; prefixes?: string[] }[] = [
  { stage: "preschool", contains: ["幼儿", "学前"], prefixes: ["[小中大]班"] },
  { stage: "adult", contains: ["成人", "继续教育", "成教", "成考", "自考", "函授"] },
  { stage: "vocational", contains: ["中职", "职高", "中专", "职业高中", "中等职业", "技校"] },
  { stage: "higher", contains: ["大学", "高校", "高职", "高专", "专科", "大专", "本科", "研究生", "硕士", "博士", "专升本"],
    prefixes: ["[大研硕博][一二三四五12345]"] },
  { stage: "high", contains: ["高"] },
  { stage: "middle", contains: ["初", "中学", "七", "八", "九", "7年级", "8年级", "9年级"] },
  { stage: "primary", contains: ["小学", "一", "二", "三", "四", "五", "六"],
    prefixes: ["小[1-6]", "[1-6]年级"] },
];
const gradeMatchers = gradeStageRules.map(({ stage, contains, prefixes }) => ({
  stage, contains, prefixes: prefixes?.map(prefix => new RegExp("^" + prefix)),
}));

// A broad stage label alone is not a grade. Only map explicit equivalents to
// the existing dropdown values and retain the original wording on documents.
const gradeNames = new Map<string, string>();
for (const grade of Object.values(gradesByStage).flat()) gradeNames.set(grade, grade);
function addGradeNames(grades: string[], prefixes: string[], offset = 0) {
  grades.forEach((grade, i) => {
    for (const prefix of prefixes) for (const n of ["一二三四五六七八九"[i + offset], String(i + 1 + offset)]) {
      gradeNames.set(prefix + n + "年级", grade);
      if (prefix) gradeNames.set(prefix + n, grade);
    }
  });
}
addGradeNames(gradesByStage.primary, ["", "小学", "小"]);
addGradeNames(gradesByStage.middle, ["初中", "初"]);
addGradeNames(gradesByStage.middle, ["", "初中"], 6);
addGradeNames(gradesByStage.high, ["高中", "高"]);
addGradeNames(gradesByStage.vocational, ["中职", "职高", "中专", "职业高中"]);
addGradeNames(gradesByStage.higher.slice(0, 4), ["大", "大学", "本科", "大专", "高职", "专科"]);
addGradeNames(Array<string>(5).fill("研究生"), ["研究生", "硕士", "博士", "研", "硕", "博"]);
for (const degree of ["硕士", "博士", "硕士研究生", "博士研究生"]) gradeNames.set(degree, "研究生");
for (const grade of gradesByStage.preschool) {
  gradeNames.set(grade.slice(3), grade);
  gradeNames.set(grade.replace("幼儿园", "学前"), grade);
}
for (const grade of gradesByStage.adult) {
  for (const label of ["成教", "继续教育"]) gradeNames.set(grade.replace("成人", label), grade);
}

export function canonicalEducationGrade(value: unknown) {
  return typeof value === "string" ? gradeNames.get(value.trim()) : undefined;
}

export function educationGradeVariants(value: string) {
  const grade = canonicalEducationGrade(value);
  return grade ? [...gradeNames.keys()].filter(name => gradeNames.get(name) === grade) : [value];
}

const commonBySubject: Record<EducationSubject, string[]> = {
  数学: ["数与式", "方程与不等式", "函数", "几何", "统计与概率", "综合应用"],
  语文: ["字词基础", "语言运用", "古诗文", "现代文阅读", "写作", "综合性学习"],
  英语: ["词汇", "语法", "听力", "完形填空", "阅读理解", "写作"],
  物理: ["力学", "热学", "声学", "光学", "电磁学", "实验探究"],
  化学: ["物质构成", "化学用语", "化学反应", "实验探究", "计算", "化学与生活"],
  生物: ["细胞", "生物体结构", "遗传与进化", "稳态与调节", "生态", "实验探究"],
  科学: ["生命科学", "物质科学", "地球与宇宙", "技术与工程", "科学探究"],
  历史: ["中国古代史", "中国近现代史", "世界古代史", "世界近现代史", "史料实证", "综合探究"],
  地理: ["地球与地图", "自然地理", "人文地理", "区域地理", "地理实践力", "综合分析"],
  道德与法治: ["道德修养", "法治观念", "健全人格", "责任意识", "政治认同", "材料分析"],
  思想政治: ["经济与社会", "政治与法治", "哲学与文化", "逻辑与思维", "国际关系"],
  音乐: ["节拍", "旋律", "曲式", "乐器", "合唱", "音乐文化"],
  美术: ["线条", "造型", "色彩", "构图", "设计", "美术史"],
  体育与健康: ["体能", "基本动作", "球类", "田径", "健康知识", "运动规则"],
  劳动: ["生活自理", "种植", "制作工艺", "服务劳动", "劳动习惯"],
  通用技术: ["技术设计", "结构", "流程", "系统", "控制"],
  第二外语: ["语音", "词汇", "语法", "听说", "阅读", "写作", "跨文化交际"],
  专业实务: ["专业基础", "职业规范", "设备使用", "质量管理", "项目管理"],
  综合实践: ["社会调查", "社区服务", "主题活动", "跨学科项目"],
  信息技术: ["数据与信息", "算法与程序设计", "信息系统", "计算机网络", "数据处理", "数字素养"],
};

const mathTags: Partial<Record<EducationStage, string[]>> = {
  preschool: ["数量感知", "形状配对", "规律排序"],
  vocational: ["比例换算", "工艺测量", "数据统计"],
  higher: ["微积分", "线性代数", "概率论", "离散数学"],
  adult: ["生活计量", "图表解读", "数据分析"],
  primary: ["整数与小数", "分数与百分数", "四则运算", "简易方程", "图形与测量", "位置与方向", "统计图表", "可能性", "解决问题"],
  middle: [
    "实数", "幂与根式", "整式与分式", "同类项", "因式分解", "一次方程与不等式", "二次方程", "方程组", "分式方程", "根的判别式",
    "函数值", "定义域", "一次函数", "反比例函数", "二次函数", "函数应用", "三角形", "四边形", "平行四边形", "梯形", "正多边形",
    "圆", "垂径定理", "全等", "相似", "中位线", "平面向量", "锐角三角比", "轴对称", "旋转", "尺规作图", "几何证明",
    "统计", "平均数", "中位数", "众数", "方差", "概率",
  ],
  high: ["集合与逻辑", "函数性质", "指数对数", "三角函数", "平面向量", "数列", "立体几何", "解析几何", "概率统计", "导数", "复数", "计数原理"],
};

export const stageSpecific: Partial<Record<EducationSubject, Partial<Record<EducationStage, string[]>>>> = {
  数学: mathTags,
  科学: {
    preschool: ["感官观察", "动植物", "天气记录"],
    primary: ["物质变化", "光与声音", "力与运动", "动植物生长", "天气与气候", "地球与月球", "简单机械"],
    middle: ["科学测量", "能量转化", "物质性质", "生物与环境", "地球系统", "工程设计"],
  },
  物理: {
    middle: ["速度", "密度", "压强", "浮力", "功与机械能", "简单机械", "光的反射", "光的折射", "透镜成像",
      "物态变化", "比热容", "串并联电路", "欧姆定律", "电功率", "电与磁"],
    high: ["运动学", "牛顿运动定律", "曲线运动", "万有引力", "机械能守恒", "动量", "电场", "磁场", "电磁感应",
      "交变电流", "机械振动与机械波", "几何光学", "热力学", "原子物理"],
    vocational: ["电路测量", "热传递", "传动装置", "仪表读数"],
    higher: ["经典力学", "电动力学", "量子力学", "统计物理"],
  },
  化学: {
    middle: ["空气与水", "元素与化合物", "化学式", "化学方程式", "质量守恒", "气体制取", "溶解度", "质量分数",
      "金属活动性", "酸碱盐", "分离与提纯"],
    high: ["物质的量", "氧化还原反应", "离子反应", "元素周期律", "化学键", "空间结构", "有机官能团",
      "同分异构体", "有机合成", "反应热", "化学反应速率", "化学平衡", "电离平衡", "原电池", "电解池", "滴定"],
    higher: ["无机化学", "分析化学", "有机化学", "物理化学"],
  },
  生物: {
    middle: ["细胞结构", "植物生长", "光合作用", "呼吸作用", "人体营养", "血液循环", "生物分类", "食物链"],
    high: ["细胞代谢", "细胞分裂", "光合作用", "呼吸作用", "遗传规律", "基因表达", "生物进化", "神经调节",
      "体液调节", "免疫调节", "种群与群落", "生态系统"],
  },
  历史: {
    primary: ["生活变迁", "传统节日", "家乡故事"],
    middle: ["制度演变", "经济发展", "文化交流", "近代化", "民族独立", "工业革命", "国际格局"],
    high: ["国家治理", "经济与社会生活", "文化交流与传播", "工业化", "社会转型", "全球联系"],
    higher: ["史学史", "史料批判", "比较史", "口述史"],
  },
  地理: {
    primary: ["家乡地貌", "地图符号", "天气观察"],
    middle: ["经纬网", "比例尺", "等高线", "海陆分布", "地形地势", "气温与降水", "气候类型", "河流与湖泊", "人口与聚落", "资源与环境"],
    high: [
      "地球运动", "等高线", "岩石", "地质构造", "侵蚀与沉积", "河流地貌", "喀斯特地貌", "风沙地貌",
      "大气分层", "大气受热过程", "热力环流", "大气环流", "气压带与风带", "季风", "气候类型", "天气系统", "锋面", "气旋", "气候变化",
      "水循环", "水圈", "水资源", "河流补给", "水文特征", "洋流", "自然带", "自然灾害",
      "人口迁移", "城镇化", "产业区位", "交通布局", "区域发展", "资源跨区域调配", "地理信息技术",
    ],
    higher: ["地貌学", "气候学", "水文学", "城市地理", "空间分析"],
  },
  道德与法治: {
    primary: ["班级生活", "家庭责任", "公共秩序", "同伴交往"],
    middle: ["自我认识", "社会责任", "宪法", "公民权利", "公民义务", "法治生活"],
  },
  思想政治: {
    high: ["经济发展", "政治与法治", "哲学与文化", "国际关系", "法律与生活", "逻辑推理"],
    higher: ["理论辨析", "社会实践", "政策分析"],
  },
  音乐: {
    preschool: ["声音探索", "节奏模仿", "律动"],
    primary: ["音高", "节奏型", "合奏", "歌曲表现"],
    middle: ["调式", "曲式结构", "民族音乐", "音乐风格"],
    high: ["配器", "音乐鉴赏", "舞台表演"],
  },
  美术: {
    preschool: ["色彩游戏", "材料体验"],
    primary: ["平面造型", "立体造型", "图案设计"],
    middle: ["透视", "明暗", "构成", "视觉传达"],
    high: ["艺术流派", "设计语言", "作品阐释"],
  },
  体育与健康: {
    preschool: ["走跑跳", "平衡", "合作游戏"],
    primary: ["基本运动技能", "体能游戏", "运动习惯"],
    middle: ["专项技能", "运动负荷", "比赛规则"],
    high: ["技术组合", "团队战术", "锻炼方案"],
  },
  劳动: {
    primary: ["整理收纳", "校园劳动", "简单制作"],
    middle: ["家务管理", "劳动技术", "志愿服务"],
    vocational: ["岗位分工", "工序衔接", "验收标准"],
  },
  通用技术: {
    high: ["设计过程", "技术图样", "结构与稳定", "流程优化", "系统分析", "控制方式"],
    vocational: ["工艺识图", "材料选用", "装配流程"],
  },
  第二外语: {
    primary: ["日常问候", "基础词汇", "看图表达"],
    middle: ["主题会话", "语音语调", "生活短文"],
    high: ["语篇结构", "观点表达", "文化比较"],
    adult: ["出行沟通", "职场会话", "实用文书"],
  },
  专业实务: {
    vocational: ["识图", "作业准备", "工序检查", "交接记录"],
    higher: ["专业案例", "需求分析", "成果评估"],
    adult: ["业务流程", "客户沟通", "岗位实操", "质量改进"],
  },
  综合实践: {
    preschool: ["社区体验", "角色游戏"],
    primary: ["观察记录", "主题访问", "合作展示"],
    middle: ["调查问卷", "资料整理", "项目反思"],
    high: ["选题论证", "数据解读", "研究报告"],
    higher: ["研究方法", "文献综述", "实践成果"],
    adult: ["社区服务实践", "行动计划", "成效评估"],
  },
  信息技术: {
    primary: ["数字设备", "图形化编程", "简单算法", "信息辨别"],
    middle: ["数据编码", "程序流程", "网络与通信", "信息处理"],
    high: ["数据编码", "算法设计", "程序设计", "信息系统与网络", "数据分析", "人工智能"],
  },
  语文: {
    primary: ["拼音", "识字写字", "词句积累", "古诗积累", "记叙文阅读", "习作"],
    middle: ["文言文阅读", "古诗词鉴赏", "说明文阅读", "议论文阅读", "名著阅读", "记叙文写作"],
    high: ["论述类文本", "文学类文本", "实用类文本", "文言文", "古代诗歌", "语言文字运用", "材料作文"],
  },
  英语: {
    preschool: ["听辨模仿", "绘本", "日常问候"],
    vocational: ["职业对话", "操作说明", "职场邮件"],
    higher: ["学术阅读", "学术写作", "摘要", "学术报告"],
    adult: ["生活会话", "职场沟通", "出行", "应用写作"],
    primary: ["字母与语音", "核心词汇", "基础句型", "情景交际", "短文阅读", "看图写话"],
    middle: ["时态语态", "非谓语动词", "从句", "完形填空", "任务型阅读", "书面表达"],
    high: ["语法填空", "完形填空", "阅读理解", "七选五", "应用文写作", "读后续写"],
  },
};

export function stageLabel(stage: EducationStage) {
  return educationStages.find((item) => item.value === stage)?.label ?? "初中";
}

export function stageFromGrade(grade?: string | null): EducationStage {
  const name = grade?.trim() ?? "";
  return gradeMatchers.find(rule => rule.contains.some(term => name.includes(term)) ||
    rule.prefixes?.some(prefix => prefix.test(name)))?.stage ?? "middle";
}

export function presetTags(subject: string, stage: EducationStage) {
  const safeSubject = canonicalEducationSubject(subject) ?? "数学";
  return Array.from(new Set([
    ...commonBySubject[safeSubject],
    ...teachingTags(safeSubject, stage),
    ...(stageSpecific[safeSubject]?.[stage] ?? []),
  ]));
}

export function textbookEditions(subject: string, stage: EducationStage = "middle") {
  if (stage === "preschool") return ["园本教材", "自编教材", "其他版本"];
  if (stage === "higher" || stage === "adult" || stage === "vocational") return ["自编教材", "其他版本"];
  const safeSubject = canonicalEducationSubject(subject) ?? "数学";
  const editions = textbookBySubject[safeSubject] ?? commonTextbookEditions;
  const stageEditions = safeSubject === "数学" && stage !== "high"
    ? ["人教版", ...editions.filter((edition) => !/^人教[AB]版$/.test(edition))]
    : editions;
  return Array.from(new Set([...stageEditions, "其他版本"]));
}

export function contextualPresetTags(subject: string, stage: EducationStage, region?: string | null, textbook?: string | null) {
  return Array.from(new Set([
    ...presetTags(subject, stage),
    ...(stage === "high" ? ["课程标准·高中"] : stage === "primary" || stage === "middle" ? ["课程标准·义务教育"] : []),
    ...(region && region !== "全国" ? [`地区·${region}`] : []),
    ...(textbook && textbook !== "其他版本" ? [`教材·${textbook}`] : []),
  ]));
}

export function isChinaRegion(value: unknown): value is ChinaRegion {
  return typeof value === "string" && (chinaRegions as readonly string[]).includes(value);
}

export function isEducationStage(value: unknown): value is EducationStage {
  return educationStages.some((item) => item.value === value);
}
