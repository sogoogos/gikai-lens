/**
 * 総務省「第44回衆議院議員総選挙・最高裁判所裁判官国民審査 結果調」（e-Stat）の、
 * 第39〜44回（1990〜2005年）の党派別の当選者数（決定事項71）。
 *
 * - PDF の字は取り出せない（字の対応表がない）ので、運営者が表を見て data/reference/past-elections.json に書き写した。
 *   数字は変わらないので、取り直さない。党派別の合計が表の「計」と合うことをテストと点検で確かめる
 * - 選挙の日付は「衆議院の解散及び選挙執行期日等」（冊子の3ページ）、
 *   当選者数は「党派別当選人数の推移」（冊子の24ページ）
 * - 利用条件：政府標準利用規約（第2.0版）。出典を書き、加工したことを示す
 */
import { HttpUrl, IsoDate, PastElections, type Source } from "@gikai-lens/schema";
import { z } from "zod";

export const PAST_ELECTIONS_FILE = "data/reference/past-elections.json";
const SOURCE_ID = "src-estat-shugiin-44-results";

export const PastElectionsFile = z.strictObject({
  title: z.string().min(1),
  publisher: z.string().min(1),
  pageUrl: HttpUrl,
  fileUrl: HttpUrl,
  licenseId: z.literal("gov-standard-2.0"),
  retrievedAt: IsoDate,
  /** 取得した PDF の sha256 */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  chamberId: PastElections.shape.chamberId,
  /** 第35〜38回（1979〜1986年）の選挙の日だけ。冊子の3ページの同じ表から（決定事項90） */
  olderDates: PastElections.shape.olderDates,
  rounds: PastElections.shape.rounds,
});
export type PastElectionsFile = z.infer<typeof PastElectionsFile>;

export function pastElectionsFrom(file: PastElectionsFile): {
  pastElections: PastElections;
  source: Source;
} {
  return {
    pastElections: {
      sourceId: SOURCE_ID,
      chamberId: file.chamberId,
      ...(file.olderDates ? { olderDates: file.olderDates } : {}),
      rounds: file.rounds,
    },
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
