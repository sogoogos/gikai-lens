/**
 * 郵便番号 → 選挙区の照合（ブラウザ内で動く純粋関数）。
 * 対応表（PostalPayload）はビルド時に作り、全員に同じファイルを配る。入力値はどこにも送らない。
 */
import type { DistrictKind, PostalAmbiguity } from "@gikai-lens/schema";

export type PostalPayload = {
  v: 2;
  /** 出典の表示用（郵便番号データ、選挙区の割り当てに使った資料） */
  sources: { title: string; url: string; retrievedAt: string }[];
  districts: {
    name: string;
    kind: DistrictKind;
    chamber: string;
    url: string;
    /** members の添字 */
    members: number[];
  }[];
  members: { name: string; kana: string; faction: string; color: string; url: string }[];
  /**
   * [郵便番号, 市区町村（都道府県名つき）, 町域（空なら市区町村全体）, districts の添字, 候補が複数の理由]
   * 理由は候補が複数のときだけ付ける
   */
  areas: (
    | [string, string, string, number[]]
    | [string, string, string, number[], PostalAmbiguity[]]
  )[];
};

/** 候補が複数になる理由。multiple-towns は、1つの郵便番号の町域ごとに区が違う場合 */
export type AmbiguityReason = PostalAmbiguity | "multiple-towns";

/** 候補が複数になる理由の説明（画面に出す） */
export const AMBIGUITY_TEXT: Record<AmbiguityReason, string> = {
  "split-by-chome": "丁目・番地によって選挙区が分かれています。",
  "split-by-office": "市区町村の本庁・支所・出張所の管轄によって選挙区が分かれています。",
  "renamed-area":
    "区の再編などで区の名前が変わりましたが、選挙区は法律が改正されるまで元の区域のままです（公職選挙法第13条第3項）。今の区の名前からは判別できません。",
  "unnamed-town": "郵便番号データで町名が指定されていないため、町名で判別できません。",
  "unlisted-town": "法律での区域の書き方から、町名だけでは判別できません。",
  "bureau-unresolved": "振興局・支庁の管内のどこかを判別できません。",
  "multiple-towns": "この郵便番号は複数の町域を表していて、町域によって選挙区が違います。",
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
  /** 候補が複数の理由（ambiguous のときだけ） */
  reasons: AmbiguityReason[];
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
    const ofKind = (ids: number[]) => ids.filter((i) => payload.districts[i]?.kind === kind);
    const districts = ofKind([...all]).sort((a, b) => a - b);
    if (districts.length === 0) continue;
    const ambiguous = districts.length > 1;
    const reasons = new Set<AmbiguityReason>();
    if (ambiguous) {
      // 町域ごとに候補が複数ならその理由、町域ごとには1つでも町域によって違えば multiple-towns
      for (const r of rows) if (ofKind(r[3]).length > 1) for (const a of r[4] ?? []) reasons.add(a);
      if (rows.every((r) => ofKind(r[3]).length < districts.length)) reasons.add("multiple-towns");
    }
    groups.push({ kind, label, districts, ambiguous, reasons: [...reasons] });
  }
  return { status: "found", postal, places, groups };
}

export function formatPostal(postal: string): string {
  return `${postal.slice(0, 3)}-${postal.slice(3)}`;
}
