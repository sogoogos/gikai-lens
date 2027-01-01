/**
 * 総務省統計局「人口推計」の、年齢（各歳）・男女別の日本人人口（2025年10月1日現在。決定事項61）。
 *
 * - 取得は運営者が年に1回ほど行い（pnpm data:fetch:population）、data/reference/population.json に置く。
 *   数字は年に1回しか変わらないので、夜間の取り込みでは取得しない
 * - 利用条件：公共データ利用規約（第1.0版）。出典を書き、加工したことを示す
 */
import { HttpUrl, IsoDate, POPULATION_TOP_AGE, Population, type Source } from "@gikai-lens/schema";
import { z } from "zod";
import type { Sheet } from "../util/xlsx.ts";

export const POPULATION_SOURCE = {
  host: "www.stat.go.jp",
  publisher: "総務省統計局",
  licenseId: "pdl-1.0",
  title: "人口推計 第1表 年齢（各歳）、男女別人口（2025年10月1日現在）",
  /** 表へのリンクがあるページ（人が読む出典のリンク） */
  pageUrl: "https://www.stat.go.jp/data/jinsui/2.html",
  fileUrl: "https://www.stat.go.jp/data/jinsui/kijun/zuhyou/2025_01.xlsx",
  asOf: "2025-10-01",
  minIntervalMs: 3000,
} as const;
export const POPULATION_FILE = "data/reference/population.json";
const SOURCE_ID = "src-stat-population";

export const PopulationFile = z.strictObject({
  title: z.string().min(1),
  publisher: z.string().min(1),
  pageUrl: HttpUrl,
  fileUrl: HttpUrl,
  licenseId: z.literal(POPULATION_SOURCE.licenseId),
  retrievedAt: IsoDate,
  /** 取得した xlsx の sha256 */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  asOf: IsoDate,
  ages: Population.shape.ages,
});
export type PopulationFile = z.infer<typeof PopulationFile>;

/** 「2025年10月1日現在」→「2025-10-01」 */
function asOfDate(text: string): string | null {
  const m = /^(\d{4})年(\d{1,2})月(\d{1,2})日現在$/.exec(text.normalize("NFKC").trim());
  return m ? `${m[1]}-${m[2]?.padStart(2, "0")}-${m[3]?.padStart(2, "0")}` : null;
}

/**
 * 第1表を読む。列は見出し（「日本人人口」の「男女計」「女」）で決め、1歳ごとの合計が「総数」の行と同じことを確かめる。
 * 見出しや行の数が違えば止める
 */
export function parsePopulationTable(sheets: Sheet[], asOf: string): Population["ages"] {
  const [sheet, ...others] = sheets;
  if (!sheet || others.length > 0)
    throw new Error(`人口推計：シートが1枚でない（${sheets.length}枚）`);
  // 見出しの字には、ふりがなが付いていることがある（「日本人人口ニホンジンジンコウ」）
  const text = (r: number, col: number) => String(sheet.rows[r]?.[col] ?? "").trim();
  const head = sheet.rows.findIndex((row) =>
    (row ?? []).some((x) => String(x ?? "").startsWith("日本人人口")),
  );
  const cols = (sheet.rows[head] ?? []).flatMap((x, i) =>
    String(x ?? "").startsWith("日本人人口") ? [i] : [],
  );
  const pick = (label: string, re: RegExp) => {
    const hit = cols.filter((col) => re.test(text(head + 1, col)));
    if (hit.length !== 1) throw new Error(`人口推計：日本人人口の「${label}」の列が1つでない`);
    return hit[0] as number;
  };
  if (head < 0) throw new Error("人口推計：「日本人人口」の見出しがない");
  const totalCol = pick("男女計", /^男女計/);
  const menCol = pick("男", /^男(?!女)/);
  const womenCol = pick("女", /^女/);
  const rows = sheet.rows.flatMap((row) => {
    const at = (row ?? []).findIndex((x) => asOfDate(String(x ?? "")) !== null);
    if (at < 0) return [];
    const cell = (col: number) => {
      const v = row?.[col];
      const n = typeof v === "number" ? v : Number(v ?? Number.NaN);
      if (!Number.isInteger(n)) throw new Error(`人口推計：人数が整数でない（${String(v)}）`);
      return n;
    };
    return [
      {
        asOf: asOfDate(String(row?.[at])),
        label: String(row?.[at + 1] ?? "")
          .normalize("NFKC")
          .trim(),
        total: cell(totalCol),
        men: cell(menCol),
        women: cell(womenCol),
      },
    ];
  });
  const wrong = rows.find((r) => r.asOf !== asOf);
  if (wrong) throw new Error(`人口推計：${asOf} 現在の表でない（${wrong.asOf}）`);
  for (const r of rows)
    if (r.men + r.women !== r.total) throw new Error(`人口推計：${r.label} の男女の計が合わない`);
  const [sum, ...ages] = rows;
  if (!sum?.label.startsWith("総数")) throw new Error("人口推計：「総数」の行がない");
  const out = ages.map((r, i) => {
    const m = /^(\d+)歳(以上)?/.exec(r.label);
    if (!m || Number(m[1]) !== i || Boolean(m[2]) !== (i === POPULATION_TOP_AGE))
      throw new Error(`人口推計：年齢の行の並びが違う（${r.label}）`);
    return { age: i, total: r.total, women: r.women };
  });
  if (
    out.reduce((n, r) => n + r.total, 0) !== sum.total ||
    out.reduce((n, r) => n + r.women, 0) !== sum.women
  )
    throw new Error("人口推計：1歳ごとの合計が「総数」と合わない");
  // 単位の取り違え（千人単位の表など）に気づくための、おおまかな確かめ
  if (sum.total < 50_000_000 || sum.total > 200_000_000)
    throw new Error(`人口推計：総数が1億人前後でない（${sum.total}）。単位を確かめる`);
  return Population.shape.ages.parse(out);
}

/** data/reference/population.json から、データセットに入れる人口と出典を作る */
export function populationFrom(file: PopulationFile): { population: Population; source: Source } {
  return {
    population: { asOf: file.asOf, ages: file.ages, sourceId: SOURCE_ID },
    source: {
      id: SOURCE_ID,
      url: file.fileUrl,
      pageUrl: file.pageUrl,
      title: file.title,
      publisher: file.publisher,
      retrievedAt: file.retrievedAt,
      licenseId: file.licenseId,
    },
  };
}
