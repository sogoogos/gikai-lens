/**
 * 市区町村の支所・出張所の受け持ち（所管区域）の町名。市区町村の条例から写したもの（#72・決定事項86）。
 *
 * 公職選挙法 別表第一には「〇〇支所管内」とだけ書いて、町名を挙げていない市区町村がある。条例の町名と突き合わせて、
 * 郵便番号データの町域の区を決める（resolve.ts の resolveTown）。
 *
 * - 一覧は data/reference/office-areas.json。運営者が条例を見て確かめて置く（夜間の取り込みでは取得しない）
 * - 使うのは条例の本文だけ（著作権法第13条により、条例は著作権の目的にならない）。市区町村の案内のページは写さない
 * - 町名は条例の書き方のまま。「同二丁目」「一丁目―四丁目」のような省いた書き方だけ、1つずつの町名に直す
 */
import { HttpUrl, IsoDate, MunicipalityCode } from "@gikai-lens/schema";
import { z } from "zod";

export const OFFICE_AREAS_FILE = "data/reference/office-areas.json";

export const OfficeAreasFile = z.strictObject({
  municipalities: z.array(
    z.strictObject({
      code: MunicipalityCode,
      /** 郵便番号データの市区町村名 */
      name: z.string().min(1),
      ordinance: z.strictObject({
        title: z.string().min(1),
        number: z.string().min(1),
        url: HttpUrl,
        retrievedAt: IsoDate,
        /** どの時点の条文か、区割りのあとに受け持ちの町が変わっていないか、リンクの注意 */
        note: z.string().min(1),
      }),
      /** 市区町村の全域が、どれかの支所・出張所の受け持ちになっている（本庁が直接受け持つ町がない） */
      coversAll: z.literal(true).optional(),
      /** 総合センターの受け持ちの中に、出張所の受け持ちがある（1つの町が2つの支所に載る） */
      nested: z.literal(true).optional(),
      /** 条例の町名からは決めない町と、その理由（区割りのあとに町の境が変わった所など） */
      unsettled: z
        .array(z.strictObject({ town: z.string().min(1), reason: z.string().min(1), url: HttpUrl }))
        .min(1)
        .optional(),
      /** 別表が名前を挙げているのに条例に載っていない支所と、そのままでよい理由（offices.ts の buildOfficeTowns） */
      unlisted: z
        .array(z.strictObject({ name: z.string().min(1), reason: z.string().min(1) }))
        .min(1)
        .optional(),
      offices: z
        .array(
          z.strictObject({
            name: z.string().min(1),
            /** 別表の名前（条例の名前が別表と違うとき） */
            lawName: z.string().min(1).optional(),
            towns: z.array(z.string().min(1)).min(1),
          }),
        )
        .min(1),
    }),
  ),
});
export type OfficeAreasFile = z.infer<typeof OfficeAreasFile>;
export type OfficeAreas = OfficeAreasFile["municipalities"][number];

/** 出典の ID（市区町村ごと）。サイトは、この ID のはじめで条例の出典を見分ける（apps/web の source-groups.ts） */
export const officeSourceId = (m: OfficeAreas) => `src-office-areas-${m.code}`;
