import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { normalizeStreamedQuestion } from "../lib/document-extraction.ts";
import { normalizeIsolatedQuestion } from "../lib/question-extraction.ts";
import { presetTags } from "../lib/education-taxonomy.ts";
import { materialCountForReview } from "../lib/material-count.ts";
import { partSpans, selectedParts } from "../lib/question-parts.ts";
import { splitSharedMaterial } from "../lib/shared-material.ts";
import { needsStructureReview, noStructureIssuesSql } from "../lib/structure-review.ts";
import { approveDocumentsWithoutReview } from "../lib/document-bulk-actions.ts";
import { subjectExtractionChecklist } from "../lib/subject-extraction.ts";

function question(number, changes = {}, previous) {
  return normalizeStreamedQuestion({
    number: String(number), sourceLabel: "Reading " + number, firstLinePage: 1, type: "answer",
    stem: "Find the answer.", options: [], needsHumanReview: false, ...changes,
  }, { pageCount: 3, allowedTags: presetTags("英语", "high"), previous });
}

function grammar(n, extra = {}, previous) {
  const first = { firstNumber: "1", openBlank: true, text: "I (1)____ (watch) birds. (2)____ many? I saw (3)____, 100% sure!" };
  return question(n, { type: "fill", stem: "", sourceLabel: "Section A (" + n + ")",
    sharedMaterial: { ...(n === 1 ? first : { firstNumber: "1" }), blankMarker: "(" + n + ")____", ...extra } }, previous);
}

test("只有确实出现在同一篇原文中的唯一空位可以去掉附带的提示词", () => {
  const one = grammar(1, { blankMarker: "I (1)____ (watch)" });
  const two = grammar(2, { blankMarker: "(2)____ many?" }, one);
  const three = grammar(3, { blankMarker: "(3)____, 100% sure!" }, two);
  for (const [i, q] of [one, two, three].entries()) {
    const group = splitSharedMaterial(q.stem);
    assert.equal(q.needsHumanReview, false);
    assert.equal(group.blankMarker, "(" + (i + 1) + ")____");
    assert.equal(group.openBlank, true);
    assert.equal(group.text, splitSharedMaterial(one.stem).text);
  }
  for (const blankMarker of ["I (1)____ (invent)", "(2)____", "watch", "(1)____ (watch) birds. (2)____"]) {
    assert.equal(grammar(1, { blankMarker }).stem, "");
  }
  assert.equal(grammar(1, { text: "I (1)____ (watch) and __1__.", blankMarker: "I (1)____" }).stem, "");
  assert.equal(grammar(2, { openBlank: false }, one).stem, "");
  assert.equal(grammar(3, {}, one).stem, "");
  assert.equal(grammar(2, {}, { ...one, sourceLabel: "Section B (1)" }).stem, "");
  assert.equal(grammar(2, {}, { ...one, extractionIssues: [{ field: "sharedMaterial.text" }] }).stem, "");
});

test("完形短引文保留本空及本题选项，数字子串与跨空引用不能替代原文", () => {
  const text = "Use the __21__ and __22__ together.";
  const row = marker => question(1, { stem: "", type: "single", sourceLabel: "A 21",
    options: [{ key: "A", content: "key" }, { key: "B", content: "lock" }],
    sharedMaterial: { firstNumber: "1", text, blankMarker: marker } });
  assert.equal(splitSharedMaterial(row("the __21__ and").stem).blankMarker, "__21__");
  for (const marker of ["__2", "the __22__", "__21__ and __22__", "his __21__"]) assert.equal(row(marker).stem, "");
});

const complete = { done: true, interrupted: false, pageCount: 2 };
test("完整的编号空和未编号写作只可转入核对，可信盘点、中断、倒页、重号、缺题或不完整的末题不放行", () => {
  const one = grammar(1);
  const two = grammar(2, {}, one);
  const writing = question(3, { sourceLabel: "III. Guided Writing", firstLinePage: 2 });
  const questions = [one, two, writing];
  const run = patch => materialCountForReview({ ...complete, declared: 2, questions, ...patch });
  assert.equal(run({}), 3);
  for (const values of [
    { inventory: 2 }, { interrupted: true }, { declared: 4 }, { done: false }, { pageCount: 3 },
    { questions: [one, two, { ...writing, sourceLabel: "A" }] },
    { questions: [one, two, { ...writing, number: "4" }] },
    { questions: [one, two, { ...writing, sourceLabel: "Reading 3", stem: "" }] },
    { questions: [one, two, { ...writing, extractionIssues: [{ code: "duplicate_question" }] }] },
    { questions: [one, two, { ...writing, type: "fill" }] },
    { questions: [{ ...one, page: 2 }, two, writing] },
    { questions: [question(1), question(2), writing] },
  ]) assert.equal(run(values), null);
});

test("分节重号必须有连续且互不混用的印刷编号和共同材料，不能通过更改题数掩盖缺题", () => {
  const questions = ["甲 1", "甲 2", "乙 1", "乙 2", "乙 3"].map((sourceLabel, i) => question(i + 1, {
    sourceLabel, firstLinePage: i < 2 ? 1 : 2,
    sharedMaterial: { firstNumber: i < 2 ? "1" : "3", text: i < 2 ? "观察记录 A" : "观察记录 B" },
  }));
  const run = patch => materialCountForReview({ ...complete, declared: 4, questions, ...patch });
  assert.equal(run({}), 5);
  for (const bad of [{ sourceLabel: "甲 3" }, { sourceLabel: "乙 2" }, { sourceLabel: "乙 4" },
    { sourceLabel: "丙 1" }, { stem: "独立一题" }, { stem: questions[0].stem }]) {
    assert.equal(run({ questions: [...questions.slice(0, -1), { ...questions.at(-1), ...bad }] }), null);
  }
  assert.equal(run({ declared: 6 }), null);
  assert.equal(run({ declared: 2 }), null);
  assert.equal(run({ inventory: 4 }), null);
});

test("公式行尾圈号、行尾括号不抢占独立设问编号；漏标时仅对明确可作答项生成复核草稿", () => {
  const stem = "条件如下\n$x=y$ ①\n$y=z$ ②\n$a=b$ （1）\n$b=c$ （2）\n① 求出数值。 \n② 说明理由。";
  assert.deepEqual(partSpans(stem).map(span => span.key), ["1", "2"]);
  const q = question(1, { stem, parts: [] });
  assert.deepEqual(q.parts.map(p => p.type), ["answer", "answer"]);
  assert.ok(q.extractionIssues.some(i => i.code === "parts_inferred"));
  assert.equal(q.needsHumanReview, true);
  assert.equal(q.stem, stem);
  const prose = question(2, { stem: "（1）小船驶离码头。\n（2）小船返回了港口。" });
  assert.equal(prose.parts, undefined);
  const article = question(3, { stem: "题目\n（1）选择正确的词（　）。\n（2）写出理由。", parts: [{ key: "1", type: "single", tags: [] }] });
  assert.equal(article.parts, undefined);
  assert.equal(article.needsHumanReview, true);
});

test("只有一问用到的词组下沉，跨题共享词汇保留，选择其他小问不会带走兄弟题用词", () => {
  const q = question(1, {
    stem: "Read the story.\n（1）Which wooden pier was closed?\n（2）Describe the boat.",
    sharedMaterial: { firstNumber: "1", text: "They made a careful choice near a river." },
    tags: ["词汇·wooden pier", "词汇·river", "词组·careful choice", "词组·river boat"],
    parts: [{ key: "1", type: "answer", tags: [] }, { key: "2", type: "answer", tags: [] }],
  });
  assert.deepEqual(q.tags, ["词汇·river", "词组·careful choice"]);
  assert.deepEqual(q.parts.map(p => p.tags), [["词组·wooden pier"], []]);
  const result = selectedParts({ ...q, tags: [...q.tags, "词组·wooden pier"] }, ["2"]);
  assert.equal(result.warning, undefined);
  assert.deepEqual(result.question.tags, q.tags);
});

test("题号前的上下文、加点和图表不能无提示丢失，不凭关键词借用旁题", () => {
  const row = (stem, subject = "语文", extra = {}) => normalizeIsolatedQuestion({
    number: "1", sourceLabel: "一 1", stem, type: "answer", options: [], assets: [], missingImages: [],
    expectedImageCount: 0, unlocatedImages: false, needsHumanReview: false, ...extra,
  }, { pageCount: 1, candidates: [], allowedTags: [], subject });
  for (const item of [row("结合全文，概括原因。"), row("加点字的读音是（　）。"),
    row("说明画线句的作用。"), row("如图所示，计算。", "物理"), row("轨道表示式正确的是", "化学"),
    row("写出［结构式见原卷］的名称。", "化学")]) {
    assert.equal(item.needsHumanReview, true);
    assert.ok(needsStructureReview(item.extractionIssues));
    assert.equal(item.assets.length, 0);
  }
  assert.equal(needsStructureReview(row("积累好词好句。").extractionIssues), false);
  assert.equal(needsStructureReview(row("加点字的读音。山̣").extractionIssues), false);
  assert.equal(needsStructureReview(row("结合全文，概括原因。", "语文", { sharedMaterial: { firstNumber: "1", text: "测试文本" } }).extractionIssues), false);
});

test("关闭 AI 审核后批量完成仍排除材料、小问和题序疑点，正文和答案的普通诊断保持原有语义", t => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE documents (id, owner_id, name, status, source_removed_at, updated_at);" +
    "INSERT INTO documents VALUES ('doc','owner','doc','reviewing',NULL,'');" +
    "CREATE TABLE questions (id,document_id,extraction_issues_json,needs_human_review,status,updated_at)");
  const insert = db.prepare("INSERT INTO questions VALUES (?, 'doc', ?, 1, 'needs_attention', '')");
  for (const field of ["parts", "parts.tags", "context", "sharedMaterial.text", "sequence", "answer", "analysis"]) {
    const issues = [{ field }];
    insert.run(field, JSON.stringify(issues));
    const row = db.prepare("SELECT " + noStructureIssuesSql + " AS ok FROM questions WHERE id=?").get(field);
    assert.equal(Boolean(row.ok), !needsStructureReview(issues));
  }
  const outcome = approveDocumentsWithoutReview(db, {
    ownerId: "owner", documentIds: ["doc"], skipHumanReview: true, timestamp: "after", reviewReadinessError: () => null,
  });
  assert.equal(outcome.changed, 2);
  assert.deepEqual(db.prepare("SELECT id FROM questions WHERE status='approved' ORDER BY id").pluck().all(), ["analysis", "answer"]);
  assert.equal(outcome.documents[0].status, "reviewing");
});

test("读页前按学科提示材料、图表与小问要求", () => {
  for (const [subject, key] of [["英语", "Directions"], ["语文", "加点字"], ["化学", "键线式"], ["物理", "计算过程"], ["历史", "史料"]]) {
    const prompt = subjectExtractionChecklist(subject);
    for (const word of [key, "firstNumber", "sharedMaterial", "parts"]) assert.ok(prompt.includes(word));
  }
});
