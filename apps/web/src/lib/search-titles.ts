/**
 * サイト内検索の、題名だけの小さい索引（#109）。
 *
 * Pagefind は本文の語で並べるので、読みや選挙区名がそのまま合うページが先頭に来ないことがある
 * （姓の読みで探すと、読みの一部だけを含む別の議員が先に出る、「岡山1区」で第2区が先に出る、など）。
 * そこで、議員・選挙区・会派・委員会・政党のページが、題名と、探すときの語（氏名・読み・選挙区名・略称）と、
 * 結果に添える短い説明をページに書き出し、ビルドの後処理で1つの JSON（/search-titles.json）に集める。
 * 検索のページは、語がそのまま合うもの、語で始まるものを先に並べ、残りを Pagefind の結果で続ける。
 *
 * ここはブラウザでも動かす（データセットを読み込まない）
 */

/** 索引の1件 */
export interface SearchEntry {
  /** ページの URL（パス。末尾は /） */
  url: string;
  /** 結果に出す題名 */
  title: string;
  /** 結果に添える短い説明（議員なら院・会派・選挙区・当選回数） */
  sub: string;
  /** 探すときの語（normalizeSearchKey でそろえたもの） */
  keys: string[];
}

/** ページが書き出す1件（URL は後処理で、出力したファイルの場所から決める。語はそろえる前のもの） */
export type PageSearchEntry = Omit<SearchEntry, "url">;

/** 都道府県の名前（「県・都・府」を省いた形でも合うように、比べるときは省いた形にそろえる） */
const PREFECTURES = [
  "北海道",
  "青森県",
  "岩手県",
  "宮城県",
  "秋田県",
  "山形県",
  "福島県",
  "茨城県",
  "栃木県",
  "群馬県",
  "埼玉県",
  "千葉県",
  "東京都",
  "神奈川県",
  "新潟県",
  "富山県",
  "石川県",
  "福井県",
  "山梨県",
  "長野県",
  "岐阜県",
  "静岡県",
  "愛知県",
  "三重県",
  "滋賀県",
  "京都府",
  "大阪府",
  "兵庫県",
  "奈良県",
  "和歌山県",
  "鳥取県",
  "島根県",
  "岡山県",
  "広島県",
  "山口県",
  "徳島県",
  "香川県",
  "愛媛県",
  "高知県",
  "福岡県",
  "佐賀県",
  "長崎県",
  "熊本県",
  "大分県",
  "宮崎県",
  "鹿児島県",
  "沖縄県",
] as const;
const PREF_SHORT = PREFECTURES.map((p) => [p, p === "北海道" ? p : p.slice(0, -1)] as const);

/**
 * 比べるための形にそろえる：全角・半角をそろえ（NFKC）、空白と「・」を除き、カタカナをひらがなにし、
 * 都道府県名の「県・都・府」と、数字の前の「第」を省く。
 * 「岡山県第1区」「岡山1区」「岡山 1区」「岡山県１区」は、どれも「岡山1区」になる
 */
export function normalizeSearchKey(s: string): string {
  let t = s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s・･]/g, "")
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  for (const [full, short] of PREF_SHORT) t = t.split(full).join(short);
  return t.replace(/第(\d)/g, "$1");
}

/** ページが書き出した1件を、索引の1件にする（語をそろえ、重ねない） */
export function toSearchEntry(url: string, e: PageSearchEntry): SearchEntry {
  return {
    url,
    title: e.title,
    sub: e.sub,
    keys: [...new Set(e.keys.map(normalizeSearchKey).filter((k) => k !== ""))],
  };
}

/**
 * 検索語がそのまま合うもの（0）、語で始まるもの（1）を、その順に返す。同じ順位の中は題名の順（数字は数として比べる。
 * 「第2区」は「第10区」より前）。合わないものは返さない（Pagefind の結果で続ける）
 */
export function rankSearchEntries(entries: readonly SearchEntry[], query: string): SearchEntry[] {
  const q = normalizeSearchKey(query);
  if (q === "") return [];
  const tiers = entries.flatMap((e) => {
    if (e.keys.includes(q)) return [{ e, tier: 0 }];
    if (e.keys.some((k) => k.startsWith(q))) return [{ e, tier: 1 }];
    return [];
  });
  return tiers
    .sort((a, b) => a.tier - b.tier || a.e.title.localeCompare(b.e.title, "ja", { numeric: true }))
    .map((x) => x.e);
}
