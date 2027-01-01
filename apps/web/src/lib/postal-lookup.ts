/**
 * 郵便番号 → 選挙区の照合（ブラウザ内で動く純粋関数）。
 * 対応表（PostalPayload）はビルド時に作り、全員に同じファイルを配る。入力値はどこにも送らない
 * （番号の一部でファイルを分けると、その一部が伝わるので分けない）。
 *
 * 全国で約12万行あるので、行は短い文字列に詰める：
 *   市区町村名と「選挙区の組」は表にして添字で指し、郵便番号は前の行との差を書く。
 *   町域名は、1つの郵便番号に町域が複数あるとき、候補が複数のとき、決め方を断るときだけ書く（それ以外は市区町村名だけ表示）。
 */
import type { DistrictKind, PostalAmbiguity, PostalBasis } from "@gikai-lens/schema";

export type PostalPayload = {
  v: 5;
  /**
   * 出典の表示用（郵便番号データ、選挙区の割り当てに使った資料）。
   * place は、その市区町村の区を決めるのにだけ使った資料（条例）の市区町村名（places と同じ書き方）
   */
  sources: { title: string; url: string; retrievedAt: string; place?: string }[];
  districts: {
    name: string;
    kind: DistrictKind;
    chamber: string;
    url: string;
    /** members の添字 */
    members: number[];
    /** 議員のデータがない院の区（参議院。#20）。現職の議員を「欠員」とせず「準備中」と書く */
    pending?: true;
  }[];
  members: {
    name: string;
    kana: string;
    /** 会派の略称 */
    faction: string;
    /** 会派の名前 */
    factionName: string;
    color: string;
    /** 政党（確かめた一覧に載っている党。載っていなければ、そのことを書いた文） */
    party: string;
    /** どの政党の一覧にも載っていない（partyCheck の説明が要る） */
    unlisted?: true;
    /** 当選回数（「3回」、もう一方の院の回数などの注記つき） */
    times: string;
    url: string;
    /** 上の値の出典（memberSources の添字） */
    src: number[];
  }[];
  /** 議員の値の出典。発行者と取得日だけ（party は政党の所属国会議員の一覧） */
  memberSources: { publisher: string; retrievedAt: string; party?: true }[];
  /** 参議院の比例代表（全国で1つの区域）の現職の人数。議員のデータがなければ出さない */
  nationalPr?: { chamber: string; members: number; src: number[] };
  /** どの政党の一覧にも載っていない議員に添える、確かめた日と党の数 */
  partyCheck?: string;
  /**
   * 解散中の院（決定事項47②③）。その院の区の議員は解散したときの議員なので、断り書きを出し、わたしの代表カードには入れない。
   * notice は画面の断り書き、card はカードに入れないことの説明
   */
  dissolved?: {
    chamber: string;
    notice: string;
    card: string;
    source: { title: string; publisher: string; url: string; retrievedAt: string };
  }[];
  /** 市区町村（都道府県名つき） */
  places: string[];
  /**
   * 選挙区の組：[districts の添字, 候補が複数の理由（候補が複数のときだけ）, 決め方（画面で断るものがあるときだけ）]。
   * 決め方があって理由がないときは、理由を空の配列にする
   */
  sets: (
    | [number[]]
    | [number[], PostalAmbiguity[]]
    | [number[], PostalAmbiguity[], PostalBasis[]]
  )[];
  /**
   * 1行1区域を改行でつないだもの。郵便番号の順。各行は
   * 「前の行との郵便番号の差,places の添字,sets の添字[,町域名]」（数は36進）
   */
  rows: string;
};

/** 選挙区の院が解散中なら、その院の断り書き（決定事項47②③）。解散していなければ undefined */
export function dissolvedOf(
  payload: PostalPayload,
  districtIndex: number,
): NonNullable<PostalPayload["dissolved"]>[number] | undefined {
  const d = payload.districts[districtIndex];
  return d ? payload.dissolved?.find((x) => x.chamber === d.chamber) : undefined;
}

/** どの政党の一覧にも載っていない議員の、政党の欄の文（「無所属」と言い切れる出典はない。決定事項33） */
export const UNLISTED_TEXT = "どの政党の所属議員の一覧にも載っていません";

/** 対応表を作るときの1区域 */
export type PostalAreaInput = {
  postal: string;
  /** 市区町村（都道府県名つき） */
  place: string;
  /** 町域（空なら市区町村全体） */
  town: string;
  /** districts の添字 */
  districts: number[];
  ambiguity?: PostalAmbiguity[] | undefined;
  basis?: PostalBasis[] | undefined;
};

/** 区域の一覧を、配る形（places・sets・rows）に詰める */
export function encodePostalAreas(
  areas: PostalAreaInput[],
): Pick<PostalPayload, "places" | "sets" | "rows"> {
  const sorted = [...areas].sort((a, b) =>
    a.postal < b.postal ? -1 : a.postal > b.postal ? 1 : 0,
  );
  const count = new Map<string, number>();
  for (const a of sorted) count.set(a.postal, (count.get(a.postal) ?? 0) + 1);
  const places = new Map<string, number>();
  const sets = new Map<string, number>();
  const setList: PostalPayload["sets"] = [];
  const indexOf = (m: Map<string, number>, k: string) => {
    const i = m.get(k);
    if (i !== undefined) return i;
    m.set(k, m.size);
    return m.size - 1;
  };
  let prev = 0;
  const lines = sorted.map((a) => {
    const n = Number(a.postal);
    const delta = n - prev;
    prev = n;
    const set: PostalPayload["sets"][number] = a.basis
      ? [a.districts, a.ambiguity ?? [], a.basis]
      : a.ambiguity
        ? [a.districts, a.ambiguity]
        : [a.districts];
    const key = JSON.stringify(set);
    if (!sets.has(key)) setList.push(set);
    const fields = [delta, indexOf(places, a.place), indexOf(sets, key)].map((x) => x.toString(36));
    // 決め方を断るとき（「この町名は…」）も、町域名を出す
    const needTown =
      a.town !== "" &&
      ((count.get(a.postal) ?? 0) > 1 || a.ambiguity !== undefined || a.basis !== undefined);
    if (needTown) fields.push(a.town.replace(/\n/g, " "));
    return fields.join(",");
  });
  return { places: [...places.keys()], sets: setList, rows: lines.join("\n") };
}

type DecodedRow = {
  place: string;
  town: string;
  districts: number[];
  ambiguity: PostalAmbiguity[];
  basis: PostalBasis[];
};

/** rows を郵便番号ごとに戻す */
export function decodePostalRows(p: PostalPayload): Map<string, DecodedRow[]> {
  const out = new Map<string, DecodedRow[]>();
  let n = 0;
  for (const line of p.rows.split("\n")) {
    if (line === "") continue;
    const [d = "0", place = "0", set = "0", ...town] = line.split(",");
    n += Number.parseInt(d, 36);
    const postal = String(n).padStart(7, "0");
    const [districts = [], ambiguity = [], basis = []] = p.sets[Number.parseInt(set, 36)] ?? [];
    const row: DecodedRow = {
      place: p.places[Number.parseInt(place, 36)] ?? "",
      // 町域名に「,」があっても、4つ目以降をつなぎ直せば元に戻る
      town: town.join(","),
      districts,
      ambiguity,
      basis,
    };
    out.set(postal, [...(out.get(postal) ?? []), row]);
  }
  return out;
}

/** 同じ対応表は1回だけ展開する */
const decoded = new WeakMap<PostalPayload, Map<string, DecodedRow[]>>();
function rowsOf(p: PostalPayload): Map<string, DecodedRow[]> {
  let m = decoded.get(p);
  if (!m) {
    m = decodePostalRows(p);
    decoded.set(p, m);
  }
  return m;
}

/** 候補が複数になる理由。multiple-towns は、1つの郵便番号の町域ごとに区が違う場合 */
export type AmbiguityReason = PostalAmbiguity | "multiple-towns";

/** 候補が複数になる理由の説明（画面に出す） */
export const AMBIGUITY_TEXT: Record<AmbiguityReason, string> = {
  "split-by-chome": "丁目・番地によって選挙区が分かれています。",
  "split-by-office": "市区町村の本庁・支所・出張所の管轄によって選挙区が分かれています。",
  "renamed-area":
    "区の再編などで区の名前が変わりましたが、選挙区は原則として元の区域のままです（公職選挙法第13条第3項）。今の区の名前からは判別できません。",
  "unnamed-town": "郵便番号データで町名が指定されていないため、町名で判別できません。",
  "unlisted-town":
    "この町名は、法律（公職選挙法 別表第一）の区域に名前が挙がっていないため、どの区に入るかを確かめられていません。",
  "bureau-unresolved": "振興局・支庁の管内のどこかを判別できません。",
  "multiple-towns": "この郵便番号は複数の町域を表していて、町域によって選挙区が違います。",
};

/** 1つに決めたときの決め方の説明（画面に出す） */
export const BASIS_TEXT: Record<PostalBasis, string> = {
  "census-town":
    "この町名は、法律（公職選挙法 別表第一）の区域に名前が挙がっていません。令和2年国勢調査の町丁・字の一覧（e-Stat）を加工して、別表が名前を挙げる町とは別の町であることを確かめたので、別表で「ほかの区に属しない区域」とされている区としています。",
  "office-town":
    "法律（公職選挙法 別表第一）は、この市区町村を「〇〇支所管内」のように、役所の受け持ちで分けています。この町を受け持つ支所や出張所を、市区町村の条例で確かめました。",
  "office-rest":
    "法律（公職選挙法 別表第一）は、この市区町村を「〇〇支所管内」のように、役所の受け持ちで分けています。この町は、市区町村の条例でどの支所や出張所の受け持ちにもなっていないので、本庁の受け持ちとしています。町の名前は、令和2年国勢調査の町丁・字の一覧（e-Stat）を加工して確かめました。",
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
  /** 1つに決めたときの決め方のうち、画面で断るもの（ambiguous でないときだけ） */
  bases: PostalBasis[];
};

export type LookupResult =
  | { status: "invalid" }
  | { status: "not-found"; postal: string }
  | { status: "found"; postal: string; places: string[]; groups: LookupGroup[] };

/**
 * 全角数字・ハイフン・〒・空白を許して7桁に正規化する。
 * ハイフンに見える文字（‐ ‑ ‒ – — ― − － ー ｰ ﹣、罫線の ─ ━）は、どれも区切りとして除く
 */
export function normalizePostal(input: string): string | null {
  const digits = input
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[-－ーｰ‐‑‒–—―−﹣─━\s〒]/g, "");
  return /^\d{7}$/.test(digits) ? digits : null;
}

export function lookupPostal(payload: PostalPayload, input: string): LookupResult {
  const postal = normalizePostal(input);
  if (!postal) return { status: "invalid" };
  const rows = rowsOf(payload).get(postal) ?? [];
  if (rows.length === 0) return { status: "not-found", postal };

  const places = [...new Set(rows.map((r) => (r.town ? `${r.place} ${r.town}` : r.place)))];
  const all = new Set(rows.flatMap((r) => r.districts));
  const groups: LookupGroup[] = [];
  for (const { kind, label } of LOOKUP_KINDS) {
    const ofKind = (ids: number[]) => ids.filter((i) => payload.districts[i]?.kind === kind);
    const districts = ofKind([...all]).sort((a, b) => a - b);
    if (districts.length === 0) continue;
    const ambiguous = districts.length > 1;
    const reasons = new Set<AmbiguityReason>();
    const bases = new Set<PostalBasis>();
    // 決め方は小選挙区を1つに決めたときのもの（比例代表・参議院の選挙区は都道府県で決まる）
    if (!ambiguous && kind === "single-member")
      for (const r of rows) for (const b of r.basis) bases.add(b);
    if (ambiguous) {
      // 町域ごとに候補が複数ならその理由、町域ごとには1つでも町域によって違えば multiple-towns
      for (const r of rows) {
        if (ofKind(r.districts).length > 1) for (const a of r.ambiguity) reasons.add(a);
      }
      if (rows.every((r) => ofKind(r.districts).length < districts.length)) {
        reasons.add("multiple-towns");
      }
    }
    groups.push({ kind, label, districts, ambiguous, reasons: [...reasons], bases: [...bases] });
  }
  return { status: "found", postal, places, groups };
}

/** 結果の下に出す出典。市区町村の条例は、その条例で区を決めた市区町村を調べたときだけ出す */
export function sourcesFor(
  payload: PostalPayload,
  result: Extract<LookupResult, { status: "found" }>,
): PostalPayload["sources"] {
  const byOffice = result.groups.some((g) => g.bases.some((b) => b !== "census-town"));
  return payload.sources.filter(
    ({ place }) =>
      place === undefined ||
      (byOffice && result.places.some((p) => p === place || p.startsWith(`${place} `))),
  );
}

export function formatPostal(postal: string): string {
  return `${postal.slice(0, 3)}-${postal.slice(3)}`;
}
