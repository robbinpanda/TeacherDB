import { canonicalEducationSubject } from "../../../../../lib/education-taxonomy";
import { documentStageSql, documentSubjectSql } from "../../../../../lib/education-scope";
import { sqliteTransaction } from "../../../../../db";
import { ensureDatabase } from "../../../../../db/bootstrap";
import { deleteDocumentFile } from "../../../../../lib/file-storage";
import { now, requestOwner } from "../../../../../lib/server";
import { getDocumentIntegrity, integrityError } from "../../../../../lib/document-integrity";
import { readJsonPayload } from "../../../../../lib/request-payload";
import { deleteDocuments, DocumentBulkActionError, type BulkDeleteMode } from "../../../../../lib/document-bulk-actions";
import { canTransitionDocument, documentStatuses } from "../../../../../lib/document-state";


export async function PATCH(request: Request, context: { params: Promise<{ documentId: string }> }) {
  await ensureDatabase();
  const { documentId } = await context.params;
  const ownerId = requestOwner(request);
  const parsed = await readJsonPayload<{
    name?: string;
    browserPageCount?: number;
    paperFolderId?: string | null;
    status?: string;
    subject?: string;
    grade?: string;
    year?: number | null;
    examType?: string | null;
    region?: string | null;
    textbook?: string | null;
    school?: string | null;
    error?: string | null;
  }>(request);
  if (!parsed.ok) return parsed.response;
  const payload = parsed.value;
  // Reposting the original after PDF.js loads could recreate a deleted document.
  if (payload.browserPageCount !== undefined) {
    const count = payload.browserPageCount;
    if (Object.keys(payload).length !== 1 || !Number.isInteger(count) || count < 1 || count > 250) {
      return Response.json({ error: "PDF 页数应为 1 到 250 页。" }, { status: 400 });
    }
    return sqliteTransaction(db => {
      const row = db.prepare(`SELECT status, page_count AS pageCount FROM documents
        WHERE id=? AND owner_id=? AND original_key IS NOT NULL AND mime_type='application/pdf' AND source_removed_at IS NULL`)
        .get(documentId, ownerId) as { status: string; pageCount: number } | undefined;
      if (!row) return Response.json({ error: "原卷已删除或不存在，已停止分页。" }, { status: 404 });
      if (row.pageCount && row.pageCount !== count) return Response.json({ error: "原卷页数不一致，请核对文件。" }, { status: 409 });
      const busy = db.prepare(`SELECT 1 FROM document_jobs WHERE document_id=? AND status IN ('queued','processing','retry_wait','paused')
        UNION ALL SELECT 1 FROM document_preparations WHERE document_id=? AND status IN ('queued','processing','retry_wait')`).get(documentId, documentId);
      const stored = db.prepare("SELECT page_number FROM pages WHERE document_id=?").pluck().all(documentId);
      if (busy || row.status === "complete" || (row.status === "reviewing" && stored.length === count)) {
        return Response.json({ skip: true });
      }
      db.prepare("UPDATE documents SET page_count=?, status='extracting', error=NULL, updated_at=? WHERE id=? AND owner_id=?")
        .run(count, now(), documentId, ownerId);
      return Response.json({ stored });
    });
  }
  if ((payload.name !== undefined && (typeof payload.name !== "string" || !payload.name.trim() || payload.name.length > 180))
    || (payload.paperFolderId !== undefined && payload.paperFolderId !== null && typeof payload.paperFolderId !== "string")) {
    return Response.json({ error: "试卷名称或文件夹无效" }, { status: 400 });
  }
  const textFields = [payload.subject, payload.grade, payload.examType, payload.region, payload.textbook, payload.school, payload.error];
  if ((payload.status !== undefined && typeof payload.status !== "string")
    || textFields.some((value) => value !== undefined && value !== null && typeof value !== "string")
    || (payload.year !== undefined && payload.year !== null
      && (!Number.isInteger(payload.year) || payload.year < 1900 || payload.year > 2200))) {
    return Response.json({ error: "文档信息格式无效" }, { status: 400 });
  }
  if ((payload.subject?.length ?? 0) > 60 || (payload.grade?.length ?? 0) > 60
    || (payload.examType?.length ?? 0) > 120 || (payload.region?.length ?? 0) > 200
    || (payload.textbook?.length ?? 0) > 200 || (payload.school?.length ?? 0) > 200
    || (payload.error?.length ?? 0) > 4_000) {
    return Response.json({ error: "文档信息字段过长" }, { status: 400 });
  }
  const normalizedSubject = canonicalEducationSubject(payload.subject);
  const allowedStatuses = new Set<string>(documentStatuses);
  if (payload.status && !allowedStatuses.has(payload.status)) {
    return Response.json({ error: "非法文档状态" }, { status: 400 });
  }
  const outcome = sqliteTransaction((transaction) => {
    const document = transaction.prepare(
      "SELECT status, subject, grade FROM documents WHERE id = ? AND owner_id = ?",
    ).get(documentId, ownerId) as { status: string; subject: string | null; grade: string | null } | undefined;
    if (!document) return { error: "文档不存在", statusCode: 404 } as const;
    const existing = document.subject?.trim() ?? "";
    const submitted = payload.subject?.trim() ?? "";
    if (payload.subject !== undefined && !normalizedSubject && submitted !== existing && (existing || submitted !== "未设置学科")) {
      return { error: "请选择已有学科，例如“专业实务”或“综合实践”，并使用自定义标签标明具体方向。", statusCode: 400 } as const;
    }
    const subjectChanged = normalizedSubject && normalizedSubject !== canonicalEducationSubject(existing);
    const gradeChanged = payload.grade !== undefined && payload.grade !== document.grade &&
      !(document.grade === null && payload.grade === "未设置年级");
    if (payload.status === "failed" && ["reviewing", "complete"].includes(document.status)
      && getDocumentIntegrity(transaction, documentId)?.reviewReady) {
      return { error: "原卷已有完整识别结果，重复上传失败不会覆盖现有状态", statusCode: 409 } as const;
    }
    if (payload.paperFolderId && !transaction.prepare(`SELECT 1 FROM paper_folders f JOIN documents d ON d.owner_id = f.owner_id
      WHERE f.id = ? AND f.owner_id = ? AND d.id = ? AND (${documentSubjectSql("f")}) = (${documentSubjectSql()}) AND f.stage = (${documentStageSql()})`).get(payload.paperFolderId, ownerId, documentId)) {
      return { error: "目标文件夹不存在", statusCode: 400 } as const;
    }
    if (payload.status && !canTransitionDocument(document.status, payload.status)) {
      return { error: `不能从 ${document.status} 直接转换为 ${payload.status}`, statusCode: 409 } as const;
    }
    if (payload.status === "awaiting_model" || payload.status === "failed") {
      const job = transaction.prepare("SELECT 1 FROM document_jobs WHERE document_id = ? AND status IN ('queued','processing','retry_wait','paused')").get(documentId);
      const preparation = transaction.prepare("SELECT 1 FROM document_preparations WHERE document_id = ? AND status IN ('queued','processing','retry_wait')").get(documentId);
      if (job || preparation) return { error: "试卷已有处理任务，不能覆盖任务状态", statusCode: 409 } as const;
    }
    if (payload.status === "complete") {
      const counts = transaction.prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0) AS approved
           FROM questions WHERE document_id = ?`,
      ).get(documentId) as { total: number; approved: number };
      if (!counts.total) return { error: "还没有可入库的题目", statusCode: 409 } as const;
      if (counts.approved !== counts.total) {
        return { error: `还有 ${counts.total - counts.approved} 道题未审核，不能完成入库`, statusCode: 409 } as const;
      }
      const integrity = getDocumentIntegrity(transaction, documentId)!;
      if (!integrity.reviewReady) return { error: integrityError(integrity), statusCode: 409 } as const;
    }

    const assignments = ["updated_at = ?"];
    const values: unknown[] = [now()];
    const add = (column: string, value: unknown) => { assignments.push(`${column} = ?`); values.push(value); };
    if (payload.name !== undefined) add("name", payload.name.trim());
    if (payload.paperFolderId !== undefined) add("paper_folder_id", payload.paperFolderId || null);
    if (payload.status) add("status", payload.status);
    if (subjectChanged) add("subject", normalizedSubject);
    if (gradeChanged) add("grade", payload.grade || null);
    if (payload.year !== undefined) add("source_year", payload.year);
    if (payload.examType !== undefined) add("source_exam_type", payload.examType || null);
    if (payload.region !== undefined) add("source_region", payload.region || null);
    if (payload.textbook !== undefined) add("source_textbook", payload.textbook || null);
    if (payload.school !== undefined) add("source_school", payload.school || null);
    if (payload.error !== undefined) add("error", payload.error?.slice(0, 4000) || null);
    transaction.prepare(
      `UPDATE documents SET ${assignments.join(", ")} WHERE id = ? AND owner_id = ?`,
    ).run(...values, documentId, ownerId);
    if (subjectChanged || gradeChanged) {
      // Metadata corrections move the source and its questions into the new scope.
      // Existing folders belong to a single scope, so incompatible links become unfiled.
      transaction.prepare(`UPDATE documents AS d SET paper_folder_id = NULL WHERE d.id = ? AND d.owner_id = ?
        AND paper_folder_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM paper_folders f
          WHERE f.id = d.paper_folder_id AND f.owner_id = d.owner_id
            AND (${documentSubjectSql("f")}) = (${documentSubjectSql()}) AND f.stage = (${documentStageSql()}))`).run(documentId, ownerId);
      transaction.prepare(`UPDATE questions SET folder_id = NULL WHERE document_id = ? AND folder_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM question_folders f JOIN documents d ON d.id = questions.document_id
          WHERE f.id = questions.folder_id AND f.owner_id = d.owner_id
            AND (${documentSubjectSql("f")}) = (${documentSubjectSql()}) AND f.stage = (${documentStageSql()}))`).run(documentId);
    }
    return { saved: true, status: payload.status ?? document.status, ...(normalizedSubject !== undefined ? { subject: normalizedSubject } : {}) } as const;
  });
  if ("error" in outcome) return Response.json({ error: outcome.error }, { status: outcome.statusCode });
  return Response.json(outcome);
}

export async function DELETE(request: Request, context: { params: Promise<{ documentId: string }> }) {
  await ensureDatabase();
  const { documentId } = await context.params;
  const ownerId = requestOwner(request);
  const payload = await request.json().catch(() => ({})) as { mode?: BulkDeleteMode };
  if (!new Set<BulkDeleteMode>(["with_questions", "source_only"]).has(payload.mode as BulkDeleteMode)) {
    return Response.json({ error: "请选择删除方式" }, { status: 400 });
  }
  try {
    const outcome = sqliteTransaction((transaction) => deleteDocuments(transaction, {
      ownerId,
      documentIds: [documentId],
      mode: payload.mode as BulkDeleteMode,
      timestamp: now(),
    }));
    const removedFiles = await Promise.allSettled(outcome.fileKeys.map((key) => deleteDocumentFile(key)));
    return Response.json({
      deleted: true,
      mode: payload.mode,
      questionsRetained: payload.mode === "source_only",
      fileDeleteFailures: removedFiles.filter((result) => result.status === "rejected").length,
    });
  } catch (error) {
    if (error instanceof DocumentBulkActionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
