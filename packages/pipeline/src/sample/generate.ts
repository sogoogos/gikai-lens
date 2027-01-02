/**
 * 架空のサンプルデータを生成する。実在の議員・政党・地名・金額は一切含めない。
 * - 姓は「架空」「見本」など実在しない語、県は「A県」〜「L県」、市町村は「A1市」など
 * - 郵便番号は実在しない「000」で始まる番号だけを使う
 * - 出典は example.com（例示用の予約ドメイン）を指す
 */
import {
  apportion,
  hasElectorCount,
  partyListedNote,
  partyListName,
  personSlug,
  recordFundsPublication,
} from "@gikai-lens/core";
import {
  type Assembly,
  type CabinetHistory,
  type CabinetPost,
  type CareerEntry,
  type Chamber,
  type Change,
  type ChangeSource,
  type Committee,
  type Dataset,
  type District,
  type Election,
  type Electors,
  type Faction,
  type KokkaiWords,
  type Membership,
  type Party,
  type PartyMembership,
  type PartySubsidies,
  type PastElections,
  type Person,
  POPULATION_TOP_AGE,
  type Population,
  type PostalArea,
  type Prefecture,
  type Role,
  SCHEMA_VERSION,
  type SelfReportedTag,
  type Source,
  type SpeechStats,
  SUBSIDY_ITEMS,
  type SubsidyItem,
  WORD_FIELDS,
} from "@gikai-lens/schema";
import { recordedCandidateResults } from "../normalize/candidates.ts";
import { kokkaiLenses } from "../normalize/lenses.ts";
import { sampleCandidateResults, sampleSangiinCandidateResults } from "./candidates.ts";
import { sampleElectedIn } from "./elected-in.ts";
import {
  sampleElectionCount,
  sampleElectionDate,
  sampleElectionId,
  sampleElectionResults,
  sampleElections,
  sampleElectionTurnout,
} from "./elections.ts";
import { SAMPLE_FUNDS_YEAR, sampleFunds, sampleRelatedFunds } from "./funds.ts";
import {
  COMPANIES,
  FACULTIES,
  GIVEN_FEMALE,
  GIVEN_MALE,
  MINISTRIES,
  SURNAMES,
  TAG_POOL,
  TOWN_NAMES,
  UNIVERSITIES,
} from "./names.ts";
import { Rng } from "./rng.ts";

/** サンプルデータの基準日（＝取得日・年齢の基準日） */
export const SAMPLE_DATE = "2026-12-01";
const SEED = 20261205;

/** 内閣の役職の見本（架空）。組織図のページで、府省庁の決まらない役職・兼任・副大臣の見え方を確かめられるようにする */
const SAMPLE_CABINET = [
  "国務大臣",
  "内閣総理大臣",
  "総務大臣、内閣府特命担当大臣（架空の担当）",
  "デジタル副大臣、兼内閣府副大臣",
];
const SRC = {
  structure: "src-sample-structure",
  prefectures: "src-sample-prefectures",
  parties: "src-sample-parties",
  partyLists: "src-sample-party-lists",
  elections: "src-sample-elections",
  electionResults: "src-sample-election-results",
  turnout: "src-sample-election-turnout",
  population: "src-sample-population",
  electors: "src-sample-electors",
  pastElections: "src-sample-past-elections",
  kokkaiWords: "src-sample-words",
  partySubsidies: "src-sample-party-subsidies",
  partySubsidiesBreakdown: "src-sample-party-subsidies-breakdown",
  candidates: "src-sample-candidates",
  districts: "src-sample-districts",
  members: "src-sample-members",
  profiles: "src-sample-profiles",
  relatives: "src-sample-relatives",
  roles: "src-sample-roles",
  cabinets: "src-sample-cabinets",
  cabinetSpeeches: "src-sample-cabinet-speeches",
  postal: "src-sample-postal",
  speeches: "src-sample-speeches",
  fundOrgs: "src-sample-fund-orgs",
  fundReports: "src-sample-fund-reports",
  fundPublication: "src-sample-fund-publication",
} as const;

const SOURCE_TITLES: Record<keyof typeof SRC, string> = {
  structure: "議会の構成・定数",
  prefectures: "都道府県",
  parties: "政党（名前・代表者・公式サイト）",
  partyLists: "政党の所属国会議員の一覧",
  elections: "選挙",
  electionResults: "選挙 速報結果：党派別の結果（当選人数・得票数）",
  population: "人口（年齢・男女別）",
  electors: "選挙区ごとの有権者の数",
  pastElections: "古い総選挙の党派別の当選者数",
  kokkaiWords: "会議録に出た言葉",
  partySubsidies: "政党交付金の概要",
  partySubsidiesBreakdown: "政党交付金による支出の内訳",
  turnout: "選挙 速報結果：都道府県別の有権者数・投票者数",
  candidates:
    "選挙 速報結果：候補者ごとの結果（届出の名前・党派・得票数・当落・新前元・重複立候補）",
  districts: "選挙区・区割り",
  members: "議員一覧（会派・選挙区・当選回数）",
  profiles: "議員の経歴・生年月日・性別",
  relatives: "親族の公職経験",
  roles: "役職・委員会",
  cabinets: "歴代内閣の名簿",
  cabinetSpeeches: "会議録の発言者の肩書き",
  postal: "郵便番号と選挙区の対応",
  speeches: "国会での発言件数（会議録）",
  fundOrgs: "政治団体名簿（令和8年3月31日時点の議員の資金管理団体）",
  fundReports: "政治資金収支報告書",
  fundPublication: "政治資金収支報告書の定期公表の一覧",
};

const s = <T>(value: T | null, key: keyof typeof SRC) => ({ value, sourceId: SRC[key] });

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"] as const;
/** 県ごとの小選挙区の数（合計289） */
const SMD_PER_PREF = [40, 34, 30, 28, 26, 24, 22, 20, 19, 17, 15, 14] as const;
/** 比例ブロック：2県ずつ */
const BLOCKS = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [8, 9],
  [10, 11],
] as const;

/** 在職中の議員が当選した選挙：衆院は最後の総選挙、参院は最後の2回の通常選挙 */
const SHUGIIN_LAST = sampleElectionCount("shugiin");
const SANGIIN_LAST = sampleElectionCount("sangiin");
const DISTRICTS_VALID_FROM = "2025-01-01";

type FactionPlan = { key: string; size: number };
const SHUGIIN_FACTIONS: FactionPlan[] = [
  { key: "a", size: 180 },
  { key: "b", size: 120 },
  { key: "c", size: 52 },
  { key: "d", size: 40 },
  { key: "e", size: 30 },
  { key: "f", size: 18 },
  { key: "g", size: 10 },
  { key: "independent", size: 12 },
];
const SANGIIN_FACTIONS: FactionPlan[] = [
  { key: "a", size: 100 },
  { key: "b", size: 60 },
  { key: "c", size: 30 },
  { key: "d", size: 22 },
  { key: "e", size: 15 },
  { key: "f", size: 8 },
  { key: "independent", size: 10 },
];

type Muni = { code: string; name: string; prefCode: string; smdIds: string[] };

type Seat = {
  districtId: string;
  pr: boolean;
  electionId: string;
  electionDate: string;
  prefIndex: number | null;
};

export function generateSampleDataset(): Dataset {
  const rng = new Rng(SEED);

  // ---- 出典 ----
  const sources: Source[] = (Object.keys(SRC) as (keyof typeof SRC)[]).map((k) => ({
    id: SRC[k],
    url: `https://example.com/gikai-lens-sample/${k}`,
    title: `サンプルデータ（架空）：${SOURCE_TITLES[k]}`,
    publisher: "議会レンズ（サンプル）",
    retrievedAt: SAMPLE_DATE,
    licenseId: "sample",
  }));

  // ---- 議会・院 ----
  const assemblies: Assembly[] = [
    { id: "kokkai", kind: "national", name: "国会", localGovCode: null, urlBase: "/kokkai" },
  ];
  const chambers: Chamber[] = [
    {
      id: "kokkai-shugiin",
      assemblyId: "kokkai",
      slug: "shugiin",
      name: "衆議院",
      shortName: "衆院",
      termYears: 4,
      seatCounts: [
        s(
          {
            from: DISTRICTS_VALID_FROM,
            to: null,
            total: 465,
            breakdown: [
              { kind: "single-member" as const, count: 289 },
              { kind: "pr-block" as const, count: 176 },
            ],
          },
          "structure",
        ),
      ],
    },
    {
      id: "kokkai-sangiin",
      assemblyId: "kokkai",
      slug: "sangiin",
      name: "参議院",
      shortName: "参院",
      termYears: 6,
      seatCounts: [
        s(
          {
            from: DISTRICTS_VALID_FROM,
            to: null,
            total: 248,
            breakdown: [
              { kind: "councillor-prefectural" as const, count: 148 },
              { kind: "councillor-national-pr" as const, count: 100 },
            ],
          },
          "structure",
        ),
      ],
    },
  ];

  // ---- 都道府県（架空） ----
  const prefectures: Prefecture[] = LETTERS.map((l, i) => ({
    code: String(i + 1).padStart(2, "0"),
    name: `${l}県`,
    sourceId: SRC.prefectures,
  }));
  const prefCode = (i: number) => String(i + 1).padStart(2, "0");
  const prefName = (i: number) => `${LETTERS[i]}県`;

  // ---- 政党・会派 ----
  const partyKeys = ["a", "b", "c", "d", "e", "f", "g"] as const;
  // 代表者は議員を作ったあとで決める（いったん「データなし」で作る）
  const parties: Party[] = partyKeys.map((k, i) => ({
    id: `party-${k}`,
    slug: `party-${k}`,
    name: `${k.toUpperCase()}党`,
    shortName: `${k.toUpperCase()}党`,
    colorToken: `c${i + 1}` as Party["colorToken"],
    officialUrl: s(`https://example.com/gikai-lens-sample/party-${k}`, "parties"),
    leader: s<Party["leader"]["value"]>(null, "parties"),
    memberListSourceIds: [SRC.partyLists],
    // 最後の1党は、運営者が一覧を見て登録した党（決定事項44）の見本
    ...(i === partyKeys.length - 1 ? { listByHand: true as const } : {}),
  }));

  const makeFactions = (chamberId: string, short: string, plan: FactionPlan[]): Faction[] =>
    plan.map(({ key }, i) => {
      const ind = key === "independent";
      const L = key.toUpperCase();
      const isB = key === "b" && short === "shugiin";
      return {
        id: `${short}-${key}`,
        chamberId,
        slug: key,
        name: ind ? "無所属" : isB ? "B党・無所属クラブ" : `${L}党`,
        shortName: ind ? "無所属" : isB ? "B党・無ク" : `${L}党`,
        partyIds: ind ? [] : [`party-${key}`],
        colorToken: ind ? "neutral" : (`c${i + 1}` as Faction["colorToken"]),
        validFrom: DISTRICTS_VALID_FROM,
        validTo: null,
      };
    });
  const factions = [
    ...makeFactions("kokkai-shugiin", "shugiin", SHUGIIN_FACTIONS),
    ...makeFactions("kokkai-sangiin", "sangiin", SANGIIN_FACTIONS),
  ];

  // ---- 選挙 ----
  const elections: Election[] = sampleElections(SRC.elections);

  // ---- 市区町村と衆院の選挙区 ----
  const munis: Muni[] = [];
  const districts: District[] = [];
  const blockOfPref = new Map<number, string>();
  const prSeats = apportion(
    176,
    BLOCKS.map(([a, b]) => (SMD_PER_PREF[a] ?? 0) + (SMD_PER_PREF[b] ?? 0)),
  );
  BLOCKS.forEach(([a, b], i) => {
    const id = `shugiin-block-${i + 1}`;
    blockOfPref.set(a, id);
    blockOfPref.set(b, id);
    districts.push({
      id,
      chamberId: "kokkai-shugiin",
      slug: `block-${i + 1}`,
      kind: "pr-block",
      name: `第${i + 1}ブロック`,
      prefCodes: [prefCode(a), prefCode(b)],
      number: null,
      parentId: null,
      seats: s(prSeats[i] ?? 0, "districts"),
      municipalities: {
        ...s([], "districts"),
        note: `${prefName(a)}・${prefName(b)}の全域`,
      },
      validFrom: DISTRICTS_VALID_FROM,
      validTo: null,
    });
  });

  SMD_PER_PREF.forEach((count, pi) => {
    const L = LETTERS[pi] ?? "?";
    let k = 0;
    const newMuni = (smdIds: string[]): Muni => {
      k++;
      const suffix = k % 3 === 0 ? "町" : "市";
      const m = {
        code: `${prefCode(pi)}9${String(k).padStart(2, "0")}`,
        name: `${L}${k}${suffix}`,
        prefCode: prefCode(pi),
        smdIds,
      };
      munis.push(m);
      return m;
    };
    let shared: Muni | null = null;
    for (let n = 1; n <= count; n++) {
      const id = `shugiin-${prefCode(pi)}-${n}`;
      const own: Muni[] = [];
      const ownCount = rng.chance(0.4) ? 2 : 1;
      for (let j = 0; j < ownCount; j++) own.push(newMuni([id]));
      const list = own.map((m) => ({ code: m.code, name: m.name, partial: false }));
      if (shared) {
        shared.smdIds.push(id);
        list.push({ code: shared.code, name: shared.name, partial: true });
        shared = null;
      }
      // 6区ごとに、次の区と分け合う市町村を作る（郵便番号で「候補が複数」になる例）
      if (n % 6 === 0 && n < count) {
        shared = newMuni([id]);
        list.push({ code: shared.code, name: shared.name, partial: true });
      }
      districts.push({
        id,
        chamberId: "kokkai-shugiin",
        slug: `${L.toLowerCase()}-${n}`,
        kind: "single-member",
        name: `${L}県第${n}区`,
        prefCodes: [prefCode(pi)],
        number: n,
        parentId: blockOfPref.get(pi) ?? null,
        seats: s(1, "districts"),
        municipalities: s(list, "districts"),
        validFrom: DISTRICTS_VALID_FROM,
        validTo: null,
      });
    }
  });

  // ---- 参院の選挙区（K県・L県は合区） ----
  const sangiinGroups: number[][] = [[0], [1], [2], [3], [4], [5], [6], [7], [8], [9], [10, 11]];
  const halfSeats = apportion(
    74,
    sangiinGroups.map((g) => g.reduce((acc, i) => acc + (SMD_PER_PREF[i] ?? 0), 0)),
  );
  const sangiinDistrictOfPref = new Map<number, string>();
  sangiinGroups.forEach((g, i) => {
    const merged = g.length > 1;
    const id = merged ? `sangiin-${g.map(prefCode).join("-")}` : `sangiin-${prefCode(g[0] ?? 0)}`;
    for (const pi of g) sangiinDistrictOfPref.set(pi, id);
    const names = g.map(prefName).join("・");
    districts.push({
      id,
      chamberId: "kokkai-sangiin",
      slug: g.map((pi) => (LETTERS[pi] ?? "").toLowerCase()).join("-"),
      kind: "councillor-prefectural",
      name: `${names}選挙区`,
      prefCodes: g.map(prefCode),
      number: null,
      parentId: null,
      seats: s((halfSeats[i] ?? 1) * 2, "districts"),
      municipalities: { ...s([], "districts"), note: `${names}の全域` },
      validFrom: DISTRICTS_VALID_FROM,
      validTo: null,
    });
  });
  districts.push({
    id: "sangiin-national",
    chamberId: "kokkai-sangiin",
    slug: "national",
    kind: "councillor-national-pr",
    name: "比例代表（全国）",
    prefCodes: [],
    number: null,
    parentId: null,
    seats: s(100, "districts"),
    municipalities: { ...s([], "districts"), note: "全国が1つの選挙区" },
    validFrom: DISTRICTS_VALID_FROM,
    validTo: null,
  });

  // ---- 郵便番号（000 で始まる架空の番号のみ） ----
  const areasByPref = new Map<string, PostalArea[]>();
  let postalSeq = 0;
  const nextPostal = () => `000${String(++postalSeq).padStart(4, "0")}`;
  for (const m of munis) {
    const pi = Number(m.prefCode) - 1;
    const common = [blockOfPref.get(pi), sangiinDistrictOfPref.get(pi)].filter(
      (x): x is string => typeof x === "string",
    );
    const areas = areasByPref.get(m.prefCode) ?? [];
    areasByPref.set(m.prefCode, areas);
    const base = { municipalityCode: m.code, municipalityName: m.name };
    if (m.smdIds.length === 1) {
      areas.push({
        postalCode: nextPostal(),
        ...base,
        townName: "",
        districtIds: [...m.smdIds, ...common],
      });
      if (rng.chance(0.5)) {
        const town = rng.pick(TOWN_NAMES);
        areas.push({
          postalCode: nextPostal(),
          ...base,
          townName: town,
          districtIds: [...m.smdIds, ...common],
        });
      }
    } else {
      // 町域で区が決まる住所と、決まらない住所（候補が複数）
      m.smdIds.forEach((d, i) => {
        areas.push({
          postalCode: nextPostal(),
          ...base,
          townName: TOWN_NAMES[i + 1] ?? `${i + 1}丁目`,
          districtIds: [d, ...common],
        });
      });
      areas.push({
        postalCode: nextPostal(),
        ...base,
        townName: "",
        districtIds: [...m.smdIds, ...common],
        ambiguity: ["unnamed-town"],
      });
    }
  }

  // ---- 人と在職 ----
  const maleCombos = rng.shuffle(SURNAMES.flatMap((sn) => GIVEN_MALE.map((g) => [sn, g] as const)));
  const femaleCombos = rng.shuffle(
    SURNAMES.flatMap((sn) => GIVEN_FEMALE.map((g) => [sn, g] as const)),
  );
  const people: Person[] = [];
  /** 女性の議員（会派の女性議員数＝院の公表する集計、を作るのに使う） */
  const womenIds = new Set<string>();
  const unconfirmedIn = new Set<string>();
  const memberships: Membership[] = [];
  // 政党への所属（政党の一覧による。決定事項33）。会派の所属とは別に持つ。
  // 始まり・終わりは一覧で確かめた日なので、実データと同じ形の注記をつける
  const partyMemberships: PartyMembership[] = [];
  const listedNote = (partyId: string, ended: boolean) =>
    partyListedNote(partyListName(parties.find((x) => x.id === partyId)?.name ?? partyId), ended);
  let personSeq = 0;

  const makeMember = (opts: {
    chamber: Chamber;
    seat: Seat;
    factionKey: string;
    chamberShort: string;
  }) => {
    const { chamber, seat, factionKey, chamberShort } = opts;
    const id = `m${++personSeq}`;
    const female = rng.chance(0.18);
    const combo = (female ? femaleCombos : maleCombos).pop();
    if (!combo) throw new Error("名前が足りない");
    const [[sn, snKana], [gn, gnKana]] = combo;
    const name = `${sn} ${gn}`;
    const kana = `${snKana} ${gnKana}`;

    const termWeights =
      chamberShort === "sh"
        ? [22, 18, 15, 12, 9, 7, 5, 4, 3, 2, 2, 1]
        : [25, 20, 16, 12, 9, 7, 5, 3, 2, 1];
    const times = rng.weighted(termWeights) + 1;
    const minAge = chamberShort === "sh" ? 25 : 30;
    const electionYear = Number(seat.electionDate.slice(0, 4));
    const ageAtElection = Math.max(
      minAge + 1,
      32 + times * (chamberShort === "sh" ? 3 : 4) + rng.int(0, 22),
    );
    const by = electionYear - ageAtElection;
    const month = rng.int(1, 12);
    const day = rng.int(1, 28);
    const birthRoll = rng.next();
    const birthDate =
      birthRoll < 0.02
        ? null
        : birthRoll < 0.06
          ? String(by)
          : `${by}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    // 経歴
    const career: CareerEntry[] = [];
    career.push({
      start: `${by + 22}-03`,
      end: null,
      text: `${rng.pick(UNIVERSITIES)} ${rng.pick(FACULTIES)} 卒業`,
      category: "education",
    });
    const pathRoll = rng.weighted([15, 35, 6, 5, 14, 6, 19]);
    const firstElected =
      electionYear - (times - 1) * (chamberShort === "sh" ? 3 : 6) - rng.int(0, 1);
    const jobEnd = Math.max(by + 26, Math.min(firstElected - 1, by + 22 + rng.int(6, 20)));
    const ministries: string[] = [];
    let legal = false;
    const pref = prefName(seat.prefIndex ?? rng.int(0, 11));
    switch (pathRoll) {
      case 0: {
        const ministry = rng.pick(MINISTRIES);
        ministries.push(ministry);
        career.push({
          start: `${by + 22}-04`,
          end: `${jobEnd}`,
          text: `${ministry} 入省`,
          category: "central-government",
        });
        break;
      }
      case 1:
        career.push({
          start: `${by + 22}-04`,
          end: `${jobEnd}`,
          text: `${rng.pick(COMPANIES)} 入社`,
          category: "private-sector",
        });
        break;
      case 2:
        legal = true;
        career.push({
          start: `${by + 25}`,
          end: null,
          text: "弁護士登録（架空法律事務所）",
          category: "legal",
        });
        break;
      case 3:
        career.push({
          start: `${by + 22}-04`,
          end: `${jobEnd}`,
          text: "架空新聞社 記者",
          category: "media",
        });
        break;
      case 4:
        career.push({
          start: `${by + 23}`,
          end: `${jobEnd}`,
          text: "議員秘書",
          category: "political-staff",
        });
        break;
      case 5:
        career.push({
          start: `${by + 22}-04`,
          end: `${jobEnd}`,
          text: `${pref}庁 入庁`,
          category: "local-government",
        });
        break;
      default:
        career.push({
          start: `${Math.max(by + 27, firstElected - 8)}`,
          end: `${firstElected - 1}`,
          text: `${pref}議会議員（${rng.int(1, 3)}期）`,
          category: "local-assembly",
        });
    }
    career.push({
      start: `${firstElected}`,
      end: null,
      text: `${chamber.name}議員 初当選`,
      category: "national-assembly",
    });

    // 世襲の判定材料（架空の親族）
    const hereditaryRoll = rng.next();
    const hereditary =
      hereditaryRoll < 0.03
        ? null
        : hereditaryRoll < 0.23
          ? {
              hasRelative: true,
              relatives: [
                rng.pick([
                  {
                    relation: "父",
                    degree: 1,
                    name: `${sn} ${rng.pick(GIVEN_MALE)[0]}`,
                    offices: ["衆議院議員"],
                  },
                  {
                    relation: "祖父",
                    degree: 2,
                    name: `${sn} ${rng.pick(GIVEN_MALE)[0]}`,
                    offices: ["衆議院議員", "国務大臣"],
                  },
                  {
                    relation: "母",
                    degree: 1,
                    name: `${sn} ${rng.pick(GIVEN_FEMALE)[0]}`,
                    offices: ["参議院議員"],
                  },
                  {
                    relation: "伯父",
                    degree: 3,
                    name: `${sn} ${rng.pick(GIVEN_MALE)[0]}`,
                    offices: [`${pref}知事`],
                  },
                  {
                    relation: "義父",
                    degree: 1,
                    name: `${rng.pick(SURNAMES)[0]} ${rng.pick(GIVEN_MALE)[0]}`,
                    offices: ["参議院議員"],
                  },
                ]),
              ],
            }
          : { hasRelative: false, relatives: [] };

    const exBureaucrat = rng.chance(0.02)
      ? null
      : { isExBureaucrat: ministries.length > 0, organizations: ministries };

    // 本人申告タグ
    const selfReportedTags: SelfReportedTag[] = [];
    if (rng.chance(0.12)) {
      const pool = legal ? ["元弁護士", ...TAG_POOL] : [...TAG_POOL];
      const tags = rng.shuffle(pool).slice(0, rng.int(1, 3));
      const reported = `2026-${String(rng.int(9, 11)).padStart(2, "0")}-${String(rng.int(1, 25)).padStart(2, "0")}`;
      const verified = `${reported.slice(0, 8)}${String(Number(reported.slice(8)) + rng.int(1, 3)).padStart(2, "0")}`;
      for (const text of tags) {
        selfReportedTags.push({
          text,
          reportedAt: reported,
          reporter: { office: `${name} 事務所` },
          verification: { method: "email", verifiedAt: verified },
        });
      }
    }

    // 実データと同じく「女性」だけを登録し、確かめられていない人は「データなし」にする（決定事項60）
    // 両院のC党に1人ずつ、確かめられていない女性議員を入れる（C党だけ、人数が公表数とそろわない）
    rng.chance(0.01); // 乱数の並びを変えないため
    const unconfirmed = female && factionKey === "c" && !unconfirmedIn.has(chamberShort);
    if (unconfirmed) unconfirmedIn.add(chamberShort);
    if (female) womenIds.add(id);
    people.push({
      id,
      slug: personSlug(id, kana),
      name: s(name, "members"),
      nameKana: s(kana, "members"),
      birthDate: s(birthDate, "profiles"),
      gender: {
        ...s(female && !unconfirmed ? ("female" as const) : null, "profiles"),
        note: female && !unconfirmed ? "本人の公表で確認" : "資料に記載がない",
      },
      career: career.map((c) => s(c, "profiles")),
      hereditary: s(hereditary, "relatives"),
      exBureaucrat: s(exBureaucrat, "profiles"),
      photo: null,
      selfReportedTags,
    });

    // 在職
    const ind = factionKey === "independent";
    const factionId = `${chamberShort === "sh" ? "shugiin" : "sangiin"}-${factionKey}`;
    const partyId = ind
      ? null
      : factionKey === "b" && rng.chance(0.15)
        ? null
        : `party-${factionKey}`;
    const affiliations: Membership["affiliations"] = [];
    if (rng.chance(0.03) && seat.electionDate < "2026-03-31") {
      // 会派を移った例
      const plan = chamberShort === "sh" ? SHUGIIN_FACTIONS : SANGIIN_FACTIONS;
      const other = rng.pick(plan.filter((p) => p.key !== factionKey && p.key !== "independent"));
      affiliations.push(
        s(
          {
            factionId: `${chamberShort === "sh" ? "shugiin" : "sangiin"}-${other.key}`,
            from: seat.electionDate,
            to: "2026-03-31",
          },
          "members",
        ),
      );
      affiliations.push(s({ factionId, from: "2026-04-01", to: null }, "members"));
      partyMemberships.push({
        personId: id,
        partyId: `party-${other.key}`,
        from: seat.electionDate,
        to: "2026-03-31",
        sourceId: SRC.partyLists,
        note: listedNote(`party-${other.key}`, true),
      });
      if (partyId)
        partyMemberships.push({
          personId: id,
          partyId,
          from: "2026-04-01",
          to: null,
          sourceId: SRC.partyLists,
          note: listedNote(partyId, false),
        });
    } else {
      affiliations.push(s({ factionId, from: seat.electionDate, to: null }, "members"));
      if (partyId)
        partyMemberships.push({
          personId: id,
          partyId,
          from: seat.electionDate,
          to: null,
          sourceId: SRC.partyLists,
          note: listedNote(partyId, false),
        });
    }
    const electedVia = seat.pr
      ? chamberShort === "sh" && rng.chance(0.3)
        ? ("pr-revival" as const)
        : ("pr" as const)
      : ("district" as const);
    memberships.push({
      id: `ms-${id}-${chamberShort === "sh" ? "shugiin" : "sangiin"}`,
      personId: id,
      chamberId: chamber.id,
      electionId: seat.electionId,
      from: seat.electionDate,
      to: null,
      districtId: s(seat.districtId, "members"),
      electedVia: s(electedVia, "members"),
      timesElected: s(times, "members"),
      affiliations,
    });
  };

  const fillChamber = (
    chamber: Chamber,
    chamberShort: "sh" | "sa",
    seats: Seat[],
    vacancies: { district: number; pr: number },
    plan: FactionPlan[],
  ) => {
    // 欠員を抜く
    let open = [...seats];
    for (const pr of [false, true]) {
      const n = pr ? vacancies.pr : vacancies.district;
      for (let i = 0; i < n; i++) {
        const candidates = open.filter((x) => x.pr === pr);
        const drop = rng.pick(candidates);
        open = open.filter((x) => x !== drop);
      }
    }
    const total = plan.reduce((acc, p) => acc + p.size, 0);
    if (total !== open.length)
      throw new Error(`会派の人数 ${total} と在職者数 ${open.length} が合わない`);
    // 無所属は選挙区の議席だけに置く
    const indSize = plan.find((p) => p.key === "independent")?.size ?? 0;
    const shuffled = rng.shuffle(open);
    const indSeats = shuffled.filter((x) => !x.pr).slice(0, indSize);
    const rest = shuffled.filter((x) => !indSeats.includes(x));
    const labels = rng.shuffle(
      plan
        .filter((p) => p.key !== "independent")
        .flatMap((p) => Array(p.size).fill(p.key) as string[]),
    );
    const assignments = [
      ...indSeats.map((seat) => ({ seat, key: "independent" })),
      ...rest.map((seat, i) => ({ seat, key: labels[i] ?? "a" })),
    ];
    // 選挙区の順に並べて ID を振る
    const order = new Map(seats.map((x, i) => [x, i]));
    assignments.sort((a, b) => (order.get(a.seat) ?? 0) - (order.get(b.seat) ?? 0));
    for (const { seat, key } of assignments) {
      makeMember({ chamber, seat, factionKey: key, chamberShort });
    }
  };

  const shugiin = chambers[0] as Chamber;
  const sangiin = chambers[1] as Chamber;
  const shSeats: Seat[] = [];
  for (const d of districts.filter((x) => x.chamberId === shugiin.id)) {
    const n = d.seats.value ?? 0;
    for (let i = 0; i < n; i++) {
      shSeats.push({
        districtId: d.id,
        pr: d.kind === "pr-block",
        electionId: sampleElectionId("shugiin", SHUGIIN_LAST),
        electionDate: sampleElectionDate("shugiin", SHUGIIN_LAST),
        prefIndex: d.kind === "single-member" ? Number(d.prefCodes[0]) - 1 : null,
      });
    }
  }
  fillChamber(shugiin, "sh", shSeats, { district: 1, pr: 2 }, SHUGIIN_FACTIONS);

  const saSeats: Seat[] = [];
  for (const d of districts.filter((x) => x.chamberId === sangiin.id)) {
    const n = d.seats.value ?? 0;
    for (let i = 0; i < n; i++) {
      const half = i % 2;
      saSeats.push({
        districtId: d.id,
        pr: d.kind === "councillor-national-pr",
        electionId: sampleElectionId("sangiin", SANGIIN_LAST - 1 + half),
        electionDate: sampleElectionDate("sangiin", SANGIIN_LAST - 1 + half),
        prefIndex: d.prefCodes.length === 1 ? Number(d.prefCodes[0]) - 1 : null,
      });
    }
  }
  fillChamber(sangiin, "sa", saSeats, { district: 2, pr: 1 }, SANGIIN_FACTIONS);

  // ---- 委員会と役職 ----
  const committees: Committee[] = [];
  const roles: Role[] = [];
  let roleSeq = 0;
  const addRole = (r: Omit<Role, "id" | "sourceId">) =>
    roles.push({ id: `role-${++roleSeq}`, ...r, sourceId: SRC.roles });

  const committeePlan = [
    { chamber: shugiin, short: "shugiin", standing: 12, special: 4 },
    { chamber: sangiin, short: "sangiin", standing: 10, special: 3 },
  ];
  for (const { chamber, short, standing, special } of committeePlan) {
    const mine: Committee[] = [];
    for (let i = 1; i <= standing; i++) {
      mine.push({
        id: `${short}-standing-${i}`,
        chamberId: chamber.id,
        slug: `standing-${i}`,
        name: `第${i}常任委員会`,
        kind: "standing",
      });
    }
    for (let i = 1; i <= special; i++) {
      mine.push({
        id: `${short}-special-${i}`,
        chamberId: chamber.id,
        slug: `special-${i}`,
        name: `第${i}特別委員会`,
        kind: "special",
      });
    }
    mine.push({
      id: `${short}-council-1`,
      chamberId: chamber.id,
      slug: "council-1",
      name: "サンプル審査会",
      kind: "council",
    });
    committees.push(...mine);

    const members = memberships.filter((m) => m.chamberId === chamber.id);
    const senior = [...members].sort(
      (a, b) =>
        (b.timesElected.value ?? 0) - (a.timesElected.value ?? 0) ||
        (a.personId < b.personId ? -1 : 1),
    );
    const presiding = senior.slice(0, 2);
    const electionDate = members[0]?.from ?? SAMPLE_DATE;
    addRole({
      personId: presiding[0]?.personId ?? "m1",
      kind: "chamber",
      title: "議長",
      orgId: chamber.id,
      from: electionDate,
      to: null,
    });
    addRole({
      personId: presiding[1]?.personId ?? "m1",
      kind: "chamber",
      title: "副議長",
      orgId: chamber.id,
      from: electionDate,
      to: null,
    });

    const seats = new Map<string, string[]>();
    for (const m of members) {
      if (presiding.includes(m)) continue;
      const standingC = mine.filter((c) => c.kind === "standing");
      const list = [rng.pick(standingC)];
      if (rng.chance(0.3)) list.push(rng.pick(mine.filter((c) => c.kind !== "standing")));
      for (const c of list) seats.set(c.id, [...(seats.get(c.id) ?? []), m.personId]);
    }
    for (const c of mine) {
      const ids = rng.shuffle(seats.get(c.id) ?? []);
      ids.forEach((personId, i) => {
        const title = i === 0 ? "委員長" : i <= 4 ? "理事" : "委員";
        const from = members.find((m) => m.personId === personId)?.from ?? SAMPLE_DATE;
        addRole({ personId, kind: "committee", title, orgId: c.id, from, to: null });
      });
    }
  }

  // 党の代表者（決定事項33。党の役職は代表者だけを載せる）と国務大臣（架空）。
  // 乱数の使い方は前と同じにする（ほかのデータを変えないため）。最後の党の代表者は、国会議員でない人にする
  const currentPartyOf = (personId: string) =>
    partyMemberships.find((pm) => pm.personId === personId && pm.to === null)?.partyId ?? null;
  parties.forEach((p, i) => {
    const members = memberships.filter(
      (m) =>
        currentPartyOf(m.personId) === p.id &&
        !roles.some((r) => r.personId === m.personId && r.kind === "chamber"),
    );
    const leader = rng.shuffle(members)[0];
    const title = i % 2 === 0 ? "代表" : "党首";
    if (leader && i < parties.length - 1) {
      addRole({
        personId: leader.personId,
        kind: "party",
        title,
        orgId: p.id,
        from: "2025-09-01",
        to: null,
      });
      const name = people.find((x) => x.id === leader.personId)?.name.value ?? null;
      p.leader = s(name ? { title, name } : null, "parties");
    } else {
      p.leader = s({ title, name: "架空の人物（国会議員でない代表者）" }, "parties");
    }
  });
  const ministers = rng
    .shuffle(
      memberships.filter(
        (m) => m.chamberId === shugiin.id && currentPartyOf(m.personId) === "party-a",
      ),
    )
    .slice(0, SAMPLE_CABINET.length);
  for (const [i, m] of ministers.entries()) {
    addRole({
      personId: m.personId,
      kind: "cabinet",
      title: SAMPLE_CABINET[i] ?? "国務大臣",
      orgId: null,
      from: "2025-10-01",
      to: null,
    });
  }

  // ---- レンズ ----
  const lenses = kokkaiLenses([shugiin.id, sangiin.id]);

  // 候補者ごとの結果は別の乱数列で作る（議員のデータに影響させない）。衆議院の総選挙のすべての回
  const candidates = sampleCandidateResults(new Rng(SEED + 3), {
    elections: Array.from({ length: SHUGIIN_LAST }, (_, i) => ({
      id: sampleElectionId("shugiin", i + 1),
    })),
    sourceId: SRC.candidates,
    districts: districts.filter((d) => d.chamberId === shugiin.id),
    memberships,
    people,
    parties,
    partyMemberships,
  });

  // 当選した回（決定事項39）。候補者ごとの結果と食い違わないように、あとから足す
  for (const [i, m] of memberships.entries()) {
    const electedIn = sampleElectedIn(m, {
      candidateResults: candidates.candidateResults,
      /** 総選挙の回次（古い順） */
      rounds: Array.from({ length: SHUGIIN_LAST }, (_, n) => ({
        id: sampleElectionId("shugiin", n + 1),
        term: n + 1,
      })),
      councillor: m.chamberId === sangiin.id,
    });
    if (!electedIn) continue;
    const { affiliations, ...rest } = m;
    memberships[i] = { ...rest, electedIn: s(electedIn, "members"), affiliations };
  }

  // 政治資金も別の乱数列で作る（議員のデータに影響させない）
  const fundsInput = {
    memberships,
    people,
    districts,
    checkedOn: SAMPLE_DATE,
    sourceIds: {
      orgList: SRC.fundOrgs,
      reports: SRC.fundReports,
      publication: SRC.fundPublication,
    },
  };
  const funds = sampleFunds(new Rng(SEED + 4), fundsInput);
  const relatedFunds = sampleRelatedFunds(new Rng(SEED + 5), fundsInput);

  // 在職が終わった人（決定事項35）。乱数を使わず、ほかのデータを作り終えてから足す（ほかの議員のデータを変えないため）。
  // 1人目は議員一覧から外れたのを確かめただけの人、2人目は院を移った人（いまの参議院議員の、前の衆議院での在職。終わりの日は登録したもの）
  // 会派の女性議員数（院の公表する集計にあたる。決定事項21）。いまの議員のうちの人数
  for (const f of factions) {
    const n = memberships.filter(
      (m) =>
        m.to === null &&
        womenIds.has(m.personId) &&
        m.affiliations.at(-1)?.value?.factionId === f.id,
    ).length;
    f.womenCount = s(n, "members");
  }

  const formers = sampleFormerMembers({
    people,
    memberships,
    shugiinId: shugiin.id,
    sangiinId: sangiin.id,
  });
  people.push(...formers.people);
  memberships.push(...formers.memberships);

  const dataset: Dataset = {
    manifest: {
      mode: "sample",
      schemaVersion: SCHEMA_VERSION,
      generatedAt: SAMPLE_DATE,
      description: "開発用の架空のサンプルデータ。実在の議員・政党・地名・金額とは関係ありません。",
      lastPersonNumber: Math.max(0, ...people.map((p) => Number(p.id.slice(1)))),
      relatedFundsPublishedYears: [SAMPLE_FUNDS_YEAR],
    },
    sources,
    assemblies,
    prefectures,
    chambers,
    parties,
    partyMemberships,
    elections,
    // 選挙結果は別の乱数列で作る（議員のデータに影響させない）
    electionResults: sampleElectionResults(new Rng(SEED + 1), SRC.electionResults),
    electionTurnout: sampleElectionTurnout(
      new Rng(SEED + 20),
      prefectures.map((p) => p.code),
      SRC.turnout,
    ),
    // 過去の回は、当選人・比例復活の人と、いまの議員と結んだ落選者だけ（決定事項25）
    candidateResults: [
      ...recordedCandidateResults(
        candidates.candidateResults,
        sampleElectionId("shugiin", SHUGIIN_LAST),
      ),
      ...sampleSangiinCandidateResults(new Rng(SEED + 40), {
        elections: Array.from({ length: SANGIIN_LAST }, (_, i) => ({
          id: sampleElectionId("sangiin", i + 1),
        })),
        sourceId: SRC.candidates,
        districts: districts.filter((d) => d.chamberId === sangiin.id),
        memberships,
        people,
        parties,
      }),
    ],
    lenses,
    factions,
    districts: [...districts, ...candidates.abolished],
    committees,
    memberships,
    people,
    roles,
    // 発言件数も別の乱数列で作る
    speechStats: sampleSpeechStats(new Rng(SEED + 2), memberships, roles),
    // 政治資金（決定事項31）。サンプルは、衆議院のいまの議員全員について数値か理由つきの「データなし」を決めておく
    politicalOrganizations: funds.politicalOrganizations,
    relatedOrganizations: relatedFunds.relatedOrganizations,
    fundReports: funds.fundReports,
    relatedFundReports: relatedFunds.relatedFundReports,
    population: samplePopulation(),
    electors: sampleElectors(districts),
    pastElections: samplePastElections(shugiin.id),
    partySubsidies: samplePartySubsidies(parties),
    kokkaiWords: sampleKokkaiWords(),
    cabinetHistory: sampleCabinetHistory(roles),
    changes: sampleChanges({
      memberships,
      factions,
      committees,
      roles,
      sources,
      parties,
      partyMemberships,
      formerId: formers.people[0]?.id ?? "m1",
    }),
    postal: prefectures.map((p) => ({
      prefCode: p.code,
      sourceId: SRC.postal,
      districtSourceIds: [SRC.districts],
      areas: areasByPref.get(p.code) ?? [],
    })),
    pageLastmod: {},
  };
  // 政治資金は衆議院のいまの議員全員がそろっているので、公開した年分として記録した状態にする（実データの取り込みと同じ）
  return recordFundsPublication(dataset, SAMPLE_DATE);
}

/**
 * 架空の、歴代の内閣での役職（決定事項90）。いまの内閣の役職のある人に、前の内閣での役職を付ける。
 * 続けて就いている役職・途中から就いた役職・途中で退いた役職・会議録で確かめた役職の見え方を確かめられるようにする
 */
function sampleCabinetHistory(roles: Role[]): CabinetHistory {
  const cabinets = [
    ["cabinet-1-1", "第1次架空内閣", "2008-09-24"],
    ["cabinet-2-1", "第2次架空内閣", "2021-10-04"],
    ["cabinet-2-2", "第2次架空改造内閣", "2023-09-13"],
    ["cabinet-3-1", "第3次架空内閣", "2026-02-18"],
  ].map(([id, name, startedOn]) => ({
    id: id as string,
    name: name as string,
    startedOn: startedOn as string,
  }));
  const posts = roles
    .filter((r) => r.kind === "cabinet")
    .flatMap((r, i): CabinetPost[] => {
      const post = (cabinetId: string, titles: string[], more: Partial<CabinetPost> = {}) => ({
        personId: r.personId,
        cabinetId,
        kind: "minister" as const,
        titles,
        from: null,
        to: null,
        basis: "roster" as const,
        sourceId: SRC.cabinets,
        ...more,
      });
      return [
        post("cabinet-1-1", ["架空大臣政務官"], {
          kind: "secretary",
          from: "2009-02-10",
          basis: "speech",
          sourceId: SRC.cabinetSpeeches,
        }),
        ...(i % 2 === 0
          ? [post("cabinet-2-1", ["架空大臣"]), post("cabinet-2-2", ["架空大臣"])]
          : [post("cabinet-2-1", ["架空副大臣"], { kind: "vice-minister", to: "2022-08-10" })]),
        post(
          "cabinet-3-1",
          r.title.split("、").map((t) => t.replace(/^兼/, "")),
          {
            kind: /副大臣/.test(r.title) ? "vice-minister" : "minister",
            ...(i === 0 ? { from: "2026-05-20" } : {}),
          },
        ),
      ];
    })
    .sort((a, b) => Number(a.personId.slice(1)) - Number(b.personId.slice(1)));
  return { cabinets, posts };
}

/** 架空の人口。50歳をいちばん多くし、上の年齢ほど減らす（決定事項61。実在の統計ではない） */
function samplePopulation(): Population {
  return {
    asOf: "2025-10-01",
    sourceId: SRC.population,
    ages: Array.from({ length: POPULATION_TOP_AGE + 1 }, (_, age) => {
      const total = age <= 50 ? 10_000 + age * 100 : 15_000 - (age - 50) * 280;
      return { age, total, women: Math.round(total * (age < 60 ? 0.49 : 0.55)) };
    }),
  };
}

/**
 * 架空の政党交付金（決定事項75。金額は千円。実在の党の数ではない）。最後の政党は資料の表にないものとし、
 * 名前が変わった党・返還などで残高が合わない党・いまの一覧にない党・「不明」の団体を入れる
 */
function samplePartySubsidies(parties: Party[]): PartySubsidies {
  const row = (name: string, partyId: string | null, k: number, gap = 0) => {
    const part = (n: number) => {
      const items = Object.fromEntries(
        SUBSIDY_ITEMS.map((key, i) => [key, i % 4 === 3 && n < 40 ? 0 : (i + 1) * n]),
      ) as PartySubsidies["parties"][number]["both"]["items"];
      return { items, total: sum(items, SUBSIDY_ITEMS) };
    };
    const sum = (
      items: PartySubsidies["parties"][number]["both"]["items"],
      keys: readonly SubsidyItem[],
    ) => keys.reduce((n, key) => n + (items[key] ?? 0), 0);
    const headquarters = part(k * 3);
    const branches = part(k);
    const items = Object.fromEntries(
      SUBSIDY_ITEMS.map((key) => [
        key,
        (headquarters.items[key] ?? 0) + (branches.items[key] ?? 0),
      ]),
    ) as PartySubsidies["parties"][number]["both"]["items"];
    const spent = headquarters.total + branches.total;
    const running = sum(items, SUBSIDY_ITEMS.slice(0, 4));
    const received = k * 400;
    const fundStart = k * 100;
    return {
      name,
      partyId,
      received,
      fundStart,
      spent,
      running,
      activity: spent - running,
      fundEnd: received + fundStart + 5 - spent - gap,
      fundYield: 5,
      gap,
      headquarters,
      branches,
      both: { items, total: spent },
    };
  };
  const shown = parties.slice(0, -1);
  const unknown = {
    items: Object.fromEntries(SUBSIDY_ITEMS.map((key) => [key, null])) as Record<SubsidyItem, null>,
    total: null,
  };
  const none = {
    items: Object.fromEntries(SUBSIDY_ITEMS.map((key) => [key, 0])) as Record<SubsidyItem, 0>,
    total: 0,
  };
  return {
    year: 2025,
    sourceId: SRC.partySubsidies,
    breakdownSourceId: SRC.partySubsidiesBreakdown,
    parties: [
      ...shown.map((p, i) =>
        row(i === 1 ? `旧${p.name}` : p.name, p.id, (shown.length - i) * 40, i === 2 ? 1200 : 0),
      ),
      row("L党", null, 2),
      {
        name: "M党",
        partyId: null,
        received: 0,
        fundStart: null,
        spent: null,
        running: null,
        activity: null,
        fundEnd: null,
        fundYield: 0,
        gap: null,
        headquarters: unknown,
        branches: none,
        both: unknown,
      },
    ],
  };
}

/** 架空の「国会で出た言葉」（決定事項78）。実際の議題と取り違えないよう、「架空」「見本」などの付いた言葉だけにする */
function sampleKokkaiWords(): KokkaiWords {
  const heads = [
    ["架空", "かくう"],
    ["見本", "みほん"],
    ["例示", "れいじ"],
    ["仮想", "かそう"],
    ["サンプル", "さんぷる"],
  ] as const;
  const tails = [
    ["税", "ぜい"],
    ["道路", "どうろ"],
    ["学校", "がっこう"],
    ["計画", "けいかく"],
    ["基金", "ききん"],
    ["病院", "びょういん"],
    ["農地", "のうち"],
    ["エネルギー", "えねるぎー"],
    ["条約", "じょうやく"],
    ["制度", "せいど"],
  ] as const;
  const months = [4, 5, 6];
  const words = tails.flatMap(([tail, t], i) =>
    heads.map(([head, h], j) => {
      const n = 620 - (i * heads.length + j) * 11;
      const share = [n / 2, n / 4].map(Math.floor);
      const counts = [...share, n - (share[0] ?? 0) - (share[1] ?? 0)];
      const monthly = Array.from({ length: 12 }, (_, m) => {
        const at = months.indexOf(m + 1);
        // 7月からは、まだ読んでいないことにする
        if (m >= 6) return null;
        return at < 0 ? 0 : (counts[(at + j) % 3] ?? 0);
      });
      const field = WORD_FIELDS[(i + j) % WORD_FIELDS.length] ?? "governance";
      return { word: `${head}${tail}`, reading: `${h}${t}`, monthly, field };
    }),
  );
  const pick = (countOf: (w: (typeof words)[number]) => number) =>
    words
      .map((w) => ({
        word: w.word,
        speeches: countOf(w),
        meetings: Math.ceil(countOf(w) / 9),
        field: w.field,
      }))
      .sort((a, b) => b.speeches - a.speeches);
  return {
    sourceId: SRC.kokkaiWords,
    years: [
      {
        year: 2026,
        whole: {
          speeches: 9600,
          meetings: 120,
          words: pick((w) => w.monthly.reduce<number>((n, k) => n + (k ?? 0), 0)),
        },
        months: months.map((m, i) => ({
          month: `2026-${String(m).padStart(2, "0")}`,
          speeches: 3200,
          meetings: 40,
          partial: i === months.length - 1,
          words: pick((w) => w.monthly[m - 1] ?? 0).slice(0, 40),
        })),
        entries: words
          .map(({ word, reading, monthly }) => ({ word, reading, monthly }))
          .sort((a, b) => a.reading.localeCompare(b.reading, "ja")),
      },
    ],
    excluded: [{ reason: "国会の議事で使う言葉", words: ["架空の委員会", "架空の議事"] }],
  };
}

/** 架空の古い総選挙。いまはない「J党」「K党」と、席の数の違う回を入れる（決定事項71） */
function samplePastElections(chamberId: string): PastElections {
  const round = (n: number, date: string, seats: [string, number][]) => ({
    name: `サンプル総選挙（架空・古い回${n}）`,
    date,
    total: seats.reduce((sum, [, k]) => sum + k, 0),
    parties: seats.map(([party, k]) => ({ party, seats: k })),
  });
  return {
    sourceId: SRC.pastElections,
    chamberId,
    rounds: [
      round(1, "2005-04-17", [
        ["A党", 250],
        ["J党", 140],
        ["K党", 60],
        ["C党", 32],
        ["無所属", 30],
      ]),
      round(2, "2009-06-21", [
        ["A党", 220],
        ["B党", 150],
        ["J党", 55],
        ["C党", 30],
        ["無所属", 25],
      ]),
    ],
  };
}

/** 架空の有権者の数。小選挙区は27万〜45万人、参議院の選挙区は定数1人あたり33万〜93万人（決定事項62。実在の数ではない） */
function sampleElectors(districts: District[]): Electors {
  const rng = new Rng(SEED + 9);
  return {
    asOf: "2026-09-01",
    sourceId: SRC.electors,
    districts: districts.filter(hasElectorCount).map((d) => ({
      districtId: d.id,
      electors:
        d.kind === "single-member"
          ? rng.int(270_000, 450_000)
          : (d.seats.value ?? 1) * rng.int(330_000, 930_000),
    })),
  };
}

/** 在職が終わった架空の人：衆議院の比例代表の議員だった人と、衆議院から参議院へ移った人 */
function sampleFormerMembers(ctx: {
  people: Person[];
  memberships: Membership[];
  shugiinId: string;
  sangiinId: string;
}): { people: Person[]; memberships: Membership[] } {
  const base = ctx.memberships.find(
    (m) => m.chamberId === ctx.shugiinId && m.electedVia.value === "pr" && m.to === null,
  );
  const moved = ctx.memberships.find(
    (m) => m.chamberId === ctx.sangiinId && m.electedVia.value === "pr" && m.to === null,
  );
  const person = ctx.people.find((p) => p.id === base?.personId);
  if (!base || !moved || !person) throw new Error("サンプルの元議員のもとになる議員がいない");
  const id = `m${Math.max(...ctx.people.map((p) => Number(p.id.slice(1)))) + 1}`;
  const kana = "かくう もといち";
  const end = (to: string, note: string) => ({
    to,
    end: { sourceId: SRC.members, note },
    affiliations: base.affiliations
      .slice(-1)
      .map((a) => ({ ...a, value: a.value ? { ...a.value, to } : null })),
  });
  return {
    people: [
      {
        ...person,
        id,
        slug: personSlug(id, kana),
        name: { ...person.name, value: "架空 元一" },
        nameKana: { ...person.nameKana, value: kana },
        hereditary: { value: null, sourceId: SRC.relatives },
        selfReportedTags: [],
      },
    ],
    memberships: [
      {
        ...base,
        id: `ms-${id}-shugiin`,
        personId: id,
        ...end(
          "2026-11-15",
          "議員でなくなった日ではなく、衆議院の議員一覧（2026-11-16現在）に載っていないことを確かめた日の前日",
        ),
      },
      {
        ...base,
        id: `ms-${moved.personId}-shugiin`,
        personId: moved.personId,
        electionId: null,
        from: "2021-10-31",
        electedVia: { ...base.electedVia, value: "pr" },
        timesElected: { ...base.timesElected, value: 1 },
        ...end("2022-06-21", "運営者が資料で確かめて登録（2026-11-20）"),
        affiliations: base.affiliations.slice(-1).map((a) => ({
          ...a,
          value: a.value ? { ...a.value, from: "2021-10-31", to: "2022-06-21" } : null,
        })),
      },
    ],
  };
}

/**
 * 架空の「最近の変更」（決定事項36）。種類ごとの書き方・日付と月をまたぐ並びを、画面で確かめるためのもの。
 * 乱数は使わない（ほかのデータを変えないため）
 */
function sampleChanges(ctx: {
  memberships: Membership[];
  factions: Faction[];
  committees: Committee[];
  roles: Role[];
  sources: Source[];
  parties: Party[];
  partyMemberships: PartyMembership[];
  formerId: string;
}): Change[] {
  const source = (id: string, date: string): ChangeSource => {
    const s = ctx.sources.find((x) => x.id === id);
    if (!s) throw new Error(`サンプルの出典がない：${id}`);
    return {
      url: s.url,
      title: s.title,
      publisher: s.publisher,
      retrievedAt: date,
      licenseId: s.licenseId,
    };
  };
  const named = (x: { id: string; name: string } | undefined) => {
    if (!x) throw new Error("サンプルの委員会・会派が足りない");
    return { id: x.id, name: x.name };
  };
  const committeeOf = (id: string) => named(ctx.committees.find((c) => c.id === id));
  const members = (committeeId: string, title: string) =>
    ctx.roles.filter((r) => r.orgId === committeeId && r.title === title).map((r) => r.personId);
  const role = (
    date: string,
    committeeId: string,
    personId: string | undefined,
    from: string | null,
    to: string | null,
  ): Change => ({
    kind: "role",
    date,
    source: source(SRC.roles, date),
    chamberId: committeeId.startsWith("shugiin") ? "kokkai-shugiin" : "kokkai-sangiin",
    personId: personId ?? "m1",
    roleKind: "committee",
    committee: committeeOf(committeeId),
    from,
    to,
  });
  const shugiin = ctx.memberships.filter((m) => m.chamberId === "kokkai-shugiin" && m.to === null);
  const outsider = shugiin.find(
    (m) => !ctx.roles.some((r) => r.personId === m.personId && r.orgId === "shugiin-standing-1"),
  )?.personId;
  const mover = shugiin[40];
  const toFaction = ctx.factions.find((f) => f.id === mover?.affiliations.at(-1)?.value?.factionId);
  const fromFaction = ctx.factions.find(
    (f) => f.chamberId === "kokkai-shugiin" && f.id !== toFaction?.id,
  );
  const minister = ctx.roles.find((r) => r.kind === "cabinet");
  const standing = members("shugiin-standing-1", "委員");
  const special = members("sangiin-special-3", "委員");
  // 党を移った例（前の党の記録が終わり、いまの党の記録がある人）と、国会議員でない代表者の党
  const moved = ctx.partyMemberships.find(
    (x) =>
      x.to !== null && ctx.partyMemberships.some((y) => y.personId === x.personId && y.to === null),
  );
  const joined = ctx.partyMemberships.find((x) => x.personId === moved?.personId && x.to === null);
  const partyOf = (id: string | undefined) => named(ctx.parties.find((p) => p.id === id));
  const lastParty = ctx.parties.at(-1);
  const partyChange = (x: PartyMembership | undefined, change: "listed" | "delisted"): Change => ({
    kind: "party",
    date: "2026-12-01",
    source: source(SRC.partyLists, "2026-12-01"),
    personId: x?.personId ?? "m1",
    party: partyOf(x?.partyId),
    change,
  });
  const leaderChange = (
    name: string,
    personId: string | null,
    from: string | null,
    to: string | null,
  ): Change => ({
    kind: "party-leader",
    date: "2026-12-01",
    source: source(SRC.parties, "2026-12-01"),
    personId,
    name,
    party: partyOf(lastParty?.id),
    from,
    to,
  });
  const beforeLeader = ctx.partyMemberships.find(
    (x) => x.partyId === lastParty?.id && x.to === null,
  )?.personId;
  return [
    {
      kind: "faction",
      date: "2026-10-20",
      source: source(SRC.members, "2026-10-20"),
      chamberId: "kokkai-shugiin",
      personId: mover?.personId ?? "m1",
      from: named(fromFaction),
      to: named(toFaction),
    },
    {
      kind: "role",
      date: "2026-10-20",
      source: source(SRC.roles, "2026-10-20"),
      chamberId: null,
      personId: minister?.personId ?? "m1",
      roleKind: "cabinet",
      committee: null,
      from: null,
      to: "国務大臣",
    },
    {
      kind: "member",
      date: "2026-11-16",
      source: source(SRC.members, "2026-11-16"),
      chamberId: "kokkai-shugiin",
      personId: ctx.formerId,
      change: "left",
    },
    role("2026-11-16", "shugiin-standing-1", standing[0], null, "委員"),
    role("2026-11-16", "shugiin-standing-1", standing[1], null, "委員"),
    role("2026-11-16", "shugiin-standing-1", ctx.formerId, "委員", null),
    role("2026-11-16", "shugiin-standing-1", outsider, "理事", null),
    {
      kind: "org",
      date: "2026-12-01",
      source: source(SRC.roles, "2026-12-01"),
      chamberId: "kokkai-sangiin",
      orgKind: "committee",
      org: committeeOf("sangiin-special-3"),
      change: "added",
    },
    ...special.slice(0, 3).map((id) => role("2026-12-01", "sangiin-special-3", id, null, "委員")),
    role(
      "2026-12-01",
      "sangiin-special-3",
      members("sangiin-special-3", "委員長")[0],
      "委員",
      "委員長",
    ),
    partyChange(joined, "listed"),
    partyChange(moved, "delisted"),
    leaderChange(lastParty?.leader.value?.name ?? "架空の代表者", null, null, "代表"),
    leaderChange("架空の前の代表者", beforeLeader ?? null, "代表", null),
  ];
}

/**
 * 架空の発言件数。閣僚などは政府の立場としての答弁、委員長・議長は議事進行の発言を持たせる
 * （画面で立場ごとの内訳を確かめられるように）。リンクは example.com
 */
function sampleSpeechStats(rng: Rng, memberships: Membership[], roles: Role[]): SpeechStats[] {
  const MEETINGS = ["本会議", "第1常任委員会", "第2常任委員会", "第3常任委員会", "第1特別委員会"];
  return memberships
    .filter((m) => m.to === null)
    .map((m) => {
      const mine = roles.filter((r) => r.personId === m.personId && r.to === null);
      const gov = mine.some((r) => r.kind === "cabinet");
      const chair = mine.some(
        (r) => (r.kind === "committee" && r.title === "委員長") || r.kind === "chamber",
      );
      const asMember = rng.int(0, 120);
      const asGovernment = gov ? rng.int(100, 600) : 0;
      const presiding = chair ? rng.int(20, 200) : 0;
      const total = asMember + asGovernment + presiding;
      const meetings = total === 0 ? 0 : Math.max(1, Math.round(total / rng.int(3, 12)));
      const house = m.chamberId === "kokkai-shugiin" ? "衆議院" : "参議院";
      const recent = Array.from({ length: Math.min(meetings, 3) }, (_, i) => ({
        date: `2026-11-${String(28 - i * 7).padStart(2, "0")}`,
        house,
        meeting: MEETINGS[rng.int(0, MEETINGS.length - 1)] ?? "本会議",
        url: `https://example.com/gikai-lens-sample/kaigiroku/${m.personId}/${i + 1}`,
      }));
      return {
        personId: m.personId,
        chamberId: m.chamberId,
        period: { from: m.from, to: SAMPLE_DATE },
        counts: {
          value: { total, asMember, asGovernment, presiding, meetings },
          sourceId: SRC.speeches,
        },
        recent,
        checkedOn: SAMPLE_DATE,
      };
    });
}
