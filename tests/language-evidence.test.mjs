import test from "node:test";
import assert from "node:assert/strict";
import { presetTags } from "../lib/education-taxonomy.ts";
import { normalizeStreamedQuestion } from "../lib/document-extraction.ts";
import { splitSharedMaterial } from "../lib/shared-material.ts";
import { frequentWords, lexicalTag } from "../lib/teaching-tags.ts";

function reading(n, text, previous, changes = {}) {
  return normalizeStreamedQuestion({ number: String(n), firstLinePage: 1, sourceLabel: "Reading Section B " + n,
    sharedMaterial: { firstNumber: String(n), text },
    type: "single", stem: "How does it work?", tags: ["任务·阅读理解"], ...changes,
  }, { pageCount: 1, allowedTags: presetTags("英语", "high"), previous });
}

test("第二外语使用实际词形，重音字符和组合音标不切成伪高频词", () => {
  const passage = "Les élèves étudient. Élèves, e\u0301le\u0300ves et les autres élèves.";
  assert.deepEqual(frequentWords(passage), [["élèves", 4]]);
  assert.ok(lexicalTag("词汇·élèves", passage, ""));
  assert.ok(lexicalTag("生词·élèves", passage, "", true));
  assert.ok(lexicalTag("词组·élèves étudient", passage, ""));
  assert.ok(lexicalTag("词汇·физика", "Это физика.", ""));
  assert.ok(lexicalTag("词汇·größer", "größer als", ""));
  for (const tag of ["词汇·ves", "词汇·élève", "词汇·eleves", "词汇·tudient", "词组·élèves autres"]) {
    assert.equal(lexicalTag(tag, passage, ""), false);
  }
  assert.deepEqual(frequentWords("请看上图。请看上图。请看上图。"), []);
});

test("同一阅读板块按相邻篇号共享完整作答要求，绝不复制前文、选项或另一板块的要求", () => {
  const instructions = "Section B\nDirections: Read the following passages. Answer the questions after each passage.";
  const a = reading(1, instructions + "\n\n(A)\nA tiny forest.");
  const b = reading(2, "(B)\nA ship.", a);
  const c = reading(3, "(C)\nA bird.", b);
  assert.equal(splitSharedMaterial(b.stem).text, instructions + "\n\n(B)\nA ship.");
  assert.equal(splitSharedMaterial(c.stem).text, instructions + "\n\n(C)\nA bird.");
  for (const q of [
    reading(2, "(C)\nA ship.", a), reading(2, "(B)\nA ship.", a, { sourceLabel: "Reading Section C 2" }),
    reading(3, "(B)\nA ship.", a), reading(2, "(B)\nDirections: A different task.", a),
    reading(2, "(B)\nA ship.", reading(1, "Directions: Read this passage.\n(A)\nForest.")),
    reading(2, "(B)\nA ship.", { ...a, extractionIssues: [{ field: "sharedMaterial" }] }),
  ]) assert.equal(q.stem.includes(instructions), false);
});

test("同级标题夹着空标题行且本题指向该行，才补充标题选择标签", () => {
  const passage = "Step 2: Make a list\nStep 3: _______\nStep 4: Start early";
  const label = "能力·标题选择";
  const stem = "Which of the following best fits the blank in Step 3?";
  assert.ok(reading(1, passage, null, { stem }).tags.includes(label));
  assert.ok(reading(1, "A trip", null, { stem: "Which is the best title?" }).tags.includes(label));
  for (const p of [passage.replace("Step 4", "Part 4"), passage.replace("Step 3", "Step 5"),
    passage.replace("______", "Buy ____"), passage.replace("Step 2", "Step 6")]) {
    assert.equal(reading(1, p, null, { stem }).tags.includes(label), false);
  }
});

test("填空与直接作图要求并存按解答保存，材料中提到作图不改变作答形式", () => {
  const row = (stem, text = "比较两张地图。") => reading(1, text, null, { stem, type: "fill" });
  for (const text of ["比例尺为___，请画出山脊线。", "判断___，说明理由。", "分析产生差异的原因___。", "请写出计算过程。"]) {
    assert.equal(row(text).type, "answer");
  }
  for (const text of ["原因是___。", "写出原因是___的例子。", "请填写‘说明理由’的英文___。", "给出选项 A. 说明理由 B. 猜想"]) {
    assert.equal(row(text).type, "fill");
  }
  assert.equal(row("表示方向的符号为___。", "在图中画出等高线后，记录观察。").type, "fill");
});
