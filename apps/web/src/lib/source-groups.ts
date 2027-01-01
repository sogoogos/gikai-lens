import type { Source } from "@gikai-lens/schema";

/** 支所の受け持ちを定めた条例の出典の ID のはじめ（うしろに市区町村コード。決定事項86） */
export const OFFICE_SOURCE_PREFIX = "src-office-areas-";

/** 「データの出典」の一覧を畳む区分（この順に出す）。どれにも当たらない出典は「そのほか」 */
const GROUPS: [string, (s: Source) => boolean][] = [
  ["衆議院", (s) => s.licenseId === "shugiin"],
  ["参議院ホームページ", (s) => s.licenseId === "sangiin"],
  ["国会会議録（国立国会図書館）", (s) => s.publisher === "国立国会図書館"],
  ["総務省", (s) => s.publisher === "総務省"],
  ["都道府県の選挙管理委員会", (s) => s.publisher.endsWith("選挙管理委員会")],
  ["首相官邸", (s) => s.publisher === "首相官邸"],
  ["市区町村の条例（支所の受け持ち）", (s) => s.id.startsWith(OFFICE_SOURCE_PREFIX)],
  ["政党の公式サイト", (s) => s.licenseId === "party-site"],
  [
    "議員の公式サイト・取材記事など",
    (s) => s.licenseId === "member-site" || s.licenseId === "interview",
  ],
];

/** 出典を区分に分ける。どの出典も、ちょうど1つの区分に入る（中の順は、もとのまま） */
export function groupSources(sources: Source[]): { name: string; sources: Source[] }[] {
  const rows = [...GROUPS.map(([name]) => name), "そのほか"].map((name) => ({
    name,
    sources: [] as Source[],
  }));
  for (const s of sources) {
    const i = GROUPS.findIndex(([, match]) => match(s));
    rows[i === -1 ? GROUPS.length : i]?.sources.push(s);
  }
  return rows.filter((r) => r.sources.length > 0);
}
