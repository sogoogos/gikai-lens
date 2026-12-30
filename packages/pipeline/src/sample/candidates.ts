/**
 * 架空の候補者ごとの選挙の結果（サンプルデータ）。衆議院の総選挙のすべての回について、
 * 小選挙区は当選人と架空の落選者を、比例代表は当選人を作る。
 * - 直近の回：当選人はその区・ブロックの議員。比例復活の議員は、同じブロックの小選挙区に落選者としても載せる
 * - 過去の回：当選人の一部は、いまのその区の議員（過去の回と結んだ例）。ほかは架空の名前
 * - 廃止された区を1つ置き、古い2回だけに結果を作る（決定事項25の画面の例）
 */
import type {
  CandidateResult,
  District,
  Membership,
  Party,
  PartyMembership,
  Person,
} from "@gikai-lens/schema";
import { GIVEN_FEMALE, GIVEN_MALE, SURNAMES } from "./names.ts";
import type { Rng } from "./rng.ts";

/**
 * 架空の、参議院議員通常選挙の候補者ごとの結果（決定事項72）。直近の2回の当選人は、その回で選ばれた議員。
 * それより前の回は、当選人だけを架空の名前で作る（落選者は記録しないため）
 */
export function sampleSangiinCandidateResults(
  rng: Rng,
  ctx: {
    /** 通常選挙（古い順） */
    elections: { id: string }[];
    sourceId: string;
    districts: District[];
    memberships: Membership[];
    people: Person[];
    parties: Party[];
  },
): CandidateResult[] {
  const personById = new Map(ctx.people.map((p) => [p.id, p]));
  const parties = [...ctx.parties.map((p) => p.name), "無所属"];
  const statuses = ["new", "incumbent", "former"] as const;
  const out: CandidateResult[] = [];
  ctx.elections.forEach((e, ei) => {
    const full = ei >= ctx.elections.length - 2;
    for (const d of ctx.districts) {
      const national = d.kind === "councillor-national-pr";
      const used = new Set<string>();
      const fictional = () => {
        for (;;) {
          const name = `${rng.pick(SURNAMES)[0]} ${rng.pick(rng.chance(0.3) ? GIVEN_FEMALE : GIVEN_MALE)[0]}`;
          if (used.has(name)) continue;
          used.add(name);
          return name;
        }
      };
      const winners: { name: string; personId: string | null }[] = full
        ? ctx.memberships
            .filter((m) => m.electionId === e.id && m.districtId.value === d.id)
            .map((m) => ({
              name: personById.get(m.personId)?.name.value ?? m.personId,
              personId: m.personId,
            }))
        : Array.from({ length: (d.seats.value ?? 2) / 2 }, () => ({
            name: fictional(),
            personId: null,
          }));
      for (const w of winners) used.add(w.name);
      const losers =
        full && !national
          ? Array.from({ length: rng.int(1, 4) }, () => ({ name: fictional(), personId: null }))
          : [];
      const top = 200_000 + rng.int(0, 400_000);
      [...winners, ...losers].forEach((x, i) => {
        out.push({
          electionId: e.id,
          districtId: d.id,
          kind: d.kind,
          name: x.name,
          party: rng.pick(parties),
          status: national ? null : rng.pick(statuses),
          // 比例代表の最初の1人は、特定枠（名前の得票数がない）の例
          votes: national && full && i === 0 ? null : Math.round(top * 0.85 ** i) + 1_000,
          elected: i < winners.length,
          dualCandidacy: false,
          personId: x.personId,
          sourceId: ctx.sourceId,
        });
      });
    }
  });
  return out;
}

export interface SampleCandidates {
  candidateResults: CandidateResult[];
  /** 廃止された区（架空） */
  abolished: District[];
}

export function sampleCandidateResults(
  rng: Rng,
  ctx: {
    /** 衆議院の総選挙（古い順） */
    elections: { id: string }[];
    sourceId: string;
    /** 衆議院のいまの選挙区 */
    districts: District[];
    memberships: Membership[];
    people: Person[];
    parties: Party[];
    partyMemberships: PartyMembership[];
  },
): SampleCandidates {
  const personById = new Map(ctx.people.map((p) => [p.id, p]));
  const partyName = (m: Membership) => {
    const id =
      ctx.partyMemberships.find((pm) => pm.personId === m.personId && pm.to === null)?.partyId ??
      null;
    return ctx.parties.find((p) => p.id === id)?.name ?? "（無所属）";
  };
  const otherParties = [...ctx.parties.map((p) => p.name), "（無所属）"];
  const statuses = ["new", "incumbent", "former"] as const;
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
  const singles = ctx.districts.filter((d) => d.kind === "single-member");
  const blocks = ctx.districts.filter((d) => d.kind === "pr-block");

  // 廃止された区（架空）：最初の小選挙区と同じ都道府県の、いまない番号
  const first = singles[0] as District;
  const lastNumber = Math.max(
    ...singles.filter((d) => d.prefCodes[0] === first.prefCodes[0]).map((d) => d.number ?? 0),
  );
  const prefix = first.name.replace(/第\d+区$/, "");
  const abolished: District = {
    id: `shugiin-${first.prefCodes[0]}-${lastNumber + 1}`,
    chamberId: first.chamberId,
    slug: first.slug.replace(/-\d+$/, `-${lastNumber + 1}`),
    kind: "single-member",
    name: `${prefix}第${lastNumber + 1}区`,
    prefCodes: [...first.prefCodes],
    number: lastNumber + 1,
    parentId: first.parentId,
    seats: { value: 1, sourceId: ctx.sourceId },
    municipalities: {
      value: null,
      sourceId: ctx.sourceId,
      note: "いまの区割りにない区。区域は載せていない",
    },
    validFrom: null,
    validTo: null,
    abolished: true,
  };

  const out: CandidateResult[] = [];
  ctx.elections.forEach((election, ei) => {
    const latest = ei === ctx.elections.length - 1;
    const base = (districtId: string, kind: CandidateResult["kind"]) => ({
      electionId: election.id,
      districtId,
      kind,
      sourceId: ctx.sourceId,
    });
    const members = ctx.memberships.filter(
      (m) => m.electionId === ctx.elections.at(-1)?.id && m.to === null,
    );
    const districtsNow = [...singles, ...(ei < 2 ? [abolished] : [])];
    // 比例復活：直近の回は比例復活の議員、過去の回は架空の落選者の一部
    const revivalIn = new Map<string, { name: string; party: string; m: Membership | null }[]>();
    if (latest)
      for (const m of members.filter((x) => x.electedVia.value === "pr-revival")) {
        const inBlock = singles.filter((d) => d.parentId === m.districtId.value);
        if (inBlock.length === 0) continue;
        const d = rng.pick(inBlock);
        revivalIn.set(d.id, [
          ...(revivalIn.get(d.id) ?? []),
          { name: personById.get(m.personId)?.name.value ?? m.personId, party: partyName(m), m },
        ]);
      }
    const prRevivals: { name: string; party: string; districtId: string; blockId: string }[] = [];
    // 比例代表のブロックの中で、当選人の名前が重ならないようにする
    const blockNames = new Map<string, Set<string>>();
    const blockUsed = (id: string) => {
      const set = blockNames.get(id) ?? new Set<string>();
      blockNames.set(id, set);
      return set;
    };
    for (const d of districtsNow) {
      const used = new Set<string>();
      const member = members.find((m) => m.districtId.value === d.id);
      // 過去の回の当選人の一部は、いまのその区の議員
      const winnerMember = latest || (member && rng.chance(0.4)) ? member : undefined;
      const winnerName = winnerMember
        ? (personById.get(winnerMember.personId)?.name.value ?? null)
        : null;
      const top = 60_000 + rng.int(0, 90_000);
      const name = winnerName ?? fictional(used);
      used.add(name);
      out.push({
        ...base(d.id, "single-member"),
        name,
        party: winnerMember ? partyName(winnerMember) : rng.pick(otherParties),
        status: rng.pick(statuses),
        votes: top,
        elected: true,
        dualCandidacy: rng.chance(0.7),
        personId: winnerMember?.personId ?? null,
      });
      const losers: { name: string; party: string; m: Membership | null; revived: boolean }[] = [
        ...(revivalIn.get(d.id) ?? []).map((x) => ({ ...x, revived: true })),
        ...Array.from({ length: rng.int(1, 3) }, () => {
          const n = fictional(used);
          const revived =
            !latest && d.parentId !== null && !blockUsed(d.parentId).has(n) && rng.chance(0.15);
          if (revived && d.parentId) blockUsed(d.parentId).add(n);
          return { name: n, party: rng.pick(otherParties), m: null, revived };
        }),
      ];
      for (const l of losers) {
        used.add(l.name);
        if (l.revived && d.parentId)
          prRevivals.push({ name: l.name, party: l.party, districtId: d.id, blockId: d.parentId });
        out.push({
          ...base(d.id, "single-member"),
          name: l.name,
          party: l.party,
          status: rng.pick(statuses),
          votes: Math.round(top * (0.1 + rng.next() * 0.8)),
          elected: false,
          dualCandidacy: l.revived || rng.chance(0.4),
          ...(l.revived ? { prWinner: true as const } : {}),
          personId: l.m?.personId ?? null,
        });
      }
    }
    for (const d of blocks) {
      if (latest) {
        for (const m of members.filter((x) => x.districtId.value === d.id)) {
          const name = personById.get(m.personId)?.name.value ?? m.personId;
          const revival = m.electedVia.value === "pr-revival";
          const lost = revival
            ? [...revivalIn].find(([, xs]) => xs.some((x) => x.m === m))?.[0]
            : undefined;
          out.push({
            ...base(d.id, "pr-block"),
            name,
            party: partyName(m),
            status: null,
            votes: null,
            elected: true,
            dualCandidacy: revival,
            ...(lost ? { lostInDistrictId: lost } : {}),
            personId: m.personId,
          });
        }
        continue;
      }
      // 過去の回：比例復活の当選人と、架空の当選人（ブロックの定数まで）
      const revived = prRevivals.filter((r) => r.blockId === d.id);
      for (const r of revived) {
        out.push({
          ...base(d.id, "pr-block"),
          name: r.name,
          party: r.party,
          status: null,
          votes: null,
          elected: true,
          dualCandidacy: true,
          lostInDistrictId: r.districtId,
          personId: null,
        });
      }
      const used = blockUsed(d.id);
      for (let i = revived.length; i < (d.seats.value ?? 0); i++)
        out.push({
          ...base(d.id, "pr-block"),
          name: fictional(used),
          party: rng.pick(otherParties),
          status: null,
          votes: null,
          elected: true,
          dualCandidacy: false,
          personId: null,
        });
    }
  });
  return { candidateResults: out, abolished: [abolished] };
}
