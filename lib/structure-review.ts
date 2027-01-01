import type { ExtractionIssue } from "./types";

// Independent AI review can be disabled. Unresolved source identities still need
// a teacher to check them before a bulk action promotes the affected questions.
const fields = ["parts", "sharedMaterial", "sequence", "context"];
export function needsStructureReview(issues?: ExtractionIssue[]) {
  return issues?.some(issue => fields.some(field => issue.field === field || issue.field?.startsWith(field + "."))) ?? false;
}

export const noStructureIssuesSql = "NOT EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(extraction_issues_json) THEN extraction_issues_json ELSE '[]' END) issue WHERE issue.type='object' AND (" +
  fields.map(field => "(issue.value->>'field') = '" + field + "' OR (issue.value->>'field') GLOB '" + field + ".*'").join(" OR ") + "))";
