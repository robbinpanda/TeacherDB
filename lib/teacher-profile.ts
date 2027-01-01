import type Database from "better-sqlite3";
import { canonicalEducationGrade, canonicalEducationSubject, textbookEditions } from "./education-taxonomy";
import { defaultEducationScope, type EducationScope } from "./education-scope";
import type { TeacherProfile } from "./types";

export function textbookPreferenceKey(scope: EducationScope) {
  return scope.stage + "/" + (canonicalEducationSubject(scope.subject) ?? scope.subject);
}

function parse(value?: string): unknown {
  try { return value ? JSON.parse(value) : undefined; } catch { return undefined; }
}

export function readTeacherProfile(db: Database.Database, ownerId: string, scope = defaultEducationScope): TeacherProfile {
  const row = db.prepare(
    `SELECT preferred_region AS region, preferred_textbook AS legacy, preferred_textbooks_json AS textbooks,
      preferred_grades_json AS grades FROM app_settings WHERE owner_id = ?`,
  ).get(ownerId) as { region: string | null; legacy: string | null; textbooks: string; grades: string } | undefined;
  const grades = parse(row?.grades);
  const textbooks = parse(row?.textbooks);
  const key = textbookPreferenceKey(scope);
  const selected = textbooks && typeof textbooks === "object" ? (textbooks as Record<string, unknown>)[key] : undefined;
  // Preserve the old shared preference in storage. Only reuse it where that
  // edition applies, and respect an explicit empty selection for this scope.
  const legacy = row?.legacy?.trim() ?? "";
  const textbook = typeof selected === "string" ? selected :
    textbookEditions(scope.subject, scope.stage).includes(legacy) ? legacy : "";
  return {
    region: row?.region ?? "全国",
    textbook,
    grades: Array.isArray(grades) ? [...new Set(grades.map(canonicalEducationGrade).filter((g): g is string => !!g))] : [],
  };
}
