/**
 * 院を移った人（衆議院 → 参議院 など）の、前の議員ページの URL からいまの URL への 301 の転送（決定事項2・35）。
 * 議員ページは、いちばん新しい在職先の院に1つだけ置く。前の院の URL は変えない約束なので、開けなくならないようにする。
 * ビルドのあとに dist/_redirects（Cloudflare Pages の転送の設定）へ足す
 */
import type { Membership, Person } from "@gikai-lens/schema";

export function chamberMoveRedirects(
  people: readonly Pick<Person, "id" | "slug">[],
  memberships: readonly Pick<Membership, "personId" | "chamberId" | "from">[],
  /** 院の ID → 院の URL（「/kokkai/shugiin/」） */
  baseOf: (chamberId: string) => string,
  /** 議員ページを置く院の ID */
  primaryChamberOf: (personId: string) => string,
): string[] {
  const chambersOf = new Map<string, Set<string>>();
  for (const m of memberships)
    chambersOf.set(m.personId, (chambersOf.get(m.personId) ?? new Set()).add(m.chamberId));
  return people.flatMap((p) => {
    const now = primaryChamberOf(p.id);
    const to = `${baseOf(now)}members/${p.slug}/`;
    return [...(chambersOf.get(p.id) ?? [])]
      .filter((c) => c !== now)
      .flatMap((c) => {
        const from = `${baseOf(c)}members/${p.slug}`;
        return [`${from}/ ${to} 301`, `${from} ${to} 301`];
      });
  });
}
