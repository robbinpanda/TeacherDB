import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { partSchema, readParts, replaceParts } from "../db/question-parts.ts";
import { normalizeStreamedQuestion } from "../lib/document-extraction.ts";
import { documentScopeSql, documentStageSql, normalizeEducationScope } from "../lib/education-scope.ts";
import {
  canonicalEducationSubject, contextualPresetTags, educationStages, educationSubjectVariants,
  gradesByStage, presetTags, stageFromGrade, subjects,
} from "../lib/education-taxonomy.ts";
import { readQuestionPackage } from "../lib/question-package-format.ts";
import { splitSharedMaterial } from "../lib/shared-material.ts";
import { builtInTeachingSkill } from "../lib/teaching-skill-catalog.ts";
import { frequentWords, lexicalTag, tagFacet, teachingTags, wordCounts } from "../lib/teaching-tags.ts";

function memoryDb(t) {
  const db = new Database(":memory:");
  t.after(() => db.close());
  return db;
}

test("学段按注册年级和旧称分库，SQL 与前端归类一致", t => {
  const db = memoryDb(t);
  const lookup = db.prepare(`SELECT ${documentStageSql("src")} FROM (SELECT ? AS grade) src`).pluck();
  const gradeAliases = {
    preschool: ["学前班", "大班春季"], primary: ["小学三年级"], middle: [null, "", "初一"],
    high: ["高中二年级"], vocational: ["职高三年级", "中专二年级"],
    higher: ["高职一年级", "本科三年级", "大学四年级", "专科二年级"], adult: ["继续教育", "成人高考"],
  };
  for (const { value, defaultGrade } of educationStages) {
    assert.ok(gradesByStage[value].includes(defaultGrade));
    for (const grade of [...gradesByStage[value], ...gradeAliases[value]]) {
      assert.equal(stageFromGrade(grade), value, String(grade));
      assert.equal(lookup.get(grade), value, String(grade));
    }
  }
});

const subjectAliases = { 政治: "思想政治", 体育: "体育与健康", 生物学: "生物", 计算机: "信息技术", 信息科技: "信息技术" };

test("学科别名与规范名共享标签目录、教学规则和旧的自定义标签", () => {
  for (const [alias, subject] of Object.entries(subjectAliases)) {
    assert.equal(canonicalEducationSubject(" " + alias + " "), subject);
    assert.deepEqual(presetTags(alias, "high"), presetTags(subject, "high"));
    assert.equal(builtInTeachingSkill(alias, "高二"), builtInTeachingSkill(subject, "高二"));
    assert.ok(educationSubjectVariants(subject).includes(alias), alias);
    assert.deepEqual(educationSubjectVariants(alias), educationSubjectVariants(subject));
  }
});

test("用别名进入题库能检索新旧两种学科名，不串入其他学科、学段", t => {
  const db = memoryDb(t);
  for (const [alias, subject] of Object.entries(subjectAliases)) {
    const scope = normalizeEducationScope({ subject: alias, stage: "higher" });
    const filter = documentScopeSql(scope, "src");
    const visible = db.prepare(`SELECT 1 FROM (SELECT ? AS subject, ? AS grade) src WHERE 1=1 ${filter.sql}`);
    for (const name of [subject, alias]) assert.ok(visible.get(name, "大一", ...filter.params), name);
    assert.equal(visible.get(alias, "高一", ...filter.params), undefined);
    assert.equal(visible.get("数学", "大一", ...filter.params), undefined);
  }
});

test("增加学段与学科后原有 132 个 Skill 标识保持不变", () => {
  const legacySubjects = ["数学", "语文", "英语", "物理", "化学", "生物", "科学", "历史", "地理", "道德与法治", "信息技术"];
  const legacyGrades = ["一年级", "二年级", "三年级", "四年级", "五年级", "六年级", "七年级", "八年级", "九年级", "高一", "高二", "高三"];
  for (const [i, subject] of legacySubjects.entries()) {
    for (const [j, grade] of legacyGrades.entries()) {
      const name = builtInTeachingSkill(subject, grade).match(/^name: (.+)$/m)?.[1];
      assert.equal(name, `exam-${i + 1}-grade-${j + 1}`, grade + subject);
    }
  }
});

test("所有学段与学科提供可复用教学维度，非中小学不套用义务教育标准", () => {
  const stages = {
    preschool: "看图指认", primary: "具体操作", middle: "多步推理", high: "综合论证",
    vocational: "规范操作", higher: "研究设计", adult: "岗位应用",
  };
  for (const subject of subjects) {
    for (const [stage, skill] of Object.entries(stages)) {
      const tags = teachingTags(subject, stage);
      assert.equal(tags.length, new Set(tags).size);
      assert.deepEqual(new Set(tags.map(tagFacet)), new Set(["用途", "要求", "材料", "任务", "能力", "情境", ...(subject === "英语" && stage !== "preschool" ? ["语法"] : [])]));
      assert.ok(tags.includes("能力·" + skill), stage + subject);
      const catalog = contextualPresetTags(subject, stage, "全国", "其他版本");
      assert.ok(tags.every(tag => tag.length <= 32 && catalog.includes(tag)));
      assert.equal(catalog.includes("课程标准·义务教育"), ["primary", "middle"].includes(stage));
      assert.equal(catalog.includes("课程标准·高中"), stage === "high");
    }
  }
  assert.ok(presetTags("历史", "high").includes("能力·史料实证"));
  assert.ok(presetTags("专业实务", "vocational").includes("材料·工单"));
  assert.ok(presetTags("音乐", "primary").includes("任务·听辨"));
  assert.ok(!presetTags("英语", "adult").includes("任务·证明"));
  assert.equal(tagFacet("函数"), "内容");
  assert.equal(tagFacet("词组·look after"), "词组");
});

test("文内高频只数原文词形，忽略常用虚词、全大写缩写和专名，最多五项", () => {
  const passage = "Avery Avery Avery NASA NASA NASA the the the. River river river rivers rivers. Fog fog fog fog.";
  assert.deepEqual(wordCounts(passage), [["fog", 4], ["river", 3], ["rivers", 2]]);
  assert.deepEqual(frequentWords(passage), [["fog", 4], ["river", 3]]);
  assert.deepEqual(frequentWords("zinc shell lake elm dune coral ".repeat(3)).map(([word]) => word),
    ["coral", "dune", "elm", "lake", "shell"]);
  assert.equal(lexicalTag("文内高频·river", "", passage), true);
  assert.equal(lexicalTag("文内高频·rivers", "rivers ".repeat(8), passage), false);
});

test("词组必须连续并按完整词匹配，生词由教师判断且仍需原文证据", () => {
  const text = "Look\n after the seedlings in a well-lit room. They'll grow.";
  for (const tag of ["词组·look after", "词汇·well-lit", "词汇·they'll"]) {
    assert.ok(lexicalTag(tag, text, ""), tag);
  }
  for (const tag of ["词组·look the", "词汇·seed", "词汇·well", "词汇·they", "词汇·look after", "词组·after", "词汇·.*", "生词·seedlings"]) {
    assert.equal(lexicalTag(tag, text, ""), false, tag);
  }
  assert.equal(lexicalTag("生词·seedlings", text, "", true), true);
  assert.equal(lexicalTag("生词·harvest", text, "", true), false);
});

const english = { pageCount: 1, allowedTags: presetTags("英语", "middle") };

test("材料、题干和各选项之间不能拼接出原文不存在的短语", () => {
  const question = normalizeStreamedQuestion({
    number: "2", type: "single", sharedMaterial: { firstNumber: "1", text: "Have a look" },
    stem: "After class, who will take", options: [{ key: "A", content: "care" }, { key: "B", content: "of plants" }],
    tags: ["词组·look after", "词组·take care", "词组·care of", "词组·after class"],
  }, english);
  assert.deepEqual(question.tags, ["词组·after class"]);
});

test("先把模型词汇标签去空格、转小写并去重，再限制每题三个词汇标签", () => {
  const question = normalizeStreamedQuestion({
    number: "1", type: "answer", stem: "The mint grows in small pots. Where does the mint grow?",
    tags: [" 词汇·Mint ", "词汇·mint", "词汇·GROWS", "词汇·small", "词汇·pots", "能力·细节定位"],
  }, english);
  assert.deepEqual(question.tags, ["词汇·mint", "词汇·grows", "词汇·small", "能力·细节定位"]);
});

const reading = {
  number: "4", sourceLabel: "二、阅读任务 第1题", type: "answer", needsHumanReview: false,
  sharedMaterial: { firstNumber: "3", text: "(1) We grow mint. (2) We look after the mint. Our mint smells fresh." },
  stem: "Read the journal.\n（1）Fill in the season: ____.\n（2）Explain the routine.\n① Why water daily?\n② Why add compost?",
  tags: ["任务·阅读理解", "词组·Look After", "生词·mint", "文内高频·daily", "能力·史料实证"],
  parts: [
    { key: "1", type: "fill", tags: ["能力·细节定位", "词汇·season", "词汇·compost"] },
    { key: "2.1", type: "answer", tags: ["词汇·daily", "词汇·compost", "词汇·routine"] },
    { key: "2.2", type: "answer", tags: ["词汇·compost", "词汇·daily", "词组·look after"] },
  ],
};

test("阅读材料的段号不充当小问，嵌套小问能用上层情境和材料，不能借用兄弟题的词汇", () => {
  const q = normalizeStreamedQuestion(reading, english);
  assert.equal(splitSharedMaterial(q.stem).child, reading.stem);
  assert.equal(q.sourceLabel, reading.sourceLabel);
  assert.deepEqual(q.tags, ["任务·阅读理解", "词组·look after", "文内高频·mint"]);
  assert.deepEqual(q.parts, [
    { key: "1", type: "fill", tags: ["能力·细节定位", "词汇·season"] },
    { key: "2.1", type: "answer", tags: ["词汇·daily", "词汇·routine"] },
    { key: "2.2", type: "answer", tags: ["词汇·compost", "词组·look after"] },
  ]);
});

test("模型漏标或错标小问时保留材料和所有小问原文，整题提请核对", () => {
  const [one, first, last] = reading.parts;
  for (const parts of [[one, last], [one, last, last], [one, first, { ...last, key: "3" }]]) {
    const q = normalizeStreamedQuestion({ ...reading, parts }, english);
    const material = splitSharedMaterial(q.stem);
    assert.equal(material.text, reading.sharedMaterial.text);
    assert.equal(material.child, reading.stem);
    assert.equal(q.parts?.length ?? 0, 0);
    assert.equal(q.needsHumanReview, true);
    assert.ok(q.extractionIssues.some(issue => issue.field === "parts"));
  }
});

test("完形填空分节重新编号时，组首用卷内序号，定位横线用印刷题号", () => {
  const read = blankMarker => normalizeStreamedQuestion({
    number: "8", sourceLabel: "二、完形填空 第1题", type: "single", stem: "", needsHumanReview: false,
    sharedMaterial: { firstNumber: "8", text: "We (1) __ mint. It (2) __ fresh.", blankMarker },
    options: [{ key: "A", content: "grow" }, { key: "B", content: "grows" }],
  }, english);
  const q = read("(1) __");
  const material = splitSharedMaterial(q.stem);
  assert.equal(material?.firstNumber, "8");
  assert.equal(material.blankMarker, "(1) __");
  assert.equal(q.sourceLabel, "二、完形填空 第1题");
  assert.equal(q.needsHumanReview, false);
  assert.equal(read("(2) __").needsHumanReview, true);
});

test("选词填空的共用词库可作为词汇证据，但不计入阅读正文词频", () => {
  const q = normalizeStreamedQuestion({
    number: "1", type: "fill", stem: "", options: [], tags: ["词汇·grow", "文内高频·garden"],
    sharedMaterial: {
      firstNumber: "1", text: "We (1) __ herbs in a garden. The garden is small.",
      optionPool: "A. grow  B. garden  C. sell", blankMarker: "(1) __",
    },
  }, english);
  assert.match(q.stem, /A\. grow  B\. garden  C\. sell/);
  assert.deepEqual(q.tags, ["任务·选词填空", "词汇·grow"]);
});

function unpack(question) {
  const packet = {
    format: "jianti-question-bank", schemaVersion: 1, questionCount: 1, packageId: "fixture",
    questions: [{
      externalId: "reading-4", number: "4", type: "answer",
      source: { documentKey: "sheet", documentName: "香草园日志", subject: "英语", grade: "七年级" },
      ...question,
    }],
  };
  return readQuestionPackage(gzipSync(JSON.stringify(packet))).questions[0];
}

test("旧版共享包保留整题，新版还原来源标识和每个小问，长材料与标签数量兼容审核上限", () => {
  const old = unpack({ stem: reading.stem, tags: ["阅读理解"] });
  assert.equal(old.stem, reading.stem);
  assert.equal(old.parts, undefined);
  assert.equal(old.sourceLabel, undefined);
  const q = normalizeStreamedQuestion(reading, english);
  const stem = q.stem.replace("We grow mint.", text => text.padEnd(text.length + 50_000 - q.stem.length, " The mint thrives."));
  const tags = english.allowedTags.slice(0, 32);
  const parsed = unpack({ stem, tags, parts: q.parts, sourceLabel: q.sourceLabel });
  assert.equal(parsed.stem, stem);
  assert.deepEqual(parsed.tags, tags);
  assert.deepEqual(parsed.parts, q.parts);
  assert.equal(parsed.sourceLabel, reading.sourceLabel);
  assert.throws(() => unpack({ stem: stem + "!" }), /题干/);
  assert.throws(() => unpack({ stem, tags: [...tags, "拓展"] }), /标签/);
});

test("共享包拒绝非文本或超长的原题标识", () => {
  for (const sourceLabel of ["卷".repeat(101), 7, { number: "1" }]) {
    assert.throws(() => unpack({ stem: reading.stem, sourceLabel }), /原题标识/);
  }
});

test("共享包和小问表均拒绝错位、缺失、重复及格式错误的小问，失败后旧记录完整", t => {
  const db = memoryDb(t);
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE questions(id TEXT PRIMARY KEY); INSERT INTO questions VALUES ('q');");
  db.exec(partSchema);
  const { stem, parts } = normalizeStreamedQuestion(reading, english);
  replaceParts(db, "q", stem, parts);
  const [one, first, last] = parts;
  for (const invalid of [
    [one, last, first], [one, first], [one, first, first], [one, first, { ...last, key: "2.3" }],
    [one, first, { ...last, type: "essay" }], [one, first, { ...last, tags: ["词组·mint", "词组·mint"] }],
  ]) {
    assert.throws(() => unpack({ stem, parts: invalid }), /小问/);
    assert.throws(() => replaceParts(db, "q", stem, invalid), /小问/);
  }
  assert.deepEqual(readParts(db, ["q"]).get("q"), parts);
  assert.equal(db.prepare("SELECT stem FROM question_parts WHERE part_key='2.2'").pluck().get(), "② Why add compost?");
  db.exec("DELETE FROM questions WHERE id='q'");
  assert.equal(readParts(db, ["q"]).size, 0);
});
