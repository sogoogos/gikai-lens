/**
 * 条例の支所の受け持ち（office-areas.ts）から、町域ごとの小選挙区を決める（#72・決定事項86）。
 *
 * 別表第一が「〇〇支所管内」で区を分けている市区町村で、別表に町名のない町域だけに使う。決めるのは次の2つの場合だけで、
 * それ以外は「候補が複数」のままにする。
 *
 * 1. 条例の町名にある町域（office-town）：受け持つ支所の区。丁目ごとに書いてある町と、一部だけを受け持つ町は、
 *    町のすべてが同じ区だと確かめられるときだけ
 * 2. 条例の町名にない町域（office-rest）：本庁が直接受け持つ町なので、本庁の区。区割りのもとになった令和2年国勢調査に
 *    その名前の町があり、ほかの区の支所が受け持つ町と名前が紛らわしくないときだけ（区割りのあとにできた町は、
 *    公職選挙法第13条第3項により従前の区域のままなので、名前からは決められない）
 */
import type { OfficeAreas } from "./office-areas.ts";
import {
  type DistrictKey,
  type MuniCoverage,
  normalizeName,
  parseTownRef,
  splitTopLevel,
  type TownRef,
} from "./resolve.ts";

/** ある町（丁目を除いた町名）のうち、1つの支所が受け持つ部分 */
interface Part {
  district: DistrictKey;
  /** 丁目。null なら町のすべて（partial でなければ） */
  chome: number | null;
  /** 番地などで限られている */
  partial: boolean;
}

export interface OfficeTowns {
  byTown: ReadonlyMap<string, readonly Part[]>;
  /** どの支所の受け持ちでもない町（本庁が直接受け持つ町）の区。市区町村の全域に支所の受け持ちがあれば null */
  home: DistrictKey | null;
  /** 本庁の区ではない町の名前（条例と別表）。名前の紛らわしい町を、本庁の町と取り違えないために使う */
  away: ReadonlySet<string>;
  /** 国勢調査の町名 → その町の丁目（丁目のない町は null） */
  census: ReadonlyMap<string, ReadonlySet<number | null>>;
  /** 条例の町名からは決めない町 */
  unsettled: ReadonlySet<string>;
}

/** 条例の町名を読む。「〇〇の一部」「〇〇一丁目5番から9番まで」は、町の一部として読む */
export function parseOfficeTown(raw: string): TownRef {
  const part = /の一部(?:地域)?$/.test(raw);
  const name = raw.replace(/の一部(?:地域)?$/, "");
  // 丁目や町名のあとに番地が続くもの（括弧で限るものは parseTownRef が読む）
  const m =
    /^([^（]*?(?:丁目|[^\d一二三四五六七八九十丁目番]))(?=[\d一二三四五六七八九十]+番)/.exec(name);
  const ref = parseTownRef(m?.[1] ?? name);
  return { ...ref, raw, qualified: ref.qualified || part || m !== null };
}

/** 国勢調査の町名を、町名と丁目に分ける。秘匿のために2つの町をまとめた区域は分けて数える */
export function censusChomes(names: readonly string[]): Map<string, Set<number | null>> {
  const out = new Map<string, Set<number | null>>();
  for (const n of names)
    for (const part of n.split(/[，,]/)) {
      if (part.trim() === "") continue;
      const { base, chome } = parseTownRef(part.trim());
      out.set(base, (out.get(base) ?? new Set()).add(chome));
    }
  return out;
}

/** 別表の「〇〇支所管内（〇〇に属する区域に限る。）」の限り方 */
interface Limit {
  kind: "only" | "except";
  towns: TownRef[];
}

/** 別表の「〇〇支所管内（…）」を、支所の名前と限り方に分ける */
export function parseOfficeText(text: string): { name: string; limit: Limit | null } {
  const m = /^([^（]+)管内(?:（(.+)）)?$/.exec(text);
  if (!m?.[1]) throw new Error(`支所の管内として読めない別表の文言：${text}`);
  if (!m[2]) return { name: normalizeName(m[1]), limit: null };
  const l = /^(.+?)(?:に属する区域)?(に限る|を除く)。$/.exec(m[2]);
  if (!l?.[1]) throw new Error(`支所の管内の限り方を読めない別表の文言：${text}`);
  // 「A（…）及びB（…）」の「及び」を、括弧の外だけ「、」にそろえる
  let depth = 0;
  let list = "";
  for (let i = 0; i < l[1].length; i++) {
    const ch = l[1][i] ?? "";
    if (ch === "（") depth++;
    if (ch === "）") depth--;
    if (depth === 0 && l[1].startsWith("及び", i)) {
      list += "、";
      i++;
    } else list += ch;
  }
  return {
    name: normalizeName(m[1]),
    limit: {
      kind: l[2] === "に限る" ? "only" : "except",
      towns: splitTopLevel(list).map(parseTownRef),
    },
  };
}

/** 同じ市区町村の別表の区域と条例の受け持ちから、町名ごとの区の表を作る */
export function buildOfficeTowns(
  entries: readonly MuniCoverage[],
  areas: OfficeAreas,
  census: readonly string[],
): OfficeTowns {
  const fail = (m: string): never => {
    throw new Error(`${areas.name}：${m}（data/reference/office-areas.json）`);
  };
  const remainders = new Set(
    entries.filter((e) => e.coverage.kind === "remainder").map((e) => e.district),
  );
  const [rest] = remainders;
  if (remainders.size !== 1 || rest === undefined)
    return fail("別表の「第N区に属しない区域」が1つではない");

  /** 別表が名前を挙げている支所 */
  const named = new Map<string, { district: DistrictKey; limit: Limit | null }>();
  let head: DistrictKey | null = null;
  for (const e of entries) {
    if (e.coverage.kind !== "office") continue;
    const { name, limit } = parseOfficeText(e.coverage.name);
    if (name === "本庁") head = e.district;
    else named.set(name, { district: e.district, limit });
  }
  const home = areas.coversAll ? null : (head ?? rest);

  const byTown = new Map<string, (Part & { named: boolean })[]>();
  const used = new Set<string>();
  for (const o of areas.offices) {
    const name = normalizeName(o.lawName ?? o.name);
    const law = named.get(name);
    if (law) used.add(name);
    for (const t of o.towns.map(parseOfficeTown)) {
      const add = (district: DistrictKey, partial: boolean) =>
        byTown.set(t.base, [
          ...(byTown.get(t.base) ?? []),
          { district, chome: t.chome, partial, named: law !== undefined },
        ]);
      if (!law) {
        add(rest, t.qualified);
        continue;
      }
      const hit = law.limit?.towns.filter(
        (x) => x.base === t.base && (x.chome === null || t.chome === null || x.chome === t.chome),
      );
      if (!law.limit || !hit) add(law.district, t.qualified);
      else if (hit.length === 0) add(law.limit.kind === "only" ? rest : law.district, t.qualified);
      else if (hit.some((x) => x.qualified || (x.chome !== null && t.chome === null))) {
        // 町（丁目）の中で、番地などで分かれる
        add(law.district, true);
        add(rest, true);
      } else add(law.limit.kind === "only" ? law.district : rest, t.qualified);
    }
  }
  // 別表が名前を挙げる支所が条例の一覧になければ止める。名前が変わっただけだと、その支所の町が、別表にない支所の町として
  // 残りの区に入ってしまう。条例に載っていない支所は、確かめて登録する（unlisted）
  const unlisted = new Set((areas.unlisted ?? []).map((u) => normalizeName(u.name)));
  for (const [name, l] of named) {
    if (used.has(name)) continue;
    if (!unlisted.has(name)) fail(`別表の「${name}」が条例の一覧にない`);
    // 受け持ちの町は「条例にない町」として本庁の区になるので、本庁と同じ区のときだけ
    if (l.district !== home)
      fail(`別表の「${name}」は本庁と違う区なので、条例の一覧になければ決められない`);
  }
  for (const name of unlisted)
    if (!named.has(name) || used.has(name))
      fail(`登録した「${name}」は、別表にないか、条例の一覧にある`);

  const merged = new Map<string, Part[]>();
  for (const [base, parts] of byTown) {
    // 総合センターの受け持ちの中に出張所の受け持ちがある市：別表が名前を挙げる支所の受け持ちなら、その区
    const own = areas.nested ? parts.filter((p) => p.named) : [];
    merged.set(
      base,
      (own.length > 0 ? own : parts).map(({ district, chome, partial }) => ({
        district,
        chome,
        partial,
      })),
    );
  }
  const away = new Set<string>();
  for (const [base, parts] of merged) if (parts.some((p) => p.district !== home)) away.add(base);
  for (const e of entries)
    if (e.coverage.kind === "towns" && e.district !== home)
      for (const t of e.coverage.towns) away.add(t.base);
  const unsettled = new Set((areas.unsettled ?? []).map((u) => parseOfficeTown(u.town).base));
  return { byTown: merged, home, away, census: censusChomes(census), unsettled };
}

/**
 * 本庁の区ではない町と、決めないと登録した町の名前のうち、郵便番号データにも国勢調査にもないもの。表記の違いで当たらないと、
 * その町を「条例にない町」として本庁の区に入れてしまうので、人が確かめて登録する（reviewed-towns.ts）
 */
export function unmatchedOfficeTowns(o: OfficeTowns, postalTowns: ReadonlySet<string>): string[] {
  return [...new Set([...o.away, ...o.unsettled])]
    .filter((b) => !postalTowns.has(b) && !o.census.has(b))
    .sort();
}

/** 名前が紛らわしい（「大治田」と「大治田町」、「香川町安原下」と「香川町安原下第1号」） */
const confusable = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/** 町域（normalizeTown の形の町名）の区。決められなければ null */
export function districtByOffice(
  town: string,
  o: OfficeTowns,
): { district: DistrictKey; how: "office-town" | "office-rest" } | null {
  if (o.unsettled.has(town)) return null;
  const parts = o.byTown.get(town);
  const chomes = o.census.get(town);
  if (parts) {
    const [d] = parts.map((p) => p.district);
    if (d === undefined || parts.some((p) => p.district !== d)) return null;
    // 受け持ちの残りがあっても、残りも同じ区（本庁の区）か、残りがない（全域に受け持ちがある）
    if (o.home === null || o.home === d) return { district: d, how: "office-town" };
    const has = (c: number | null) => parts.some((p) => !p.partial && p.chome === c);
    // 町名がそのまま書いてあり、国勢調査の丁目も全部ある
    const all = chomes ? [...chomes].every((c) => has(c)) : has(null);
    return all ? { district: d, how: "office-town" } : null;
  }
  if (o.home === null || !chomes) return null;
  for (const base of o.away) if (confusable(town, base)) return null;
  return { district: o.home, how: "office-rest" };
}
