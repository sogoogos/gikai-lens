import { z } from "zod";
import { EntityId, IsoDate } from "./primitives.ts";
import { SourceRef } from "./source.ts";

/**
 * 候補者ごと・区分ごとの結果を取り込んでいない、古い総選挙の党派別の当選者数（決定事項71）。
 * 回ごとの党派別の人数だけなので、Election（結果のページを持つ選挙）とは分ける。古い順
 */
export const PastElections = SourceRef.extend({
  chamberId: EntityId,
  /** rounds より前の回の、選挙の日だけ（議員の経歴に使う。決定事項90）。古い順 */
  olderDates: z.array(z.strictObject({ name: z.string().min(1), date: IsoDate })).optional(),
  rounds: z
    .array(
      z.strictObject({
        name: z.string().min(1),
        date: IsoDate,
        total: z.int().positive(),
        parties: z
          .array(
            z.strictObject({
              party: z.string().min(1),
              /** 資料の表の書き方（略称）。party と同じなら入れない */
              printed: z.string().min(1).optional(),
              seats: z.int().positive(),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});
export type PastElections = z.infer<typeof PastElections>;
