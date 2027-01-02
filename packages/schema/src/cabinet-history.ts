import { z } from "zod";
import { EntityId, IsoDate, PartialDate, PersonId, SourceId } from "./primitives.ts";
import { SourceRef } from "./source.ts";

/** 内閣の役職の種類（大臣・長官・官房副長官など／副大臣・政務次官など／大臣政務官／内閣総理大臣補佐官） */
export const CabinetPostKind = z.enum(["minister", "vice-minister", "secretary", "aide"]);
export type CabinetPostKind = z.infer<typeof CabinetPostKind>;

/**
 * 議員の、歴代の内閣での役職（決定事項90）。
 * 首相官邸の「歴代内閣」の名簿と、名簿のない時期の分は国会会議録の発言者の肩書きから作る
 */
export const CabinetHistory = z.strictObject({
  /** 改造を含む内閣。始まった順 */
  cabinets: z
    .array(
      z.strictObject({
        id: EntityId,
        /** 「第3次安倍第3次改造内閣」 */
        name: z.string().min(1),
        startedOn: IsoDate,
      }),
    )
    .min(1),
  posts: z.array(
    SourceRef.extend({
      personId: PersonId,
      cabinetId: EntityId,
      kind: CabinetPostKind,
      /** 名簿の行ごとの役職と担当（先頭が主な役職） */
      titles: z.array(z.string().min(1)).min(1),
      /** 内閣の途中で就いた日（日が分からなければ年月だけ）。内閣が始まったときからなら null */
      from: PartialDate.nullable(),
      /** 就いた日が、名簿とは別の出典で分かったとき、その出典 */
      fromSourceId: SourceId.optional(),
      /** 内閣の途中で退いた日。なければ null */
      to: IsoDate.nullable(),
      /**
       * roster：首相官邸の名簿。speech：国会会議録の肩書き（from は、その内閣でその肩書きの発言が最初に載った日で、
       * 就いた日ではない）
       */
      basis: z.enum(["roster", "speech"]),
    }),
  ),
});
export type CabinetHistory = z.infer<typeof CabinetHistory>;
export type CabinetPost = CabinetHistory["posts"][number];
