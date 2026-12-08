/**
 * 架空の候補者ごとの選挙の結果（サンプルデータ）。直近の総選挙について、
 * 小選挙区は当選人（その区の議員）と架空の落選者を、比例代表は当選人（そのブロックの議員）を作る。
 * 比例復活の議員は、同じブロックの小選挙区の落選者としても載せる。
 */
import type { CandidateResult, District, Membership, Party, Person } from "@gikai-lens/schema";
import { GIVEN_FEMALE, GIVEN_MALE, SURNAMES } from "./names.ts";
import type { Rng } from "./rng.ts";

export function sampleCandidateResults(
  rng: Rng,
  ctx: {
    electionId: string;
    sourceId: string;
    districts: District[];
    memberships: Membership[];
    people: Person[];
    parties: Party[];
  },
): CandidateResult[] {
  const personById = new Map(ctx.people.map((p) => [p.id, p]));
  const partyName = (m: Membership) => {
    const id = m.affiliations.at(-1)?.value?.partyId ?? null;
    return ctx.parties.find((p) => p.id === id)?.name ?? "（無所属）";
  };
  const members = ctx.memberships.filter((m) => m.electionId === ctx.electionId && m.to === null);
  const otherParties = [...ctx.parties.map((p) => p.name), "（無所属）"];
  const statuses = ["new", "incumbent", "former"] as const;
  const base = (districtId: string, kind: CandidateResult["kind"]) => ({
    electionId: ctx.electionId,
    districtId,
    kind,
    sourceId: ctx.sourceId,
  });
  const fictional = (used: Set<string>) => {
    for (;;) {
      const [sn] = rng.pick(SURNAMES);
      const [gn] = rng.pick(rng.chance(0.3) ? GIVEN_FEMALE : GIVEN_MALE);
      const name = `${sn} ${gn}`;
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
  };

  const out: CandidateResult[] = [];
  const singles = ctx.districts.filter((d) => d.kind === "single-member");
  // 比例復活の議員を、同じブロックの小選挙区に落選者として置く
  const revivalIn = new Map<string, Membership[]>();
  for (const m of members.filter((x) => x.electedVia.value === "pr-revival")) {
    const inBlock = singles.filter((d) => d.parentId === m.districtId.value);
    if (inBlock.length === 0) continue;
    const d = rng.pick(inBlock);
    revivalIn.set(d.id, [...(revivalIn.get(d.id) ?? []), m]);
  }
  for (const d of singles) {
    const used = new Set<string>();
    const winner = members.find((m) => m.districtId.value === d.id);
    const winnerName = winner ? (personById.get(winner.personId)?.name.value ?? null) : null;
    const top = 60_000 + rng.int(0, 90_000);
    const name = winnerName ?? fictional(used);
    used.add(name);
    out.push({
      ...base(d.id, "single-member"),
      name,
      party: winner ? partyName(winner) : rng.pick(otherParties),
      status: rng.pick(statuses),
      votes: top,
      elected: true,
      dualCandidacy: rng.chance(0.7),
      personId: winner?.personId ?? null,
    });
    const losers = [
      ...(revivalIn.get(d.id) ?? []).map((m) => ({ m })),
      ...Array.from({ length: rng.int(1, 3) }, () => ({ m: null as Membership | null })),
    ];
    for (const { m } of losers) {
      const n = m ? (personById.get(m.personId)?.name.value ?? fictional(used)) : fictional(used);
      used.add(n);
      out.push({
        ...base(d.id, "single-member"),
        name: n,
        party: m ? partyName(m) : rng.pick(otherParties),
        status: rng.pick(statuses),
        votes: Math.round(top * (0.1 + rng.next() * 0.8)),
        elected: false,
        dualCandidacy: m ? true : rng.chance(0.4),
        personId: m?.personId ?? null,
      });
    }
  }
  for (const d of ctx.districts.filter((x) => x.kind === "pr-block")) {
    for (const m of members.filter((x) => x.districtId.value === d.id)) {
      out.push({
        ...base(d.id, "pr-block"),
        name: personById.get(m.personId)?.name.value ?? m.personId,
        party: partyName(m),
        status: null,
        votes: null,
        elected: true,
        dualCandidacy: m.electedVia.value === "pr-revival",
        personId: m.personId,
      });
    }
  }
  return out;
}
