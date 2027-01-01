import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { assignmentPapers, remediationSelections } from "../lib/assignment-papers.ts";
import { allQuestionTags } from "../lib/question-parts.ts";
import { paperSelection } from "../lib/subject-papers.ts";

test("布置作业只列可用的已组试卷，上传原卷与空卷不进入候选", () => {
  const available = { id: "saved", kind: "assembled", questionCount: 1 };
  assert.deepEqual(assignmentPapers([{ ...available, kind: "uploaded", id: "uploaded" }, available,
    { ...available, id: "empty", questionCount: 0 }]), [available]);
});

test("从选问组卷到作业成绩和补练，按快照恢复同一道题同一小问", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "jianti-remediation-"));
  const env = { JIANTI_DATA_DIR: directory, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_DATABASE_PROVIDER: "sqlite", DATABASE_URL: "" };
  const original = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let db;
  t.after(() => {
    db?.close();
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  t.mock.method(globalThis, "fetch", () => assert.fail("测试不应联网"));
  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  const { replaceParts } = await import("../db/question-parts.ts");
  const { POST } = await import("../server/http/handlers/papers/route.ts");
  const { getPaperLibrary } = await import("../lib/paper-library.ts");
  const { getApprovedQuestions } = await import("../lib/question-repository.ts");
  const { createTeachingClass, importClassRoster, createAssignment, getAssignmentDetail, saveSubmissionScores } = await import("../lib/school-workflow.ts");
  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), directory);
  const scope = { subject: "英语", stage: "middle" };
  const stem = "读短文。\n（1）Define umbrella.\n（2）A pillow means ____.";
  db.exec("INSERT INTO documents (id,owner_id,name,mime_type,status,page_count,subject,grade,created_at,updated_at) VALUES ('doc','teacher','测试卷','application/pdf','complete',1,'英语','初三','t','t')");
  db.prepare("INSERT INTO questions (id,document_id,number,type,stem,answer,analysis,status,page_number,bbox_json,created_at,updated_at) VALUES ('q','doc','1','answer',?,?,?,'approved',1,'{}','t','t')")
    .run(stem, "（1）雨伞\n（2）枕头", "（1）遮雨用具。\n（2）用于睡觉。");
  replaceParts(db, "q", stem, [{ key: "1", type: "answer", tags: ["能力·观点判断"] },
    { key: "2", type: "fill", tags: ["能力·提取信息"] }]);
  // Old libraries can still have lexical evidence on the parent.
  db.exec("INSERT INTO tags(id,name,created_at) VALUES ('u','词汇·umbrella','t'), ('m','材料·短文','t'); INSERT INTO question_tags(question_id,tag_id) VALUES ('q','u'),('q','m')");
  const save = async (id, partSelections) => POST(new Request("http://localhost/api/papers?" + new URLSearchParams(scope), {
    method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": "teacher" },
    body: JSON.stringify({ id, title: "选问卷", questionIds: ["q"], scores: { q: 5 }, settings: { partSelections } }),
  }));
  assert.equal((await save("cut", { q: ["2"] })).status, 201);
  const library = (await getPaperLibrary("teacher", scope)).papers;
  assert.equal(assignmentPapers(library).length, 1);
  assert.deepEqual(assignmentPapers(library)[0].tags.sort(), ["能力·提取信息", "材料·短文"].sort());
  assert.ok(library.find(paper => paper.kind === "uploaded").tags.includes("词汇·umbrella"));
  const cls = await createTeachingClass("teacher", { name: "测试班", grade: "九年级", subject: "英语", schoolYear: "2026" });
  await importClassRoster("teacher", cls.id, [{ studentNo: "01", name: "测试同学", seatNumber: "1" }]);
  const assignment = await createAssignment("teacher", { title: "作业", paperId: "cut", classIds: [cls.id] });
  const detail = () => getAssignmentDetail("teacher", assignment.id);
  await assert.rejects(getAssignmentDetail("other", assignment.id), /作业不存在/);
  const ungraded = await detail();
  const [source] = await getApprovedQuestions("teacher", ["q"], scope);
  assert.ok(remediationSelections(ungraded, [source], scope).error);
  await saveSubmissionScores("teacher", assignment.id, ungraded.submissions[0].id, { scores: { q: 0 } });
  // The teacher edits the original paper after assigning. The weak question
  // must still point to the second part used for this assignment.
  assert.equal((await save("cut", { q: ["1"] })).status, 200);
  const graded = await detail();
  assert.deepEqual(graded.analytics.weakQuestionIds, ["q"]);
  assert.deepEqual(graded.analytics.tags, [{ tag: "能力·提取信息", earned: 0, maximum: 5, rate: 0 }]);
  const snapshot = graded.items[0].snapshot;
  assert.deepEqual(snapshot.partKeys, ["2"]);
  assert.equal(snapshot.type, "fill");
  assert.equal(snapshot.answer, "（2）枕头");
  assert.equal(snapshot.analysis, "（2）用于睡觉。");
  const restored = remediationSelections(graded, [source], scope);
  assert.deepEqual(restored.partSelections, { q: ["2"] });
  const [selected] = paperSelection([source], restored.partSelections);
  assert.equal(selected.stem, snapshot.stem);
  assert.equal(selected.answer, snapshot.answer);
  assert.deepEqual(allQuestionTags(selected).sort(), snapshot.tags.sort());
  assert.equal((await save("retry", restored.partSelections)).status, 201);
  assert.match(remediationSelections(graded, [], { subject: "物理", stage: "high" }).error, /初中英语/);
  for (const questions of [[], [{ ...source, status: "pending" }], [{ ...source, parts: [] }],
    [{ ...source, stem: source.stem.replace("pillow", "house") }],
    [{ ...source, source: { ...source.source, subject: "数学" } }]]) {
    const failed = remediationSelections(graded, questions, scope);
    assert.ok(failed.error);
    assert.equal(failed.partSelections, undefined);
  }
  const legacy = structuredClone(graded);
  legacy.items[0].snapshot = { stem: snapshot.stem, type: snapshot.type };
  assert.ok(remediationSelections(legacy, [source], scope).error);
  legacy.items[0].snapshot = { stem: source.stem, type: source.type };
  assert.deepEqual(remediationSelections(legacy, [source], scope).partSelections, {});
  legacy.items[0].snapshot = { ...snapshot, subject: "计算机" };
  const alias = { ...source, source: { ...source.source, subject: "信息科技" } };
  assert.deepEqual(remediationSelections(legacy, [alias], { ...scope, subject: "信息技术" }).partSelections, { q: ["2"] });
});
