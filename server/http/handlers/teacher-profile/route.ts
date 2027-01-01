import { getSqlite } from "../../../../db";
import { ensureDatabase } from "../../../../db/bootstrap";
import { canonicalEducationGrade, chinaRegions, isChinaRegion } from "../../../../lib/education-taxonomy";
import { requestEducationScope } from "../../../../lib/education-scope";
import { readTeacherProfile, textbookPreferenceKey } from "../../../../lib/teacher-profile";
import { now, requestOwner } from "../../../../lib/server";


export async function GET(request: Request) {
  await ensureDatabase();
  return Response.json({ profile: readTeacherProfile(getSqlite(), requestOwner(request), requestEducationScope(request)), regions: chinaRegions });
}

export async function PATCH(request: Request) {
  await ensureDatabase();
  try {
    const payload = await request.json().catch(() => ({})) as { region?: unknown; textbook?: unknown; grades?: unknown };
    const region = payload.region ?? "全国";
    if (!isChinaRegion(region)) throw new Error("地区选项无效");
    const textbook = typeof payload.textbook === "string" ? payload.textbook.trim() : "";
    if (typeof payload.textbook !== "string" || textbook.length > 32 || /[\u0000-\u001f]/.test(textbook)) throw new Error("教材版本无效");
    if (!Array.isArray(payload.grades)) throw new Error("任教年级格式无效");
    const grades = Array.from(new Set(payload.grades.map(canonicalEducationGrade)));
    if (grades.includes(undefined)) throw new Error("任教年级包含无效选项");
    const ownerId = requestOwner(request);
    const key = textbookPreferenceKey(requestEducationScope(request));
    const timestamp = now();
    getSqlite().prepare(
      `INSERT INTO app_settings (owner_id, preferred_region, preferred_textbooks_json, preferred_grades_json, updated_at)
       VALUES (?, ?, json_object(?, ?), ?, ?)
       ON CONFLICT(owner_id) DO UPDATE SET preferred_region = excluded.preferred_region,
         preferred_textbooks_json = json_set(app_settings.preferred_textbooks_json, ?, ?),
         preferred_grades_json = excluded.preferred_grades_json,
         updated_at = excluded.updated_at`,
    ).run(ownerId, region, key, textbook, JSON.stringify(grades), timestamp, '$."' + key + '"', textbook);
    return Response.json({ profile: { region, textbook, grades } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "保存教学画像失败" }, { status: 400 });
  }
}
