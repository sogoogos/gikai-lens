import { z } from "zod";
import { EntityId, IsoDate, PersonId } from "./primitives.ts";
import { sourced } from "./source.ts";

/** 発言件数（Phase 1）。要約は持たず、件数と会議録の検索URLだけ */
export const SpeechStats = z.strictObject({
  personId: PersonId,
  chamberId: EntityId,
  period: z.strictObject({ from: IsoDate, to: IsoDate }),
  count: sourced(z.int().nonnegative()),
  searchUrl: z.url(),
});
export type SpeechStats = z.infer<typeof SpeechStats>;
