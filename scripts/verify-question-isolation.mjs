// Run: node --import ./server/register.mjs --import tsx scripts/verify-question-isolation.mjs
// Only a local fake provider and a new isolated database are used.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

process.env.JIANTI_DATA_DIR = path.resolve("tmp", `question-isolation-${crypto.randomUUID()}`);
mkdirSync(process.env.JIANTI_DATA_DIR, { recursive: true });
const { ensureDatabase } = await import("../db/bootstrap.ts");
const { getSqlite } = await import("../db/index.ts");
const { putFile } = await import("../lib/file-storage.ts");
const { encryptSecret } = await import("../lib/secret-box.ts");
const { extractDocument } = await import("../server/services/extraction.ts");
const { finalizeDocument } = await import("../server/services/document-finalize.ts");
const { saveQuestion } = await import("../server/services/question-review.ts");
const { loadQuestionForAiReview } = await import("../server/services/question-ai-review.ts");
let output = "";
const requests = [];
const server = createServer(async (req, res) => {
  let body = ""; for await (const chunk of req) body += chunk;
  requests.push(JSON.parse(body));
  assert.equal(requests.at(-1).stream, true, "automatic review is off");
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (let i = 0; i < output.length; i += 11) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: output.slice(i, i + 11) } }] })}\n\n`);
  res.end("data: [DONE]\n\n");
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  await ensureDatabase();
  const db = getSqlite(), timestamp = new Date().toISOString();
  const secret = await encryptSecret("local-fixture-only");
  db.prepare(`INSERT INTO model_profiles (id,owner_id,display_name,provider,base_url,model,api_key_ciphertext,api_key_iv,created_at,updated_at)
    VALUES ('fixture','local-demo','fixture','openai-chat-completions',?,'xiaomi/mimo-v2.6-flash',?,?,?,?)`)
    .run(`http://127.0.0.1:${server.address().port}/v1`, secret.ciphertext, secret.iv, timestamp, timestamp);
  const page = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500">
    <rect width="500" height="500" fill="white"/><path d="M35 40H310" stroke="black" stroke-width="3"/>
    <text x="35" y="90" font-size="24">1. 1+1=___  2. 2+0=___  3. 3-1=___</text></svg>`)).png().toBuffer();
  const rawQuestion = (number, stem = "原卷第" + number + "题") => JSON.stringify({ event: "question", question: {
    number: String(number), type: "fill", stem, answer: "2", analysis: "解析" + number, firstLinePage: 1, sourcePages: [1],
    answerPages: [1], assets: [], expectedImageCount: 0, missingImages: [], unlocatedImages: false, needsHumanReview: false, tags: [],
  } });
  const rows = id => db.prepare("SELECT * FROM questions WHERE document_id=? ORDER BY CAST(number AS INTEGER)").all(id);
  const saved = id => loadQuestionForAiReview("local-demo", id).question;
  const checkpoint = id => JSON.parse(db.prepare("SELECT completed_question_numbers_json FROM document_jobs WHERE document_id=?").get(id).completed_question_numbers_json);
  const extract = documentId => extractDocument("local-demo", { documentId, profileId: "fixture" });
  async function prepare(id, image = page) {
    db.prepare("INSERT INTO documents (id,owner_id,name,mime_type,status,page_count,created_at,updated_at) VALUES (?,'local-demo','fixture','image/png','extracting',1,?,?)").run(id, timestamp, timestamp);
    db.prepare("INSERT INTO document_jobs(document_id,owner_id,status,queued_at,updated_at) VALUES (?,'local-demo','queued',?,?)").run(id, timestamp, timestamp);
    await putFile(id + "/page.png", image);
    db.prepare("INSERT INTO pages (id,document_id,page_number,storage_key,width,height,created_at) VALUES (?,?,1,?,500,500,?)").run(id + "-p", id, id + "/page.png", timestamp);
  }
  async function run(id, records, { failure, done = true } = {}) {
    const before = requests.length;
    const trailer = done ? ['{"event":"done"}', '{"event":"done"}', '{"event":"meta","questionCount":999}'] : [];
    output = ['{"event":"meta","questionCount":3}', ...records, ...trailer].join("\n");
    const extracted = await extract(id);
    assert.equal(requests.length, before + 1);
    const finalized = await finalizeDocument("local-demo", id);
    const status = db.prepare("SELECT status FROM documents WHERE id=?").get(id).status;
    if (failure) {
      assert.equal(extracted.status, 502, JSON.stringify(extracted.body));
      assert.equal(extracted.body.code, "incomplete_extraction");
      assert.equal(extracted.body.retryable, true);
      assert.match(extracted.body.error, failure);
      assert.equal(finalized.status, 409, JSON.stringify(finalized.body));
      assert.equal(finalized.body.completePages, 0);
      assert.equal(finalized.body.failedPages, 1);
      assert.equal(status, "failed");
      return extracted.body;
    }
    assert.equal(extracted.status, 200, JSON.stringify(extracted.body));
    assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
    assert.equal(status, "reviewing");
    assert.equal(db.prepare("SELECT question_total FROM document_jobs WHERE document_id=?").get(id).question_total, 3);
    assert.deepEqual(extracted.body.questions.map(q => q.number), ["1", "2", "3"]);
    return extracted.body.questions;
  }

  // Real blank-page preflight remains active, before any model request.
  await prepare("blank", await sharp({ create: { width: 500, height: 500, channels: 3, background: "white" } }).png().toBuffer());
  const blank = await extract("blank");
  assert.equal(blank.status, 502);
  assert.equal(blank.body.code, "page_images_blank");
  assert.equal(blank.body.retryable, false);
  assert.equal(requests.length, 0);
  assert.deepEqual(rows("blank"), []);

  const brokenRecord = '{"event":"question","question":{"number":"2","stem": broken}}';
  for (const [id, middle] of [["broken", [brokenRecord]], ["missing", []], ["empty", [rawQuestion(2, "  ")]]]) {
    await prepare(id);
    const failure = await run(id, [rawQuestion(1), ...middle, rawQuestion(3)], { failure: /漏识别第 2 题/ });
    assert.equal(failure.savedQuestionCount, 2);
    assert.deepEqual(checkpoint(id), ["1", "3"]);
    const retained = rows(id);
    assert.deepEqual(retained.map(q => [q.number, q.stem, q.analysis, q.status]), [
      ["1", "原卷第1题", "解析1", "pending"], ["3", "原卷第3题", "解析3", "pending"],
    ], "no placeholder and no neighbour reassignment");
    const good = saved(retained[1].id);
    assert.equal((await saveQuestion("local-demo", good.id, { ...good, status: "approved" })).status, 409);
    assert.deepEqual(rows(id), retained);
    if (id !== "broken") continue;
    // Failed runs keep immutable evidence in the model trace, not a completed extraction.
    const traces = path.join(process.env.JIANTI_DATA_DIR, "model-traces");
    const trace = readdirSync(traces).map(date => path.join(traces, date, failure.traceId)).find(dir => existsSync(dir));
    assert.ok(trace);
    assert.ok(readFileSync(path.join(trace, "output.txt"), "utf8").includes(brokenRecord));
    assert.equal(JSON.parse(readFileSync(path.join(trace, "validation.json"), "utf8")).status, "failed");

    // A resumed stream may send conflicting copies on both sides of the gap.
    await run(id, [rawQuestion(1, "错误复写1"), rawQuestion(2), rawQuestion(2, "冲突证据"), rawQuestion(3, "错误复写3")]);
    assert.match(JSON.stringify(requests.at(-1)), /从第 2 题开始/);
    assert.deepEqual(checkpoint(id), ["1", "2", "3"]);
    const current = rows(id);
    assert.deepEqual(current.filter(q => q.number !== "2").map(q => [q.id, q.stem, q.analysis, q.answer]),
      retained.map(q => [q.id, q.stem, q.analysis, q.answer]));
    const duplicate = saved(current[1].id);
    assert.equal(duplicate.stem, "原卷第2题");
    assert.equal(duplicate.status, "needs_attention");
    assert.equal(duplicate.needsHumanReview, true);
    assert.equal(duplicate.extractionIssues[0].code, "duplicate_question");
    const approved = await saveQuestion("local-demo", good.id, { ...saved(good.id), status: "approved", needsHumanReview: false });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(saved(good.id).status, "approved");
    const edit = { ...duplicate, stem: "人工补录", status: "approved", needsHumanReview: false };
    const blocked = await saveQuestion("local-demo", duplicate.id, edit);
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /识别异常/);
    assert.equal(saved(duplicate.id).stem, "原卷第2题");
    const repaired = await saveQuestion("local-demo", duplicate.id, { ...edit, extractionIssuesResolved: true });
    assert.equal(repaired.status, 200, JSON.stringify(repaired.body));
    assert.deepEqual(saved(duplicate.id).extractionIssues, []);
    const audit = JSON.parse(db.prepare("SELECT raw_json FROM extraction_runs WHERE document_id=?").get(id).raw_json);
    assert.deepEqual(audit.streamIssues.map(issue => issue.code), ["duplicate_done", "duplicate_meta"]);
    assert.ok(audit.questions.find(q => q.number === "2")._extractionIssues[0].raw.includes("冲突证据"));
    assert.ok(readFileSync(path.join(trace, "output.txt"), "utf8").includes(brokenRecord));
    const before = requests.length;
    assert.equal((await extract(id)).body.idempotentReplay, true);
    assert.equal(requests.length, before);
    assert.equal(saved(duplicate.id).stem, "人工补录");
  }

  await prepare("interrupted");
  const interrupted = await run("interrupted", [1, 2, 3].map(n => rawQuestion(n)), { failure: /未收到结束事件/, done: false });
  assert.equal(interrupted.savedQuestionCount, 3);
  const prior = rows("interrupted");
  assert.deepEqual(checkpoint("interrupted"), ["1", "2", "3"]);
  // A protocol-only continuation is sufficient, but not a fabricated fourth question.
  await run("interrupted", []);
  assert.deepEqual(rows("interrupted").map(q => [q.id, q.stem, q.analysis]), prior.map(q => [q.id, q.stem, q.analysis]));

  await prepare("recovered");
  const recoverable = rawQuestion(2).slice(0, -1);
  const recovered = await run("recovered", [rawQuestion(1), recoverable, rawQuestion(3)]);
  assert.equal(recovered[1].stem, "原卷第2题");
  assert.equal(recovered[1].extractionIssues[0].code, "repaired_json");
  assert.ok(recovered[1].extractionIssues[0].raw.includes("原卷第2题"));
  assert.equal(recovered[2].status, "pending");

  async function seedTeacherRows(id, extra = false) {
    await prepare(id);
    const fixtures = [[1, "approved", "教师已审核"], [2, "pending", "已有草稿"]];
    if (extra) fixtures.push([4, "pending", "既有额外题目"]);
    for (const [number, status, stem] of fixtures) {
      db.prepare(`INSERT INTO questions (id,document_id,number,type,stem,answer,analysis,page_number,bbox_json,status,needs_human_review,created_at,updated_at)
        VALUES (?,?,?,'fill',?,?,?,1,'{}',?,0,?,?)`)
        .run(id + "-" + number, id, String(number), stem, "手写答案" + number, "手写解析" + number, status, timestamp, timestamp);
    }
    return rows(id);
  }
  const existing = await seedTeacherRows("retained");
  const repeated = [rawQuestion(1), rawQuestion(2), rawQuestion(3)];
  await run("retained", repeated);
  const [approved, draft] = rows("retained");
  assert.deepEqual(approved, existing[0], "successful resume keeps the teacher's approval and content");
  // Finalization refreshes pending rows' timestamps.
  assert.deepEqual(draft, { ...existing[1], updated_at: draft.updated_at });

  const seeded = await seedTeacherRows("extra", true);
  const conflict = await run("extra", repeated, { failure: /题号 4 超过原卷总题数 3/ });
  assert.equal(conflict.savedQuestionCount, 1);
  const preserved = rows("extra").filter(q => q.number !== "3");
  // The documents_failed_unapproves_questions invariant withdraws approval only.
  assert.deepEqual(preserved, [
    { ...seeded[0], status: "needs_attention", needs_human_review: 1, updated_at: preserved[0].updated_at },
    seeded[1], seeded[2],
  ]);
  assert.deepEqual(checkpoint("extra"), ["1", "2", "3", "4"]);
  assert.deepEqual(rows("retained")[0], approved, "failure is scoped to one document");
  console.log("PASS: blank page preflight, incomplete streams blocked, durable neighbours, scoped review, raw audit, resume and replay");
} finally {
  await new Promise(resolve => server.close(resolve));
  getSqlite().close();
}
