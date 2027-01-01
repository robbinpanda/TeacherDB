/** Keep the immediately actionable checklist next to the page images.
 * Only one subject's special cases should compete for the model's attention. */
export function subjectExtractionChecklist(subject: string) {
  const common = [
    "按原页从上到下逐块归属，独立题号之间、页末或下一页开头的内容不得跳过。尤其要转录出现在本组首题号之前的材料。",
    '每条 question 中 number、sourceLabel 之后紧接 "sharedMaterial" 字段。独立题填 null。若多题共享一段材料，首题填 {"firstNumber":"本组首题的连续序号","text":"标题、要求与全部材料原文","figureIds":["共用图真实候选id"]}，后续逐题填 {"firstNumber":"同一序号"}。不得只写标题、概括或写成见原卷。每遇新材料另起组。确实适用于整组的图才在组首同时放入 assets 和 sharedMaterial.figureIds（无则 []），之后自动附带；仅属于本题的图、选项图或答案图只放本题 assets。',
  ];
  let focus = "";
  switch (subject) {
    case "数学":
      focus = "核对几何图、网格、统计图的刻度、分类名称与单位。标签从题面或算式选具体内容，如同类项、分式方程、向量、函数值、统计量；不要只给总类。小问要区分作图、证明、运算、建模及所用材料，选择题的干扰项不作标签。";
      break;
    case "地理":
      focus = "保留图名、图例、方位、等值线、区域资料和单位，逐张核对气候资料、景观照片和剖面图。图形选项在 assets.label 填选项A等，并按印刷字母输出 options，纯图 content 填见选项图。原文中相似字和地名不得替换。标签从目录逐题选一个具体地理过程或概念及读图等能力，配图需选材料标签。避免只标自然地理、人文地理或区域地理。不以干扰项打标。";
      break;
    case "语文":
      focus = "阅读短文、古诗对读、非连续性文本、综合性学习等须在本组首道设问前将全文（所有篇、标题、段号、注释、画线句、作答要求）逐字写入 sharedMaterial.text。正文中的段序和课号不是题号。加点字逐个在原字下添加组合下点（例：山̣），看不清时以 uncertainties 标明，不猜。";
      break;
    case "化学":
      focus = '选择题区可逐题独立。综合题每个（一）（二）或每个中文序号的情境主题，先把题号前的背景、实验步骤、数据、反应与已知条件完整填入组首 sharedMaterial.text，每个后续题引用这一组。题号之间另给的反应①②、已知条件、新图或通式若供后面几题使用，从适用的第一题起将它们逐字写在 sharedMaterial.supplement，例 {"throughNumber":"末题的卷内连续序号","text":"补充条件原文","figureIds":[]}，切勿只留在某题的 stem。题号重启时先数每组实际题数再求和，不按分数估算。不定项用 multiple。逐一核对轨道框、键线式、结构式、装置、流程图、合成路线及表格的紫框，选实际完整候选或报 missingImages，不能仅用文字描述箭头。图形选项逐项绑定，assets.label 填选项字母如“选项A”，对应 options 仍按原序保留 key 和原文字，纯图 content 填“见选项图”。不得自行把轨道或键线图改写为字符。同一行并排的图1和图2可能服务不同小段，不可一齐当作整组共用。同一主题下的实验步骤、仪器图或反应图常只服务其中几题。每张图都要判断结束位置，切换实验或进入新情境后不要再用旧图。在首次使用题的 assets 逐图填 {"id":"候选编号","role":"question","kind":"figure","label":"图名","throughNumber":"最后适用的卷内连续序号"}，仅一题用或选项、答案图的 throughNumber 填 null，不要把局部图填进整组 figureIds。说明理由、分析原因、作图或写计算过程用 answer。选择项紧随横线、出现在下一行或下一页时仍须返回完整 options，有横线不等于填空题。每题末尾（不定项）均为 multiple。';
      break;
    case "物理":
      focus = "区分按选择、填空、综合分区的试卷和按情境分组的试卷。每个情境首题号之前的资料、分项字母编号、实验条件都要逐字保留。逐个检查题内小问，作图、写理由、解释或计算过程均为 answer，只有在原位置补空才是 fill，同一问混合多种要求用 answer。";
      break;
    case "英语":
    case "第二外语":
      focus = "每篇阅读逐字带上所属 Section 的完整 Directions（后续篇也要有）、标题和正文。核对文章插图的 figureIds。翻译各题均须保留整节作答要求，可用共用材料。普通阅读题有独立题干，禁止给它们填 blankMarker。无独立题干的填空题逐题写 blankMarker，只含原横线、括号和本空号；无选项的语法填空另写 openBlank:true。词库/句库仅在组首给出原文 optionPool。阅读逐题标注具体能力和有原文依据的词汇或连续词组。概要写作和引导写作即使无印刷号也须分别计入题数。";
      break;
    case "生物":
    case "科学":
    case "历史":
    case "道德与法治":
    case "思想政治":
      focus = "主题、实验、案例、史料、地图、数据和图例须跟随所属设问。多份材料共同支持一组设问时全部保留原编号和出典，核对中途补充的条件。";
      break;
  }
  return [...common, focus,
    "每题有（1）（2）等独立设问时必须同时保留两份信息，stem 保留全段原文，parts 逐问输出 key、type 和各自的任务或能力 tags。先检查每小问原始作答要求再确定 type。子项有①②才按层级列出，不能靠数空格。没有小问填 parts:[]。",
  ].filter(Boolean).join("\n");
}
