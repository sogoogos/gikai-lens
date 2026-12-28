/**
 * サンプルデータ（架空）の選挙と、党派別の結果。
 * 党派は「A党」などの架空の名前、日付・人数・得票数もすべて架空。
 */
import type { Election, ElectionPartyResult, ElectionTurnout } from "@gikai-lens/schema";
import type { Rng } from "./rng.ts";

type SeatPlan = Record<string, [district: number, pr: number]>;
interface ElectionPlan {
  date: string;
  seats: SeatPlan;
  /** 得票だけの党派（当選者なし）。elected: null は当選人数の表に名前がない */
  votesOnly?: { party: string; kinds: ("district" | "pr")[]; elected: "zero" | null }[];
  /** 同時に行われた補欠選挙の当選者（外数）：[党派, 区分] */
  concurrent?: [string, "district" | "pr"][];
}

/** 衆議院（小選挙区289・比例代表176） */
const SHUGIIN: ElectionPlan[] = [
  {
    date: "2013-05-19",
    seats: {
      A党: [150, 60],
      B党: [90, 56],
      C党: [10, 25],
      D党: [8, 15],
      E党: [5, 10],
      H党: [6, 10],
      無所属: [20, 0],
    },
    votesOnly: [{ party: "諸派", kinds: ["district", "pr"], elected: "zero" }],
  },
  {
    date: "2016-10-09",
    seats: {
      A党: [170, 62],
      B党: [70, 48],
      C党: [12, 24],
      D党: [9, 16],
      E党: [6, 12],
      H党: [4, 8],
      F党: [0, 6],
      無所属: [18, 0],
    },
    votesOnly: [{ party: "諸派", kinds: ["district"], elected: "zero" }],
  },
  {
    date: "2019-11-24",
    seats: {
      A党: [160, 64],
      B党: [80, 46],
      C党: [14, 24],
      D党: [10, 16],
      E党: [6, 12],
      F党: [3, 8],
      G党: [0, 6],
      無所属: [16, 0],
    },
    votesOnly: [{ party: "諸派", kinds: ["district"], elected: "zero" }],
  },
  {
    date: "2022-06-26",
    seats: {
      A党: [150, 62],
      B党: [85, 45],
      C党: [15, 24],
      D党: [12, 17],
      E党: [8, 12],
      F党: [4, 9],
      G党: [1, 7],
      無所属: [14, 0],
    },
    votesOnly: [{ party: "諸派", kinds: ["district"], elected: "zero" }],
  },
  {
    date: "2025-03-16",
    seats: {
      A党: [128, 50],
      B党: [70, 38],
      C党: [20, 30],
      D党: [14, 24],
      E党: [10, 18],
      F党: [6, 10],
      G党: [2, 6],
      無所属: [39, 0],
    },
    votesOnly: [
      { party: "諸派", kinds: ["district"], elected: "zero" },
      { party: "I党", kinds: ["pr"], elected: null },
    ],
  },
];

/** 参議院（半数改選：選挙区74・比例代表50） */
const SANGIIN: ElectionPlan[] = [
  {
    date: "2014-07-06",
    seats: {
      A党: [40, 20],
      B党: [18, 13],
      C党: [6, 7],
      D党: [3, 5],
      E党: [0, 2],
      H党: [2, 3],
      無所属: [5, 0],
    },
  },
  {
    date: "2017-07-02",
    seats: {
      A党: [36, 19],
      B党: [22, 13],
      C党: [5, 7],
      D党: [4, 5],
      E党: [1, 3],
      F党: [0, 2],
      H党: [1, 1],
      無所属: [5, 0],
    },
    votesOnly: [{ party: "諸派", kinds: ["district", "pr"], elected: "zero" }],
  },
  {
    date: "2020-07-05",
    seats: {
      A党: [38, 19],
      B党: [20, 12],
      C党: [6, 7],
      D党: [4, 5],
      E党: [1, 4],
      F党: [1, 3],
      無所属: [4, 0],
    },
    votesOnly: [{ party: "諸派", kinds: ["district"], elected: "zero" }],
  },
  {
    date: "2023-07-09",
    seats: {
      A党: [36, 19],
      B党: [20, 12],
      C党: [7, 7],
      D党: [5, 5],
      E党: [2, 4],
      F党: [1, 3],
      無所属: [3, 0],
    },
    votesOnly: [{ party: "諸派", kinds: ["district"], elected: "zero" }],
  },
  {
    date: "2026-07-12",
    seats: {
      A党: [34, 18],
      B党: [18, 13],
      C党: [8, 7],
      D党: [6, 5],
      E党: [3, 4],
      F党: [1, 3],
      無所属: [4, 0],
    },
    votesOnly: [{ party: "諸派", kinds: ["district"], elected: "zero" }],
    concurrent: [["A党", "district"]],
  },
];

const CHAMBERS = {
  shugiin: {
    chamberId: "kokkai-shugiin",
    plans: SHUGIIN,
    kind: "general" as const,
    name: (n: number) => `サンプル総選挙（架空・第${n}回）`,
    id: (n: number) => `shugiin-sample-general-${n}`,
    kinds: { district: "single-member", pr: "pr-block" } as const,
    totals: { district: 289, pr: 176 },
    /** 1議席あたりの得票数の目安（架空） */
    unit: { district: 190_000, pr: 310_000 },
  },
  sangiin: {
    chamberId: "kokkai-sangiin",
    plans: SANGIIN,
    kind: "regular" as const,
    name: (n: number) => `サンプル通常選挙（架空・第${n}回）`,
    id: (n: number) => `sangiin-sample-regular-${n}`,
    kinds: { district: "councillor-prefectural", pr: "councillor-national-pr" } as const,
    totals: { district: 74, pr: 50 },
    unit: { district: 700_000, pr: 1_000_000 },
  },
};
type ChamberKey = keyof typeof CHAMBERS;

/** 回の番号（1から）の選挙 ID */
export const sampleElectionId = (chamber: ChamberKey, n: number) => CHAMBERS[chamber].id(n);
/** 回の番号（1から）の選挙の日 */
export function sampleElectionDate(chamber: ChamberKey, n: number): string {
  const plan = CHAMBERS[chamber].plans[n - 1];
  if (!plan) throw new Error(`${chamber} 第${n}回の選挙はない`);
  return plan.date;
}
export const sampleElectionCount = (chamber: ChamberKey) => CHAMBERS[chamber].plans.length;

export function sampleElections(sourceId: string): Election[] {
  return (Object.keys(CHAMBERS) as ChamberKey[]).flatMap((key) => {
    const c = CHAMBERS[key];
    return c.plans.map((plan, i) => ({
      id: c.id(i + 1),
      chamberId: c.chamberId,
      slug: String(i + 1),
      name: c.name(i + 1),
      date: plan.date,
      kind: c.kind,
      sourceId,
    }));
  });
}

const sexCounts = (male: number, female: number) => ({
  male,
  female,
  total: male + female,
});

/** n人の当選者を、新・前・元と男女に架空に振り分ける */
function splitElected(rng: Rng, n: number, femaleRate: number) {
  const c = { new: [0, 0], incumbent: [0, 0], former: [0, 0] } as Record<
    "new" | "incumbent" | "former",
    [number, number]
  >;
  for (let i = 0; i < n; i++) {
    const cat = (["new", "incumbent", "former"] as const)[rng.weighted([22, 70, 8])] ?? "new";
    c[cat][rng.chance(femaleRate) ? 1 : 0]++;
  }
  const [nm, nf] = c.new;
  const [im, iff] = c.incumbent;
  const [fm, ff] = c.former;
  return {
    new: sexCounts(nm, nf),
    incumbent: sexCounts(im, iff),
    former: sexCounts(fm, ff),
    total: sexCounts(nm + im + fm, nf + iff + ff),
  };
}

const ZERO = {
  new: sexCounts(0, 0),
  incumbent: sexCounts(0, 0),
  former: sexCounts(0, 0),
  total: sexCounts(0, 0),
};

export function sampleElectionResults(rng: Rng, sourceId: string): ElectionPartyResult[] {
  const out: ElectionPartyResult[] = [];
  for (const key of Object.keys(CHAMBERS) as ChamberKey[]) {
    const c = CHAMBERS[key];
    c.plans.forEach((plan, i) => {
      const electionId = c.id(i + 1);
      // 回を追うごとに女性の当選者が少しずつ増える（架空）
      const femaleRate = 0.12 + i * 0.03;
      for (const side of ["district", "pr"] as const) {
        const sum = Object.values(plan.seats).reduce((acc, s) => acc + s[side === "pr" ? 1 : 0], 0);
        if (sum !== c.totals[side]) {
          throw new Error(
            `${electionId} ${side}: 当選者の合計 ${sum} が ${c.totals[side]} と合わない`,
          );
        }
      }
      const votes = (side: "district" | "pr", seats: number, scale = 1) => {
        const v = c.unit[side] * (seats + 2) * (0.85 + rng.next() * 0.3) * scale;
        // 選挙区の得票数には按分による小数がつくことがある
        return side === "district" ? Math.round(v * 1000) / 1000 : Math.round(v);
      };
      for (const [party, [district, pr]] of Object.entries(plan.seats)) {
        for (const side of ["district", "pr"] as const) {
          const n = side === "district" ? district : pr;
          // 無所属は比例代表に名簿を出さない
          if (party === "無所属" && side === "pr") continue;
          const elected = splitElected(rng, n, femaleRate);
          const concurrent = plan.concurrent?.some(([p, s]) => p === party && s === side);
          out.push({
            electionId,
            party,
            kind: c.kinds[side],
            elected: {
              value: concurrent
                ? { ...elected, concurrentByElection: splitElected(rng, 1, femaleRate) }
                : elected,
              sourceId,
            },
            votes: { value: votes(side, n), sourceId },
          });
        }
      }
      for (const v of plan.votesOnly ?? []) {
        for (const side of v.kinds) {
          out.push({
            electionId,
            party: v.party,
            kind: c.kinds[side],
            elected:
              v.elected === null
                ? { value: null, sourceId, note: "当選人数の表にこの名前がない" }
                : { value: ZERO, sourceId },
            votes: { value: votes(side, 0, 0.3), sourceId },
          });
        }
      }
    });
  }
  return out;
}

/**
 * 有権者数・投票者数（架空）。県ごとの数は適当に決める。
 * 表のない回の見え方を確かめられるように、衆議院のいちばん古い回は入れない
 */
export function sampleElectionTurnout(
  rng: Rng,
  prefCodes: readonly string[],
  sourceId: string,
): ElectionTurnout[] {
  return (Object.keys(CHAMBERS) as ChamberKey[]).flatMap((key) => {
    const c = CHAMBERS[key];
    return c.plans.flatMap((_, i) => {
      if (key === "shugiin" && i === 0) return [];
      const base = 0.5 + rng.next() * 0.15;
      const prefectures = prefCodes.map((prefCode) => {
        const electors = 800_000 + Math.floor(rng.next() * 6_000_000);
        const voters = Math.floor(electors * (base + (rng.next() - 0.5) * 0.12));
        return { prefCode, counts: { electors, voters } };
      });
      const sum = (k: "electors" | "voters") => prefectures.reduce((n, p) => n + p.counts[k], 0);
      return [
        {
          electionId: c.id(i + 1),
          kind: c.kinds.district,
          national: { electors: sum("electors"), voters: sum("voters") },
          prefectures,
          sourceId,
        },
      ];
    });
  });
}
