/**
 * 令和2年国勢調査の町丁・字の名前（e-Stat の小地域の境界データの属性表）。
 *
 * 郵便番号から小選挙区を決めるときに、公職選挙法 別表第一に名前のない町域が、別表が挙げる町とは別の町であることを
 * 確かめるために使う（#72・決定事項30）。区割り（令和4年）は令和2年国勢調査の結果にもとづく。
 *
 * - 取得は運営者が1回だけ行い（pnpm data:fetch:estat-towns）、名前の一覧を data/reference/estat-2020-towns.json に置く。
 *   国勢調査の結果は変わらないので、夜間の取り込みでは取得しない
 * - 利用条件：政府標準利用規約（第2.0版）。出典を書き、加工したことを示す
 */
import { HttpUrl, IsoDate, MunicipalityCode } from "@gikai-lens/schema";
import { z } from "zod";
import { parseTownRef } from "./koshoku/resolve.ts";

export const ESTAT_TOWNS = {
  host: "www.e-stat.go.jp",
  publisher: "総務省統計局（政府統計の総合窓口 e-Stat）",
  licenseId: "gov-standard-2.0",
  title: "令和2年国勢調査 小地域（町丁・字等）境界データ（町丁・字の名前）",
  /** 境界データを選ぶページ（人が読む出典のリンク） */
  pageUrl:
    "https://www.e-stat.go.jp/gis/statmap-search?page=1&type=2&aggregateUnitForBoundary=A&toukeiCode=00200521&toukeiYear=2020&serveyId=A002005212020&coordsys=1&format=shape&datum=2000",
  /** 市区町村ごとの境界データ（Shapefile の ZIP。世界測地系・緯度経度） */
  downloadUrl: (code: string) =>
    `https://www.e-stat.go.jp/gis/statmap-search/data?dlserveyId=A002005212020&code=${code}&coordSys=1&format=shape&downloadType=5&datum=2000`,
  minIntervalMs: 3000,
} as const;

export const ESTAT_TOWNS_FILE = "data/reference/estat-2020-towns.json";

export const EstatTownsFile = z.strictObject({
  title: z.string().min(1),
  publisher: z.string().min(1),
  pageUrl: HttpUrl,
  licenseId: z.literal(ESTAT_TOWNS.licenseId),
  /** 取得した日（日本時間） */
  retrievedAt: IsoDate,
  municipalities: z.array(
    z.strictObject({
      code: MunicipalityCode,
      /** 境界データに書かれた市区町村名 */
      name: z.string().min(1),
      url: HttpUrl,
      /** 取得した日（日本時間）。書いていなければ、上の retrievedAt */
      retrievedAt: IsoDate.optional(),
      /** 取得した ZIP の sha256 */
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      /** 町丁・字の名前（境界データの S_NAME。重複を除いて並べたもの） */
      towns: z.array(z.string().min(1)),
    }),
  ),
});
export type EstatTownsFile = z.infer<typeof EstatTownsFile>;

/**
 * 町丁・字の名前を、別表の町名と同じ形（丁目を除き、表記ゆれをそろえた町名）にする。
 * 秘匿のために2つの町をまとめた区域は「入谷町，舎人町」のように書かれているので、分けてそれぞれ数える
 */
export function censusTownBases(names: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const n of names)
    for (const part of n.split(/[，,]/)) {
      const t = part.trim();
      if (t !== "") out.add(parseTownRef(t).base);
    }
  return out;
}
