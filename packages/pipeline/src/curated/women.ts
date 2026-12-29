/**
 * 性別（docs/plan.md の決定事項60）：運営者が、本人・所属政党・院の公表で「女性」と確かめて登録したデータ
 * （data/curated/women/*.json。出典1つにつき1ファイル）を読み、人（Person）の gender に反映する。
 *
 * - 登録するのは「女性」だけ。登録のない議員は「データなし」のまま（「男性」とは載せない）
 * - 人の ID と氏名が合わない、同じ人が2つのファイルにある、出典の区分が根拠と合わない、などは止める
 */
import { createHash } from "node:crypto";
import { chamberMembers, checkWomen, currentFactions } from "@gikai-lens/core";
import {
  type CuratedSource,
  CuratedWomen,
  type Dataset,
  type Person,
  type Source,
  type WomenBasis,
} from "@gikai-lens/schema";
import { type CuratedFile, readCuratedHereditary } from "./hereditary.ts";

/** ディレクトリの JSON を名前の順に読む（なければ空） */
export const readCuratedWomen: (dir: string) => Promise<CuratedFile[]> = readCuratedHereditary;

/** 根拠の種類ごとの、画面に出す注記と、使える出典の区分 */
export const WOMEN_BASES: Record<
  WomenBasis,
  { note: string; licenses: readonly CuratedSource["licenseId"][] }
> = {
  "party-list": { note: "所属政党の女性議員の一覧で確認", licenses: ["party-site"] },
  "party-page": { note: "所属政党の公表で確認", licenses: ["party-site"] },
  self: { note: "本人の公表で確認", licenses: ["member-site"] },
  speech: { note: "国会での本人の発言で確認", licenses: ["pdl-1.0"] },
  house: { note: "院の公表で確認", licenses: ["shugiin", "sangiin"] },
};

const jaDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${y}年${m}月${d}日`;
};
const noSpace = (s: string) => s.replace(/[\s　]/g, "");

export function applyCuratedWomen(
  people: Person[],
  files: CuratedFile[],
): { people: Person[]; sources: Source[]; problems: string[]; applied: number } {
  const problems: string[] = [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const sources = new Map<string, Source>();
  const updated = new Map<string, Person>();
  const fileOf = new Map<string, string>();

  for (const { file, json } of files) {
    const parsed = CuratedWomen.safeParse(json);
    if (!parsed.success) {
      problems.push(
        `${file}：形式が合わない（${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("、")}）`,
      );
      continue;
    }
    const r = parsed.data;
    const basis = WOMEN_BASES[r.basis];
    if (!basis.licenses.includes(r.source.licenseId))
      problems.push(
        `${file}：根拠「${r.basis}」の出典の区分は ${basis.licenses.join("・")} だが、${r.source.licenseId} と書かれている`,
      );
    // 世襲の登録（src-curated-…）と同じ URL を使うことがあるので、ID を分ける（分けないと、出典の ID が重なって止まる）
    const id = `src-curated-women-${createHash("sha256").update(r.source.url).digest("hex").slice(0, 12)}`;
    if (sources.has(id)) problems.push(`${file}：同じ URL の登録が、ほかのファイルにもある`);
    sources.set(id, { id, ...r.source });
    for (const m of r.members) {
      const person = byId.get(m.personId);
      if (!person) {
        problems.push(`${file}：人 ${m.personId} がデータにいない`);
        continue;
      }
      if (noSpace(person.name.value ?? "") !== noSpace(m.name))
        problems.push(
          `${file}：${m.personId} の氏名「${m.name}」がデータの「${person.name.value}」と違う（取り違えのおそれ）`,
        );
      const before = fileOf.get(m.personId);
      if (before) problems.push(`${file}：${m.personId} は ${before} にも登録されている`);
      fileOf.set(m.personId, file);
      updated.set(m.personId, {
        ...person,
        gender: { value: "female", sourceId: id, note: `${jaDate(r.checkedAt)}に${basis.note}` },
      });
    }
  }
  return {
    people: people.map((p) => updated.get(p.id) ?? p),
    sources: [...sources.values()],
    problems,
    applied: updated.size,
  };
}

/** 照らし合わせに使うデータと、その基準日 */
export interface WomenSnapshot {
  ds: Pick<Dataset, "chambers" | "factions" | "memberships" | "people">;
  refDate: string;
}

const checksOf = ({ ds, refDate }: WomenSnapshot) =>
  ds.chambers.flatMap((chamber) =>
    checkWomen(currentFactions(ds, chamber.id), chamberMembers(ds, chamber, refDate)).map((c) => ({
      chamber,
      ...c,
    })),
  );

/**
 * 夜間の Pull Request で知らせること：登録した人数が、院の公表する人数より多い会派（登録の誤りか、時点のずれ）と、
 * 前回はそろっていたのに、そろわなくなった会派（席の強調が消える）
 */
export function womenNotes(now: WomenSnapshot, prev: WomenSnapshot | null): string[] {
  const nameOf = new Map(now.ds.factions.map((f) => [f.id, f.shortName]));
  const wasComplete = new Set(
    (prev ? checksOf(prev) : []).filter((c) => c.complete).map((c) => c.factionId),
  );
  return checksOf(now).flatMap((c) => {
    // 0人どうしの会派は、もともと強調する席がないので知らせない
    if (c.confirmed === 0 && (c.official === 0 || !wasComplete.has(c.factionId))) return [];
    const head = `女性のレンズ：${c.chamber.name}の「${nameOf.get(c.factionId)}」は、確かめて登録した人数（${c.confirmed}人）`;
    const official = c.official === null ? "なし" : `${c.official}人`;
    if (c.official !== null && c.confirmed > c.official)
      return [
        `${head}が、院の公表する人数（${official}）より多い。登録の誤りか、時点のずれかを確かめる`,
      ];
    if (!c.complete && wasComplete.has(c.factionId))
      return [
        `${head}が、院の公表する人数（${official}）とそろわなくなり、席の強調が消える。新しく入った議員などを確かめて登録する`,
      ];
    return [];
  });
}
