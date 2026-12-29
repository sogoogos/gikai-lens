import { z } from "zod";
import { IsoDate } from "./primitives.ts";
import { SourceRef } from "./source.ts";

/**
 * 選挙区ごとの有権者の数（総務省の「選挙人名簿及び在外選挙人名簿登録者数」。決定事項62）。
 * 小選挙区と、参議院の選挙区だけ（比例代表の区域ごとの数は公表の表にない）。
 * 院ごとに全部の区がそろっているか、まったくないかのどちらか（一部だけでは、平均や分布が違うものになるため）
 */
export const Electors = SourceRef.extend({
  /** 何日現在の登録者数か */
  asOf: IsoDate,
  districts: z
    .array(z.strictObject({ districtId: z.string().min(1), electors: z.int().positive() }))
    .min(1),
});
export type Electors = z.infer<typeof Electors>;
