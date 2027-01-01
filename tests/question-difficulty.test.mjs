import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { normalizeStreamedQuestion } from "../lib/document-extraction.ts";
import { stripLeadingQuestionNumber } from "../lib/question-text.js";
import { validateQuestionPayload } from "../lib/question-payload.ts";
import { readQuestionPackage } from "../lib/question-package-format.ts";
import { materialCountForReview } from "../lib/material-count.ts";

test("stripLeadingQuestionNumber strips dotted book number and star difficulty markers when matching sourceLabel", () => {
  assert.equal(
    stripLeadingQuestionNumber("2.1.1 * 化简 $(1+x)$", "1", "§2.1 整式的运算 2.1.1", 1),
    "化简 $(1+x)$",
  );
  assert.equal(
    stripLeadingQuestionNumber("**** 求证 $BD=2CE$", "1", "§9.1 全等三角形 9.1.1", 4),
    "求证 $BD=2CE$",
  );
  assert.equal(
    stripLeadingQuestionNumber("1. 已知 $a=1$", "1"),
    "已知 $a=1$",
  );
});

test("normalizeStreamedQuestion extracts integer and star-string difficulty and preserves sourceLabel", () => {
  const q1 = normalizeStreamedQuestion({
    number: "1",
    sourceLabel: "§2.1 整式的运算 2.1.1",
    difficulty: 3,
    type: "answer",
    stem: "2.1.1 *** 计算 $x^2+y^2$",
    answer: "$2$",
    analysis: "解析略",
    firstLinePage: 1,
    sourcePages: [1],
    answerPages: [1],
    assets: [],
    tags: [],
    needsHumanReview: false,
  }, { pageCount: 1, allowedTags: [] });
  assert.equal(q1.difficulty, 3);
  assert.equal(q1.sourceLabel, "§2.1 整式的运算 2.1.1");
  assert.equal(q1.stem, "计算 $x^2+y^2$");

  const q2 = normalizeStreamedQuestion({
    number: "2",
    sourceLabel: "§9.1 9.1.2",
    difficulty: "****",
    type: "answer",
    stem: "求证",
    answer: "",
    analysis: "",
    firstLinePage: 1,
    sourcePages: [1],
    answerPages: [1],
    assets: [],
    tags: [],
    needsHumanReview: false,
  }, { pageCount: 1, allowedTags: [] });
  assert.equal(q2.difficulty, 4);

  const q3 = normalizeStreamedQuestion({
    number: "3",
    difficulty: null,
    type: "answer",
    stem: "无难度标记题",
    answer: "",
    analysis: "",
    firstLinePage: 1,
    sourcePages: [1],
    answerPages: [1],
    assets: [],
    tags: [],
    needsHumanReview: false,
  }, { pageCount: 1, allowedTags: [] });
  assert.equal(q3.difficulty, undefined);
});

test("validateQuestionPayload and shared package format validate difficulty 1..5 or null", () => {
  const base = {
    number: "1",
    type: "answer",
    stem: "已知 $x=1$",
    answer: "1",
    analysis: "",
    page: 1,
    bbox: { x: 0, y: 0, width: 10, height: 10 },
    status: "pending",
    confidence: 0.9,
    needsHumanReview: false,
    tags: [],
    assets: [],
  };
  assert.equal(validateQuestionPayload({ ...base, difficulty: 4 }), null);
  assert.equal(validateQuestionPayload({ ...base, difficulty: null }), null);
  assert.ok(validateQuestionPayload({ ...base, difficulty: 6 }));
  assert.ok(validateQuestionPayload({ ...base, difficulty: 0 }));

  const pkg = {
    format: "jianti-question-bank",
    schemaVersion: 1,
    packageId: "pkg-diff-1",
    title: "多功能题典",
    exportedAt: "2027-01-01T00:00:00.000Z",
    questionCount: 1,
    questions: [{
      externalId: "q-1",
      parentExternalId: null,
      variationKind: null,
      variationReview: null,
      folderPath: ["多功能题典", "第2章 代数式"],
      number: "1",
      sourceLabel: "§2.1 整式的运算 2.1.1",
      difficulty: 2,
      type: "answer",
      stem: "化简 $(1+x)$",
      options: [],
      answer: "$1+x$",
      analysis: "略",
      tags: [],
      source: {
        documentKey: "doc-1",
        documentName: "第2章",
        subject: "数学",
        grade: "九年级",
        year: null,
        examType: null,
        region: null,
        textbook: null,
        school: null,
      },
      assets: [],
    }],
  };
  const parsed = readQuestionPackage(gzipSync(Buffer.from(JSON.stringify(pkg))));
  assert.equal(parsed.questions[0].difficulty, 2);
  assert.equal(parsed.questions[0].sourceLabel, "§2.1 整式的运算 2.1.1");
});

test("materialCountForReview accepts complete monotonic dotted-book sequences when preliminary meta undercounted", () => {
  const mk = (number, sourceLabel, page) => normalizeStreamedQuestion({
    number: String(number), sourceLabel, difficulty: 2, type: "answer",
    stem: `题目 ${sourceLabel}`, answer: "1", analysis: "解析",
    firstLinePage: page, sourcePages: [page], answerPages: [page],
    assets: [], tags: [], needsHumanReview: false,
  }, { pageCount: 2, allowedTags: [] });
  const questions = [
    mk(1, "§2.1 2.1.21", 1),
    mk(2, "§2.1 2.1.22", 1),
    mk(3, "§2.2 2.2.1", 2),
    mk(4, "§2.2 2.2.2", 2),
  ];
  assert.equal(materialCountForReview({ questions, declared: 3, done: true, interrupted: false, pageCount: 2 }), 4);
  // Reject non-sequential gaps or duplicate dotted numbers
  const withGap = [questions[0], mk(2, "§2.1 2.1.24", 1), questions[2], questions[3]];
  assert.equal(materialCountForReview({ questions: withGap, declared: 3, done: true, interrupted: false, pageCount: 2 }), null);
});
