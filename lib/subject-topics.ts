import { canonicalEducationSubject, stageSpecific, type EducationSubject } from "./education-taxonomy.ts";
import type { QuestionAsset } from "./types";

// A small set of surface forms for topics whose catalog name isn't usually
// printed verbatim. Never use an option, solution or another question as proof.
const cues: Partial<Record<EducationSubject, Record<string, RegExp>>> = {
  数学: {
    幂与根式: /平方根|立方根|根式|幂的|乘方/,
    平面向量: /向量|\\vec\s*\{/,
    定义域: /自变量.{0,16}取值范围/,
    根的判别式: /判别式|一元二次方程.{0,30}(?:实根|根的情况)/,
    轴对称: /沿.{0,16}翻折/,
    "任务·证明": /求证|证明[：: ]|请证明/,
    "任务·作图": /尺规作图|请画出|补全.{0,8}图|画出.{0,16}(?:图像|图象|示意图)/,
    "材料·统计图": /条形统计图|扇形统计图|折线统计图/,
    "材料·方格图": /方格图|方格纸|正方形网格/,
  },
  地理: {
    岩石: /岩浆岩|沉积岩|变质岩|火山岩/,
    喀斯特地貌: /喀斯特|岩溶地貌/,
    风沙地貌: /风蚀|风积地貌/,
    侵蚀与沉积: /侵蚀作用|沉积作用|堆积作用/,
    大气分层: /对流层|平流层|高层大气/,
    大气受热过程: /地面辐射|大气逆辐射|大气保温/,
    大气环流: /三圈环流/,
    气压带与风带: /气压带|风带分布|信风带|西风带/,
    气候类型: /季风气候|地中海气候|大陆性气候|海洋性气候|热带草原气候/,
    气候变化: /气候变暖|全球变暖/,
    锋面: /冷锋|暖锋|准静止锋/,
    气旋: /台风|热带风暴/,
    水文特征: /径流量|流量变化/,
    河流补给: /水源补给|补给方式/,
    资源跨区域调配: /跨流域调水|资源调配/,
    "材料·气候图": /气候(?:资料|统计)图|气温.{0,8}降水.{0,8}图/,
    "材料·等值线图": /等(?:高|温|压|降水量)线.{0,8}图/,
    "材料·景观照片": /景观照片|景观图/,
  },
  物理: {
    串并联电路: /串联电路|并联电路/,
    "任务·作图": /画出.{0,16}(?:示意图|电路图|光路图|力臂)/,
    "能力·读数": /读出.{0,20}示数|示数为/,
  },
  化学: {
    "任务·方程式书写": /(?:写出|补全|配平).{0,30}方程式/,
    "任务·不定项选择": /[（(【]\s*不定项/,
  },
  生物: { "能力·对照实验": /对照组|对照实验/ },
  历史: { "任务·史料分析": /依据史料|分析史料|根据史料/ },
  语文: { "任务·文言翻译": /翻译.{0,8}文言|文言.{0,8}译成现代汉语/ },
};

// Only disciplines with concrete printed terms use literal matching. In, for
// example, a reading passage, the topic of the story may be unrelated to the task.
const literal = new Set(["数学", "地理", "物理", "化学", "生物", "科学"]);
const builtIns = new Map(Object.entries(stageSpecific).map(([subject, stages]) =>
  [subject, [...new Set(Object.values(stages).flat())].filter(name => name.length >= 2).sort((a, b) => b.length - a.length)]));

export function subjectHints(subject: string | undefined, prompt: string, allowed: Set<string>) {
  const canonical = canonicalEducationSubject(subject);
  if (!canonical || !prompt) return [];
  const text = prompt.split(/(?:^|\s)[AＡ][.．、]|①(?=[\s\S]*②)/, 1)[0];
  const found = new Set<string>();
  for (const [name, cue] of Object.entries(cues[canonical] ?? {})) {
    if (allowed.has(name) && cue.test(text)) found.add(name);
  }
  if (literal.has(canonical)) {
    for (const name of builtIns.get(canonical) ?? []) {
      if (allowed.has(name) && text.includes(name) &&
          ![...found].some(moreSpecific => moreSpecific.includes(name))) found.add(name);
    }
  }
  return [...found].slice(0, 4);
}

export function withSubjectHints(tags: string[], hints: string[]) {
  // Leave teachers' tags alone. The model has a separate eight-tag budget.
  const additions = hints.filter(name => !tags.includes(name));
  return [...tags, ...additions.slice(0, Math.max(0, 8 - tags.length))];
}

// The model sometimes labels the topic correctly but omits the material.
// Recover only a pictured medium, never a solution or a topic from a caption.
export function visualTags(tags: string[], assets: QuestionAsset[], allowed: Set<string>) {
  const found = new Set<string>();
  for (const asset of assets) {
    if (asset.role !== "question" || /选项|答案|解析|^[A-H](?:[.、)项图]|$)|^(?:choice|option|answer)\b/i.test(asset.label)) continue;
    const name = asset.label;
    const hints = [
      /条形图|扇形图|折线图|统计图/.test(name) && "统计图",
      /函数图[像象]/.test(name) && "函数图像",
      /坐标系/.test(name) && "坐标系",
      /几何图|三角形|四边形|矩形|梯形|圆弧/.test(name) && "几何图",
      /方格|网格/.test(name) && "方格图",
      /界面截图|游戏画面/.test(name) && "界面截图",
      /等(?:高|压|温|值)线/.test(name) && "等值线图",
      /景观图|景观照片/.test(name) && "景观照片",
      /地图|分布图|地形图/.test(name) && "地图",
      /气候图|气候资料图/.test(name) && "气候图",
      /电路图/.test(name) && "电路图",
      /装置图/.test(name) && "装置图",
      /流程图/.test(name) && "流程图",
      /示意图/.test(name) && "示意图",
      asset.kind === "table" && "数据表",
      (asset.kind === "table" || asset.kind === "graph") && "图表",
    ];
    const hint = hints.find(value => value && allowed.has("材料·" + value));
    if (hint) found.add("材料·" + hint);
  }
  return [...new Set([...tags, ...[...found].slice(0, 2)])].slice(0, 32);
}
