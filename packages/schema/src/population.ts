import { z } from "zod";
import { IsoDate } from "./primitives.ts";
import { SourceRef } from "./source.ts";

/** 人口の表でいちばん上の行の年齢（「100歳以上」） */
export const POPULATION_TOP_AGE = 100;

/**
 * 日本人人口の1歳ごとの人数（総務省統計局の人口推計。決定事項61）。
 * 国会議員の年代・女性の割合と並べる。ages は0歳から順に並び、最後の行は「100歳以上」
 */
export const Population = SourceRef.extend({
  /** 何日現在の人口か */
  asOf: IsoDate,
  ages: z
    .array(
      z
        .strictObject({
          age: z.int().nonnegative(),
          /** 男女計 */
          total: z.int().positive(),
          women: z.int().positive(),
        })
        .refine((x) => x.women < x.total, "女性の人数が男女計より多い"),
    )
    .length(POPULATION_TOP_AGE + 1)
    .refine((xs) => xs.every((x, i) => x.age === i), "0歳から順に並んでいない"),
});
export type Population = z.infer<typeof Population>;
