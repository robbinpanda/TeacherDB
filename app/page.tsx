import { headers } from "next/headers";
import { Workbench } from "../components/Workbench";
import { getDocumentPage } from "../lib/backend-data";
import { documentGroups } from "../lib/workbench-documents";

export const metadata = { title: "工作台 · 拣题" };

export default async function Home({ searchParams }: { searchParams: Promise<{ import?: string; group?: string }> }) {
  const query = await searchParams;
  const requestHeaders = await headers();
  const ownerId = requestHeaders.get("oai-authenticated-user-id") ?? "local-demo";
  const group = documentGroups.find(item => item.id === query.group)?.id ?? "all";
  const page = await getDocumentPage(ownerId, group);
  return <Workbench importOpen={query.import === "1"} initialPage={page} initialGroup={group} />;
}
