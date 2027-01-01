import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PaperBuilder } from "../../../../components/PaperBuilder";
import { remediationSelections } from "../../../../lib/assignment-papers";
import { getApprovedQuestions, getAssignmentDetail, getPaperTemplates, getTeacherMode } from "../../../../lib/backend-data";
import { scopeFromCookieHeader } from "../../../../lib/education-scope";

export const metadata = { title: "生成补练卷 · 拣题" };

export default async function RemediationPage({ params }: { params: Promise<{ assignmentId: string }> }) {
  const { assignmentId } = await params;
  const requestHeaders = await headers();
  const ownerId = requestHeaders.get("oai-authenticated-user-id") ?? "local-demo";
  if (await getTeacherMode(ownerId) !== "school") redirect("/");
  const detail = await getAssignmentDetail(ownerId, assignmentId).catch(() => null);
  if (!detail) notFound();
  const scope = scopeFromCookieHeader(requestHeaders.get("cookie"));
  const ids = detail.analytics.weakQuestionIds;
  const sources = ids.length ? await getApprovedQuestions(ownerId, ids) : [];
  const draft = remediationSelections(detail, sources, scope);
  if (draft.error) return <div className="school-empty">
    <h2>暂时无法生成补练卷</h2><p>{draft.error}</p>
    <Link className="btn" href={`/assignments/${encodeURIComponent(assignmentId)}`}>返回作业</Link>
  </div>;
  const [recent, templates] = await Promise.all([getApprovedQuestions(ownerId), getPaperTemplates(ownerId)]);
  const questions = [...new Map([...recent, ...sources].map(q => [q.id, q])).values()];
  return <PaperBuilder key={assignmentId} questions={questions} initialIds={ids} templates={templates}
    initialPartSelections={draft.partSelections} />;
}
