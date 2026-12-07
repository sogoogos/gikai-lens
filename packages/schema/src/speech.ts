import { z } from "zod";
import { EntityId, IsoDate, PersonId } from "./primitives.ts";
import { sourced } from "./source.ts";

const Count = z.int().nonnegative();

/**
 * 発言の件数を立場ごとに分けたもの（docs/plan.md の決定事項24）。
 * 会議録の発言の単位で数える（短いやりとりも1件）。順位や平均との比較には使わない
 */
export const SpeechCounts = z
  .strictObject({
    total: Count,
    /** 議員として（質問・討論・法案の提出者としての答弁など） */
    asMember: Count,
    /** 政府の立場として（大臣・副大臣・大臣政務官などの答弁） */
    asGovernment: Count,
    /** 委員長・議長・会長などとして（議事進行・委員長報告など） */
    presiding: Count,
    /** 発言した会議の数 */
    meetings: Count,
  })
  .refine((c) => c.asMember + c.asGovernment + c.presiding === c.total, {
    message: "立場ごとの件数の合計が計と合わない",
  });
export type SpeechCounts = z.infer<typeof SpeechCounts>;

/** 最近発言した会議（会議録の該当の発言へのリンク） */
export const RecentMeeting = z.strictObject({
  date: IsoDate,
  /** 衆議院・参議院 */
  house: z.string().min(1),
  /** 会議名（本会議・経済産業委員会 など） */
  meeting: z.string().min(1),
  /**
   * 画面でリンクにするので http・https だけ（z.url() は javascript: や data: も通す）。
   * #37 が main に入ったら、primitives.ts の HttpUrl に置き換える（中身は同じ）
   */
  url: z
    .url({ protocol: /^https?$/ })
    .regex(/^https?:\/\//, "http:// か https:// で始める")
    .meta({ format: "uri" }),
});
export type RecentMeeting = z.infer<typeof RecentMeeting>;

/** 国会での発言件数（Phase 1）。発言の本文や要約は持たず、件数と会議録へのリンクだけ */
export const SpeechStats = z.strictObject({
  personId: PersonId,
  chamberId: EntityId,
  /** 数えた期間（いまの任期の始まりから、数えた日まで） */
  period: z.strictObject({ from: IsoDate, to: IsoDate }),
  counts: sourced(SpeechCounts),
  /** 最近発言した会議（新しい順に5つまで） */
  recent: z.array(RecentMeeting).max(5),
});
export type SpeechStats = z.infer<typeof SpeechStats>;
