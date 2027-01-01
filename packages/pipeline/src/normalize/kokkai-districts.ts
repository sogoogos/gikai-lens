/**
 * 公職選挙法の別表と郵便番号データの突き合わせ結果を、サイトが読む形（packages/schema）にする。
 *   衆議院：小選挙区・比例代表ブロック　参議院：選挙区・比例代表（全国）
 *   郵便番号：都道府県ごとの表（町域ごとに選挙区の候補と、候補が複数の理由）
 */
import {
  District,
  type DistrictMunicipality,
  type PostalAmbiguity,
  type PostalArea,
  PostalTable,
  Prefecture,
} from "@gikai-lens/schema";
import type { JapanPostTown } from "../sources/japanpost.ts";
import type { OfficeTowns } from "../sources/koshoku/offices.ts";
import {
  type Coverage,
  type CoverageIndex,
  compareDistrictKey,
  muniKey,
  type Reason,
  resolveTown,
} from "../sources/koshoku/resolve.ts";
import type { Application } from "../sources/koshoku/reviewed-application.ts";
import {
  type ChamberSeats,
  type CouncillorDistrictRow,
  PREFECTURES,
  type PrBlockRow,
  prefByName,
  type SingleMemberRow,
} from "../sources/koshoku/tables.ts";

export const CHAMBER_IDS = { shugiin: "kokkai-shugiin", sangiin: "kokkai-sangiin" } as const;

/** 比例代表ブロックの URL 用の名前（外務省ヘボン式。長音は書かない） */
export const BLOCK_SLUGS: Record<string, string> = {
  北海道: "hokkaido",
  東北: "tohoku",
  北関東: "kita-kanto",
  南関東: "minami-kanto",
  東京都: "tokyo",
  北陸信越: "hokuriku-shinetsu",
  東海: "tokai",
  近畿: "kinki",
  中国: "chugoku",
  四国: "shikoku",
  九州: "kyushu",
};

/** 法令のその部分が今の内容になった改正 */
export interface Since {
  /** 条文の施行日 */
  date: string;
  lawTitle: string | null;
  lawNum: string | null;
  /** 実際に使われ始めた日と、その根拠（附則の経過措置。sources/koshoku/reviewed-application.ts） */
  applied: Application;
}

export interface KokkaiDistrictsInput {
  singles: SingleMemberRow[];
  blocks: PrBlockRow[];
  councillor: CouncillorDistrictRow[];
  seats: ChamberSeats;
  index: CoverageIndex;
  towns: JapanPostTown[];
  since: { singles: Since; blocks: Since; councillor: Since; nationalPr: Since };
  sourceIds: {
    law: string;
    japanpost: string;
    hokkaidoBureau: string;
    /** 令和2年国勢調査の町丁・字の名前（census を渡すときだけ） */
    census?: string;
    /** 支所の受け持ちを定めた条例（muniKey → 出典の ID。officeTowns を渡すときだけ） */
    offices?: ReadonlyMap<string, string>;
  };
  /**
   * 別表の町名がすべて国勢調査の一覧にある市区町村の、国勢調査の町名（alignedCensusTowns の aligned）。
   * 別表に名前のない町域のうち、この一覧にある町を「第N区に属しない区域」の区に決める（#72）
   */
  census?: ReadonlyMap<string, ReadonlySet<string>>;
  /** 条例の支所の受け持ちの町名（muniKey ごと。別表が「〇〇支所管内」で区を分けている市区町村。決定事項86） */
  officeTowns?: ReadonlyMap<string, OfficeTowns>;
}

export interface KokkaiDistricts {
  prefectures: Prefecture[];
  districts: District[];
  postal: PostalTable[];
}

const AMBIGUITY: Partial<Record<Reason, PostalAmbiguity>> = {
  "split-by-chome": "split-by-chome",
  "split-by-office": "split-by-office",
  "renamed-area": "renamed-area",
  "unnamed-town": "unnamed-town",
  "unlisted-town": "unlisted-town",
  "bureau-unresolved": "bureau-unresolved",
};

export const singleMemberId = (key: string) => `shugiin-${key}`;
const prefCodeOf = (name: string) => prefByName(name).code;

export function sinceNote(what: string, s: Since): string {
  return s.lawTitle && s.lawNum
    ? `${what}は${s.lawTitle}（${s.lawNum}）による（${s.date}施行。${s.applied.note}）`
    : `${what}は${s.date}施行の版による（${s.applied.note}）`;
}

function coverageText(c: Coverage): string | null {
  if (c.kind === "towns" || c.kind === "remainder") return c.text;
  if (c.kind === "office") return c.name;
  return null;
}

/** 小選挙区ごとの市区町村（郵便番号データの名前とコード。今はない区域は別表の名前でコードなし） */
function singleMemberMunicipalities(
  input: KokkaiDistrictsInput,
): Map<string, DistrictMunicipality[]> {
  const { index, towns, sourceIds } = input;
  const codeOf = new Map(towns.map((t) => [muniKey(t.prefCode, t.municipalityName), t]));
  const out = new Map<string, DistrictMunicipality[]>();
  const push = (key: string, m: DistrictMunicipality) => out.set(key, [...(out.get(key) ?? []), m]);

  for (const [key, entries] of index.byMuni) {
    // 名前が変わった区域の今の区は、どの区に含まれるか分からないので載せない（別表の名前で下に載せる）
    if (entries.every((e) => e.coverage.kind === "renamed")) continue;
    const town = codeOf.get(key);
    if (!town) throw new Error(`市区町村コードが分かりません: ${key}`);
    const here = new Set(entries.map((e) => e.district));
    for (const d of here) {
      const mine = entries.filter((e) => e.district === d);
      const whole =
        here.size === 1 &&
        mine.every((e) => e.coverage.kind === "whole" || e.coverage.kind === "bureau");
      const m: DistrictMunicipality = {
        code: town.municipalityCode,
        name: town.municipalityName,
        partial: !whole,
      };
      const bureau = mine.map((e) => e.coverage).find((c) => c.kind === "bureau");
      if (bureau?.kind === "bureau") {
        if (bureau.listed) {
          m.note = `別表第一の「${bureau.name}」に含まれる`;
          m.sourceId = sourceIds.hokkaidoBureau;
        } else m.note = `別表第一の「${bureau.name.split("・").join("」「")}」のいずれかに含まれる`;
      } else if (!whole) {
        const texts = [...new Set(mine.map((e) => coverageText(e.coverage)).filter((t) => t))];
        if (texts.length > 0) m.note = texts.join("、");
      }
      push(d, m);
    }
  }
  for (const [d, list] of out) {
    list.sort((a, b) => (a.code ?? "").localeCompare(b.code ?? ""));
    out.set(d, list);
  }
  for (const r of index.renamed) {
    push(r.district, {
      code: null,
      name: r.lawName,
      partial: r.partial,
      note: "今の市区町村名にない区域（区の再編・名称の変更などによる）。選挙区は原則として従前の区域のまま（公職選挙法第13条第3項）",
    });
  }
  return out;
}

export function buildKokkaiDistricts(input: KokkaiDistrictsInput): KokkaiDistricts {
  const { singles, blocks, councillor, seats, since, sourceIds } = input;
  const law = sourceIds.law;

  const prefectures: Prefecture[] = PREFECTURES.map((p) => ({
    code: p.code,
    name: p.name,
    sourceId: sourceIds.japanpost,
  }));

  // 比例代表ブロック
  const blockOfPref = new Map<string, string>();
  const blockDistricts: District[] = blocks.map((b) => {
    const slug = BLOCK_SLUGS[b.name];
    if (!slug) throw new Error(`比例代表ブロックの URL 用の名前がありません: ${b.name}`);
    const id = `shugiin-block-${slug}`;
    const prefCodes = b.prefNames.map(prefCodeOf);
    for (const c of prefCodes) blockOfPref.set(c, id);
    return {
      id,
      chamberId: CHAMBER_IDS.shugiin,
      slug: `block-${slug}`,
      kind: "pr-block",
      name: `${b.name}ブロック`,
      prefCodes,
      number: null,
      parentId: null,
      seats: { value: b.seats, sourceId: law, locator: "別表第二" },
      municipalities: {
        value: [],
        sourceId: law,
        locator: "別表第二",
        note: `${b.prefNames.join("・")}の全域。${sinceNote("ブロックと議員数", since.blocks)}`,
      },
      validFrom: since.blocks.applied.from,
      validTo: null,
    };
  });

  // 小選挙区
  const munis = singleMemberMunicipalities(input);
  const singleDistricts: District[] = singles.map((s) => {
    const pref = prefByName(s.prefName);
    const key = `${pref.code}-${s.number}`;
    const parentId = blockOfPref.get(pref.code);
    if (!parentId) throw new Error(`${s.prefName} の比例代表ブロックがありません`);
    return {
      id: singleMemberId(key),
      chamberId: CHAMBER_IDS.shugiin,
      slug: `${pref.slug}-${s.number}`,
      kind: "single-member",
      name: `${s.prefName}第${s.number}区`,
      prefCodes: [pref.code],
      number: s.number,
      parentId,
      seats: { value: 1, sourceId: law, locator: "第十三条第一項" },
      municipalities: {
        value: munis.get(key) ?? [],
        sourceId: law,
        locator: "別表第一",
        note: sinceNote("区割り", since.singles),
      },
      validFrom: since.singles.applied.from,
      validTo: null,
    };
  });

  // 参議院 選挙区（合区は2つの県）と比例代表
  const sangiinOfPref = new Map<string, string>();
  const councillorDistricts: District[] = councillor.map((c) => {
    const prefs = c.prefNames.map(prefByName);
    const id = `sangiin-${prefs.map((p) => p.code).join("-")}`;
    for (const p of prefs) sangiinOfPref.set(p.code, id);
    return {
      id,
      chamberId: CHAMBER_IDS.sangiin,
      slug: prefs.map((p) => p.slug).join("-"),
      kind: "councillor-prefectural",
      name: `${c.prefNames.join("・")}選挙区`,
      prefCodes: prefs.map((p) => p.code),
      number: null,
      parentId: null,
      seats: {
        value: c.seats,
        sourceId: law,
        locator: "別表第三",
        note: "別表第三の議員数（3年ごとに半数を改選する。日本国憲法第46条）",
      },
      municipalities: {
        value: [],
        sourceId: law,
        locator: "別表第三",
        note: `${c.prefNames.join("・")}の全域。${sinceNote("選挙区と議員数", since.councillor)}`,
      },
      validFrom: since.councillor.applied.from,
      validTo: null,
    };
  });
  const national: District = {
    id: "sangiin-national",
    chamberId: CHAMBER_IDS.sangiin,
    slug: "national",
    kind: "councillor-national-pr",
    name: "比例代表（全国）",
    prefCodes: [],
    number: null,
    parentId: null,
    seats: {
      value: seats.sangiin.pr,
      sourceId: law,
      locator: "第四条第二項",
      note: "3年ごとに半数を改選する（日本国憲法第46条）",
    },
    municipalities: {
      value: [],
      sourceId: law,
      locator: "第十二条第二項",
      note: `全国が1つの選挙区。${sinceNote("議員数", since.nationalPr)}`,
    },
    validFrom: since.nationalPr.applied.from,
    validTo: null,
  };

  // 郵便番号（都道府県ごと）
  const areasByPref = new Map<string, PostalArea[]>();
  const seen = new Set<string>();
  /** 国勢調査の町名で区を決めた町域のある都道府県（その都道府県の表の出典に足す） */
  const censusPrefs = new Set<string>();
  /** 条例の支所の受け持ちで区を決めた町域のある都道府県 → その条例の出典 */
  const officeSources = new Map<string, Set<string>>();
  for (const t of input.towns) {
    const r = resolveTown(t, input.index, input.census, input.officeTowns);
    const smd = [...r.candidates].sort(compareDistrictKey).map(singleMemberId);
    if (smd.length === 0) throw new Error(`小選挙区が見つからない郵便番号: ${t.postalCode}`);
    const block = blockOfPref.get(t.prefCode);
    const sangiin = sangiinOfPref.get(t.prefCode);
    if (!block || !sangiin) throw new Error(`都道府県 ${t.prefCode} の選挙区がありません`);
    const area: PostalArea = {
      postalCode: t.postalCode,
      municipalityCode: t.municipalityCode,
      municipalityName: t.municipalityName,
      townName: t.kind === "named" ? t.townRaw : "",
      districtIds: [...smd, block, sangiin],
    };
    if (smd.length > 1) {
      const a = AMBIGUITY[r.reason];
      if (!a) throw new Error(`候補が複数なのに理由が分かりません: ${t.postalCode}（${r.reason}）`);
      area.ambiguity = [a];
    } else if (r.reason === "census-town") {
      area.basis = ["census-town"];
      censusPrefs.add(t.prefCode);
    } else if (r.reason === "office-town" || r.reason === "office-rest") {
      area.basis = [r.reason];
      const muni = muniKey(t.prefCode, t.municipalityName);
      const id = sourceIds.offices?.get(muni);
      if (!id) throw new Error(`支所の受け持ちを定めた条例の出典がない: ${muni}`);
      officeSources.set(t.prefCode, (officeSources.get(t.prefCode) ?? new Set()).add(id));
      // 本庁の区と、丁目のそろい方は、国勢調査の町名で確かめている（全域に支所の受け持ちがある区は使わない）
      if ((input.officeTowns?.get(muni)?.census.size ?? 0) > 0) censusPrefs.add(t.prefCode);
    }
    // まったく同じ行は1つにする
    const dedupe = JSON.stringify(area);
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    areasByPref.set(t.prefCode, [...(areasByPref.get(t.prefCode) ?? []), area]);
  }
  const postal: PostalTable[] = PREFECTURES.map((p) => ({
    prefCode: p.code,
    sourceId: sourceIds.japanpost,
    districtSourceIds: [
      law,
      ...(p.code === "01" ? [sourceIds.hokkaidoBureau] : []),
      ...[...(officeSources.get(p.code) ?? [])].sort(),
      ...(censusPrefs.has(p.code) && sourceIds.census ? [sourceIds.census] : []),
    ],
    areas: (areasByPref.get(p.code) ?? []).sort((a, b) => a.postalCode.localeCompare(b.postalCode)),
  }));

  return {
    prefectures,
    districts: [...singleDistricts, ...blockDistricts, ...councillorDistricts, national],
    postal,
  };
}

/** できあがったデータの確かめ（スキーマ・ID・定数・郵便番号から全選挙区に届くか） */
export function checkKokkaiDistricts(out: KokkaiDistricts, seats: ChamberSeats): string[] {
  const problems: string[] = [];
  const p = (ok: boolean, m: string) => {
    if (!ok) problems.push(m);
  };
  for (const d of out.districts) {
    const r = District.safeParse(d);
    p(r.success, `${d.id}: スキーマに合わない ${r.error?.issues[0]?.message ?? ""}`);
  }
  for (const t of out.postal) {
    const r = PostalTable.safeParse(t);
    p(r.success, `postal/${t.prefCode}: スキーマに合わない ${r.error?.issues[0]?.message ?? ""}`);
  }
  for (const x of out.prefectures) p(Prefecture.safeParse(x).success, `都道府県 ${x.code}`);

  const byId = new Map(out.districts.map((d) => [d.id, d]));
  p(byId.size === out.districts.length, "選挙区の ID が重複している");
  for (const c of Object.values(CHAMBER_IDS)) {
    const slugs = out.districts.filter((d) => d.chamberId === c).map((d) => d.slug);
    p(new Set(slugs).size === slugs.length, `${c}: slug が重複している`);
  }

  // 定数（第四条）と別表の合計
  const of = (kind: District["kind"]) => out.districts.filter((d) => d.kind === kind);
  const sum = (ds: District[]) => ds.reduce((n, d) => n + (d.seats.value ?? 0), 0);
  p(
    of("single-member").length === seats.shugiin.singleMember,
    `小選挙区の数 ${of("single-member").length} ≠ 第四条の ${seats.shugiin.singleMember}`,
  );
  p(
    sum(of("pr-block")) === seats.shugiin.pr,
    `比例代表ブロックの議員数の合計 ${sum(of("pr-block"))} ≠ 第四条の ${seats.shugiin.pr}`,
  );
  p(
    sum(of("councillor-prefectural")) === seats.sangiin.prefectural,
    `参議院選挙区の議員数の合計 ${sum(of("councillor-prefectural"))} ≠ 第四条の ${seats.sangiin.prefectural}`,
  );
  p(
    seats.shugiin.singleMember + seats.shugiin.pr === seats.shugiin.total &&
      seats.sangiin.prefectural + seats.sangiin.pr === seats.sangiin.total,
    "第四条の内訳の合計が定数と合わない",
  );

  for (const d of of("single-member")) {
    const parent = d.parentId ? byId.get(d.parentId) : undefined;
    p(
      parent?.kind === "pr-block" && parent.prefCodes.includes(d.prefCodes[0] ?? ""),
      `${d.id}: 比例代表ブロックが合わない`,
    );
    p((d.municipalities.value ?? []).length > 0, `${d.id}: 市区町村がない`);
  }

  // 郵便番号：小選挙区1つ以上・ブロック1つ・参院選挙区1つ。候補が複数なら理由がある
  const reached = new Set<string>();
  for (const t of out.postal) {
    for (const a of t.areas) {
      const kinds = a.districtIds.map((id) => byId.get(id)?.kind);
      const n = (k: District["kind"]) => kinds.filter((x) => x === k).length;
      const where = `postal/${t.prefCode} ${a.postalCode}`;
      p(!kinds.includes(undefined), `${where}: 選挙区がない`);
      p(n("pr-block") === 1 && n("councillor-prefectural") === 1, `${where}: ブロック・参院選挙区`);
      p(n("single-member") >= 1, `${where}: 小選挙区がない`);
      p(n("single-member") > 1 === (a.ambiguity !== undefined), `${where}: 候補が複数の理由`);
      p(a.municipalityCode.startsWith(t.prefCode), `${where}: 市区町村コード`);
      for (const id of a.districtIds) reached.add(id);
    }
  }
  for (const d of out.districts) {
    if (d.kind === "councillor-national-pr") continue;
    p(reached.has(d.id), `${d.id}: この選挙区に当たる郵便番号がない`);
  }
  return problems;
}
