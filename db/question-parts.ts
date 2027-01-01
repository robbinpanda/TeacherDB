import type Database from "better-sqlite3";
import type { QuestionPart } from "../lib/types";
import { partSpans, validParts } from "../lib/question-parts.ts";

// A part has a stable source-local path, never a top-level number or a variation ID.
// The exact excerpt is rebuildable. Do not duplicate the answer, solution or assets.
export const partSchema = `
  CREATE TABLE question_parts (
    question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    part_key TEXT NOT NULL,
    position INTEGER NOT NULL,
    stem TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('single','multiple','fill','answer')),
    tags_json TEXT NOT NULL CHECK(json_valid(tags_json)),
    PRIMARY KEY (question_id, part_key),
    UNIQUE (question_id, position)
  );
`;

export function replaceParts(db: Database.Database, id: string, stem: string, parts: QuestionPart[] = []) {
  if (!validParts(stem, parts)) throw new Error("小问编号或顺序与题干不一致，请重新核对");
  db.prepare("DELETE FROM question_parts WHERE question_id = ?").run(id);
  if (!parts.length) return;
  const spans = partSpans(stem);
  const insert = db.prepare("INSERT INTO question_parts (question_id,part_key,position,stem,type,tags_json) VALUES (?,?,?,?,?,?)");
  parts.forEach((part, i) => insert.run(id, part.key, i, spans[i].text, part.type, JSON.stringify(part.tags)));
}

export function readParts(db: Database.Database, ids: string[]) {
  const byId = new Map<string, QuestionPart[]>();
  if (!ids.length) return byId;
  const rows = db.prepare(`SELECT question_id AS id, part_key AS key, type, tags_json AS tags
    FROM question_parts WHERE question_id IN (${ids.map(() => "?").join(",")}) ORDER BY question_id,position`)
    .all(...ids) as { id: string; key: string; type: QuestionPart["type"]; tags: string }[];
  for (const row of rows) {
    const group = byId.get(row.id) ?? [];
    group.push({ key: row.key, type: row.type, tags: JSON.parse(row.tags) });
    byId.set(row.id, group);
  }
  return byId;
}
