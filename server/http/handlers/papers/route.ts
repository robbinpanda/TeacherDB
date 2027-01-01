import { maxParts, selectedParts } from "../../../../lib/question-parts";
import { selectedQuestionSources } from "../../../../lib/question-repository";
import { canonicalEducationSubject } from "../../../../lib/education-taxonomy";
import { requestEducationScope, documentScopeSql } from "../../../../lib/education-scope";
import { getSqlite, sqliteTransaction } from "../../../../db";
import { ensureDatabase } from "../../../../db/bootstrap";
import { now, requestOwner } from "../../../../lib/server";
import { readJsonPayload } from "../../../../lib/request-payload";


export async function POST(request: Request) {
  await ensureDatabase();
  const parsed = await readJsonPayload<{
    id?: string;
    title?: string;
    subtitle?: string;
    questionIds?: string[];
    scores?: Record<string, number>;
    settings?: Record<string, unknown>;
  }>(request);
  if (!parsed.ok) return parsed.response;
  const payload = parsed.value;
  if ((payload.id !== undefined && typeof payload.id !== "string")
    || typeof payload.title !== "string"
    || (payload.subtitle !== undefined && typeof payload.subtitle !== "string")
    || !Array.isArray(payload.questionIds)
    || payload.questionIds.some((value) => typeof value !== "string" || !value.trim() || value.length > 100)
    || (payload.scores !== undefined && (!payload.scores || typeof payload.scores !== "object" || Array.isArray(payload.scores)))
    || (payload.settings !== undefined && (!payload.settings || typeof payload.settings !== "object" || Array.isArray(payload.settings)))) {
    return Response.json({ error: "试卷数据格式无效" }, { status: 400 });
  }
  const id = payload.id?.trim() || crypto.randomUUID();
  const title = payload.title?.trim();
  const questionIds = Array.from(new Set(payload.questionIds.map((value) => value.trim()))).slice(0, 500);
  if (!title) return Response.json({ error: "试卷标题不能为空" }, { status: 400 });
  if (title.length > 120 || (payload.subtitle?.length ?? 0) > 300 || id.length > 100) {
    return Response.json({ error: "试卷标题、副标题或编号过长" }, { status: 400 });
  }
  if (!questionIds.length) return Response.json({ error: "请先从题库选择题目" }, { status: 400 });
  const ownerId = requestOwner(request);
  const scope = requestEducationScope(request);
  const filter = documentScopeSql(scope);
  const sqlite = getSqlite();
  const existing = sqlite.prepare("SELECT owner_id AS ownerId, settings_json AS settingsJson FROM papers WHERE id = ?").get(id) as { ownerId: string; settingsJson: string } | undefined;
  if (existing && existing.ownerId !== ownerId) return Response.json({ error: "试卷不存在" }, { status: 404 });

  if (existing) {
    const settings = JSON.parse(existing.settingsJson) as { subject?: string; stage?: string };
    if (canonicalEducationSubject(settings.subject) !== scope.subject || settings.stage !== scope.stage) return Response.json({ error: "请切换到试卷所属学科和学段后保存" }, { status: 409 });
  }
  const selections = payload.settings?.partSelections;
  if (selections !== undefined) {
    if (!selections || typeof selections !== "object" || Array.isArray(selections)) {
      return Response.json({ error: "小问选择格式无效" }, { status: 400 });
    }
    const items = Object.entries(selections);
    if (items.some(([id, keys]) => !questionIds.includes(id) || !Array.isArray(keys) || keys.length > maxParts ||
      keys.some(key => typeof key !== "string") || keys.length !== new Set(keys).size)) {
      return Response.json({ error: "请检查小问编号和所属题目" }, { status: 400 });
    }
    const sources = await selectedQuestionSources(ownerId, Object.keys(selections));
    for (const [id, keys] of items) {
      const question = sources.get(id);
      const warning = question ? selectedParts(question, keys).warning : "原题不可用";
      if (warning) return Response.json({ error: "小问选择已失效，请重新核对或恢复整题。" + warning }, { status: 409 });
    }
  }
  const placeholders = questionIds.map(() => "?").join(",");
  const row = sqlite.prepare(
    `SELECT COUNT(*) AS count FROM questions q JOIN documents d ON d.id = q.document_id
      WHERE d.owner_id = ?${filter.sql} AND q.status = 'approved' AND q.id IN (${placeholders})`,
  ).get(ownerId, ...filter.params, ...questionIds) as { count: number };
  if (row.count !== questionIds.length) return Response.json({ error: "试卷中包含不属于当前学科、学段或未审核的题目" }, { status: 400 });

  const timestamp = now();
  sqliteTransaction((transaction) => {
    transaction.prepare(
      `INSERT INTO papers (id, owner_id, title, subtitle, settings_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, subtitle = excluded.subtitle,
         settings_json = excluded.settings_json, updated_at = excluded.updated_at`,
    ).run(id, ownerId, title, payload.subtitle ?? "", JSON.stringify({ ...payload.settings, ...scope }), timestamp, timestamp);
    transaction.prepare("DELETE FROM paper_items WHERE paper_id = ?").run(id);
    const insert = transaction.prepare("INSERT INTO paper_items (paper_id, question_id, position, score) VALUES (?, ?, ?, ?)");
    questionIds.forEach((questionId, position) => {
      const score = Math.max(0, Math.min(100, Math.round((Number(payload.scores?.[questionId]) || 0) * 2) / 2));
      insert.run(id, questionId, position, score);
    });
  });
  return Response.json({ id, saved: true, updatedAt: timestamp }, { status: existing ? 200 : 201 });
}
