/**
 * メニューの「議場」「議員」の行き先の院。院のページ（/kokkai/sangiin/… など）にいるときはその院、
 * どちらの院でもないページ（トップ・地図・用語など）では衆議院にする
 */
import type { Chamber } from "@gikai-lens/schema";
import { chamberBase, chambers, shugiin } from "./data.ts";

export function navChamber(path: string): Chamber {
  return (
    chambers.find(
      (c) => c.assemblyId === shugiin.assemblyId && c.slug && path.startsWith(chamberBase(c)),
    ) ?? shugiin
  );
}
