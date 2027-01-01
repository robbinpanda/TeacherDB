import { isEvidenceTag } from "./question-parts";
import { getSqlite } from "../db";
import { readTeacherProfile } from "./teacher-profile";
import { ensureDatabase } from "../db/bootstrap";
import { canonicalEducationSubject, contextualPresetTags, educationSubjectVariants, isEducationStage, type EducationStage } from "./education-taxonomy";

export type TagCatalogEntry = { name: string; isPreset: boolean };

export async function getTagCatalog(ownerId: string, subject: string, stage: EducationStage): Promise<TagCatalogEntry[]> {
  await ensureDatabase();
  const sqlite = getSqlite();
  const canonical = canonicalEducationSubject(subject) ?? subject;
  const variants = educationSubjectVariants(canonical);
  const placeholders = variants.map(() => "?").join(",");
  const custom = sqlite.prepare(
    `SELECT DISTINCT name FROM tag_catalog WHERE owner_id = ? AND subject IN (${placeholders}) AND stage = ? ORDER BY name`,
  ).all(ownerId, ...variants, stage) as Array<{ name: string }>;
  const profile = readTeacherProfile(sqlite, ownerId, { subject: canonical, stage });
  const presets = canonicalEducationSubject(canonical) ? contextualPresetTags(canonical, stage, profile.region, profile.textbook) : [];
  return [
    ...presets.map((name) => ({ name, isPreset: true })),
    ...custom.filter((item) => !presets.includes(item.name) && !isEvidenceTag(item.name)).map((item) => ({ name: item.name, isPreset: false })),
  ];
}

export function validTagScope(stage: unknown): stage is EducationStage {
  return isEducationStage(stage);
}
