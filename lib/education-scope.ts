import { isEducationStage, canonicalEducationSubject, gradeStageRules, type EducationStage } from "./education-taxonomy.ts";

export type EducationScope = { subject: string; stage: EducationStage };
export const defaultEducationScope: EducationScope = { subject: "数学", stage: "middle" };
export const educationScopeCookie = "teacher-db-scope";

export function normalizeEducationScope(value: { subject?: unknown; stage?: unknown }): EducationScope {
  return {
    subject: canonicalEducationSubject(value.subject) ?? defaultEducationScope.subject,
    stage: isEducationStage(value.stage) ? value.stage : defaultEducationScope.stage,
  };
}

export function scopeFromCookieHeader(cookie: string | null): EducationScope {
  const value = cookie?.split(";").map(item => item.trim()).find(item => item.startsWith(`${educationScopeCookie}=`));
  try { return normalizeEducationScope(JSON.parse(decodeURIComponent(value?.slice(educationScopeCookie.length + 1) ?? "{}"))); }
  catch { return { ...defaultEducationScope }; }
}

export function requestEducationScope(request: Request): EducationScope {
  const fallback = scopeFromCookieHeader(request.headers.get("cookie"));
  const params = new URL(request.url).searchParams;
  return normalizeEducationScope({ subject: params.get("subject") ?? fallback.subject, stage: params.get("stage") ?? fallback.stage });
}

/** Same classification as stageFromGrade, including legacy records without a grade. */
export function documentStageSql(alias = "d") {
  const rules = gradeStageRules.map(({ stage, contains, prefixes = [] }) => {
    const conditions = [
      ...contains.map(term => `${alias}.grade LIKE '%${term}%'`),
      ...prefixes.map(prefix => `TRIM(${alias}.grade) GLOB '${prefix}*'`),
    ];
    return `WHEN ${conditions.join(" OR ")} THEN '${stage}'`;
  });
  return `CASE ${rules.join(" ")} ELSE 'middle' END`;
}

function subjectSql(expression: string) {
  return `CASE TRIM(COALESCE(NULLIF(${expression}, ''), '数学'))
    WHEN '计算机' THEN '信息技术' WHEN '信息科技' THEN '信息技术' WHEN '政治' THEN '思想政治'
    WHEN '体育' THEN '体育与健康' WHEN '生物学' THEN '生物' ELSE TRIM(COALESCE(NULLIF(${expression}, ''), '数学')) END`;
}

export function documentSubjectSql(alias = "d") { return subjectSql(alias + ".subject"); }
export function paperSubjectSql(alias = "p") { return subjectSql(`json_extract(${alias}.settings_json, '$.subject')`); }

export function documentScopeSql(scope?: EducationScope, alias = "d") {
  return scope ? { sql: ` AND (${documentSubjectSql(alias)}) = ? AND (${documentStageSql(alias)}) = ?`, params: [canonicalEducationSubject(scope.subject) ?? scope.subject, scope.stage] } : { sql: "", params: [] as string[] };
}
