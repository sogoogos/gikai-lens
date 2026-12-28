import { z } from "zod";
import { IsoDate, PartialDate, PersonId, Slug, SourceId } from "./primitives.ts";
import { pendableSourced, sourced } from "./source.ts";

/** 経歴の分類。レンズ判定には使わず（元官僚は exBureaucrat で明示）、表示のアイコン等に使う */
export const CareerCategory = z.enum([
  "education",
  "central-government",
  "local-government",
  "private-sector",
  "legal",
  "media",
  "political-staff",
  "local-assembly",
  "national-assembly",
  "executive",
  "other",
]);

export const CareerEntry = z.strictObject({
  start: PartialDate,
  end: PartialDate.nullable(),
  /** 出典の記載に基づく短い記述 */
  text: z.string().min(1),
  category: CareerCategory,
});
export type CareerEntry = z.infer<typeof CareerEntry>;

/**
 * 世襲の判定材料。対象は本人の3親等以内の血族・姻族のうち、
 * 国会議員・首長・閣僚の経験者（＝公人）だけ。私人の親族は扱わない。
 */
export const PublicRelative = z.strictObject({
  /** 続柄（父、祖父、義父 など） */
  relation: z.string().min(1),
  /** 親等（1〜3） */
  degree: z.int().min(1).max(3),
  name: z.string().min(1),
  /** 経験した公職（衆議院議員、〇〇県知事、〇〇大臣 など） */
  offices: z.array(z.string().min(1)).min(1),
  /** 親族関係の出典に姓名がそろっていないので、公式の記録で1人に決めたとき true（決定事項57） */
  nameFromRecord: z.literal(true).optional(),
  /** この親族についての出典（親族関係の出典、公職の出典の順）。人が調べて登録したもの（data/curated/）に付く */
  sourceIds: z.array(SourceId).min(1).optional(),
});

export const Hereditary = z
  .strictObject({
    hasRelative: z.boolean(),
    relatives: z.array(PublicRelative),
  })
  .refine((h) => h.hasRelative === h.relatives.length > 0, {
    message: "hasRelative と relatives の件数が矛盾",
  });
export type Hereditary = z.infer<typeof Hereditary>;

/** 元官僚：中央省庁（府省庁）で職員として勤務した経歴 */
export const ExBureaucrat = z
  .strictObject({
    isExBureaucrat: z.boolean(),
    organizations: z.array(z.string().min(1)),
  })
  .refine((e) => e.isExBureaucrat === e.organizations.length > 0, {
    message: "isExBureaucrat と organizations の件数が矛盾",
  });
export type ExBureaucrat = z.infer<typeof ExBureaucrat>;

/** 公的資料の記載区分 */
export const Gender = z.enum(["female", "male"]);
export type Gender = z.infer<typeof Gender>;

/** 本人申告の特徴タグ（運営側では付けない） */
export const SelfReportedTag = z.strictObject({
  /** 「#」は付けずに保存し、表示時に付ける */
  text: z
    .string()
    .min(1)
    .max(20)
    .refine((t) => !t.startsWith("#"), "先頭に # を付けない"),
  reportedAt: IsoDate,
  reporter: z.strictObject({ office: z.string().min(1) }),
  verification: z.strictObject({
    method: z.enum(["email", "phone", "document", "in-person"]),
    verifiedAt: IsoDate,
  }),
});
export type SelfReportedTag = z.infer<typeof SelfReportedTag>;

/** 写真は議員事務所の提供分のみ */
export const Photo = z.strictObject({
  path: z.string().min(1),
  alt: z.string().min(1),
  providedBy: z.string().min(1),
  providedAt: IsoDate,
});

/** ひらがな・カタカナ・長音・空白のみ */
const Kana = z.string().regex(/^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+$/u, "かなのみ");

/** 人（院をまたいでも同じ1件） */
export const Person = z
  .strictObject({
    id: PersonId,
    /** URL 用。初回付与後は凍結し、改名しても変えない */
    slug: Slug,
    name: sourced(z.string().min(1)),
    nameKana: sourced(Kana),
    /** 総選挙のあと、議員個人のページができるまでは「準備中」（#162） */
    birthDate: pendableSourced(PartialDate),
    gender: sourced(Gender),
    career: z.array(sourced(CareerEntry)),
    hereditary: sourced(Hereditary),
    /** 生年と同じく、議員個人のページができるまでは「準備中」 */
    exBureaucrat: pendableSourced(ExBureaucrat),
    photo: Photo.nullable(),
    selfReportedTags: z.array(SelfReportedTag),
  })
  .refine((p) => p.slug.startsWith(`${p.id}-`), { message: "slug は「{id}-」で始める" });
export type Person = z.infer<typeof Person>;
