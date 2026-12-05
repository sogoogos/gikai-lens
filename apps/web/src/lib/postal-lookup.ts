/**
 * 郵便番号 → 選挙区の照合（ブラウザ内で動く純粋関数）。
 * 対応表（PostalPayload）はビルド時に作り、全員に同じファイルを配る。入力値はどこにも送らない。
 */
import type { DistrictKind } from "@gikai-lens/schema";

export type PostalPayload = {
  v: 1;
  /** 出典の表示用 */
  source: { title: string; url: string; retrievedAt: string };
  districts: {
    name: string;
    kind: DistrictKind;
    chamber: string;
    url: string;
    /** members の添字 */
    members: number[];
  }[];
  members: { name: string; kana: string; faction: string; color: string; url: string }[];
  /** [郵便番号, 市区町村（都道府県名つき）, 町域（空なら市区町村全体）, districts の添字] */
  areas: [string, string, string, number[]][];
};

/** 表示する選挙区の種類と順番 */
export const LOOKUP_KINDS: { kind: DistrictKind; label: string }[] = [
  { kind: "single-member", label: "衆議院 小選挙区" },
  { kind: "pr-block", label: "衆議院 比例代表ブロック" },
  { kind: "councillor-prefectural", label: "参議院 選挙区" },
];

export type LookupGroup = {
  kind: DistrictKind;
  label: string;
  /** districts の添字 */
  districts: number[];
  /** 住所だけでは1つに決まらない（候補が複数） */
  ambiguous: boolean;
};

export type LookupResult =
  | { status: "invalid" }
  | { status: "not-found"; postal: string }
  | { status: "found"; postal: string; places: string[]; groups: LookupGroup[] };

/** 全角数字・ハイフン・〒・空白を許して7桁に正規化する */
export function normalizePostal(input: string): string | null {
  const digits = input
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[-－ー‐―\s〒]/g, "");
  return /^\d{7}$/.test(digits) ? digits : null;
}

export function lookupPostal(payload: PostalPayload, input: string): LookupResult {
  const postal = normalizePostal(input);
  if (!postal) return { status: "invalid" };
  const rows = payload.areas.filter((a) => a[0] === postal);
  if (rows.length === 0) return { status: "not-found", postal };

  const places = [...new Set(rows.map(([, muni, town]) => (town ? `${muni} ${town}` : muni)))];
  const all = new Set(rows.flatMap((r) => r[3]));
  const groups: LookupGroup[] = [];
  for (const { kind, label } of LOOKUP_KINDS) {
    const districts = [...all]
      .filter((i) => payload.districts[i]?.kind === kind)
      .sort((a, b) => a - b);
    if (districts.length > 0)
      groups.push({ kind, label, districts, ambiguous: districts.length > 1 });
  }
  return { status: "found", postal, places, groups };
}

export function formatPostal(postal: string): string {
  return `${postal.slice(0, 3)}-${postal.slice(3)}`;
}
