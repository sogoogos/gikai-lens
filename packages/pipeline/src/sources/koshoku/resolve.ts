/**
 * 公職選挙法 別表第一（小選挙区の区域）と郵便番号データを突き合わせ、郵便番号ごとの小選挙区を決める。
 *
 * 判別できるのは「市区町村まるごと」と「町名（丁目を除く）」の単位まで。
 * 丁目・番地・出張所の管轄で分かれている所は、郵便番号だけでは決まらないので「候補が複数」にする。
 * 別表に名前のない町域も、「第N区に属しない区域」の区に入るとは限らない（別表のあとにできた町名・
 * 表記の違いなど。公職選挙法第13条第3項により、区域は従前のまま）ので「候補が複数」にする。
 * ただし、別表の町名（丁目を除いた町名）がすべて令和2年国勢調査の町丁・字の一覧にある市区町村（別表が国勢調査と
 * 同じ町名で書かれている所）では、その一覧にあって別表に名前のない町域は、別表が挙げる町とは別の町なので、
 * 「第N区に属しない区域」の区に決める（census-town。#72・決定事項30）。
 * 推測で1つに決めることはしない。
 */
import type { JapanPostTown } from "../japanpost.ts";
import { districtByOffice, type OfficeTowns } from "./offices.ts";
import { type AreaNode, kanjiNumber, prefByName, type SingleMemberRow } from "./tables.ts";

/** 選挙区のキー：都道府県コード-区の番号（例 13-1） */
export type DistrictKey = string;
export const districtKey = (prefCode: string, n: number): DistrictKey => `${prefCode}-${n}`;

export interface TownRef {
  raw: string;
  /** 丁目・大字・括弧を除いた町名（郵便番号データの町域名と照合する） */
  base: string;
  chome: number | null;
  /** 番地などで範囲が限られている（「…に限る。」「…を除く。」） */
  qualified: boolean;
}

export type Coverage =
  | { kind: "whole" }
  /** text は法律の文言 */
  | { kind: "towns"; towns: TownRef[]; text: string }
  /** 本庁管内・〇〇支所管内など、役所の管轄区域（町名では判別できない） */
  | { kind: "office"; name: string }
  /** 「第N区に属しない区域」 */
  | { kind: "remainder"; except: number[]; text: string }
  /**
   * 別表の名前が今の市区町村名にない（指定都市の区の再編など）。公職選挙法第13条第3項により、
   * 選挙区は行政区画が変わっても原則として従前の区域のままなので、新しい区の名前からは決められない
   */
  | { kind: "renamed"; lawName: string }
  /**
   * 振興局・支庁の管内。listed は所管区域の一覧で市町村を割り当てたもの。
   * false は、管内を含む区が1つだけなので、名前で割り当てられなかった市町村をその区に入れたもの
   */
  | { kind: "bureau"; name: string; listed: boolean };

export interface MuniCoverage {
  district: DistrictKey;
  coverage: Coverage;
}

export interface CoverageIndex {
  /** キー：都道府県コード + ":" + 郵便番号データの市区町村名 */
  byMuni: Map<string, MuniCoverage[]>;
  /** 振興局・支庁の管内（市町村の一覧が別表にない） */
  bureaus: { prefCode: string; prefName: string; name: string; district: DistrictKey }[];
  /** 別表の名前が今の市区町村名にない区域（partial は別表でさらに区域を限っているもの） */
  renamed: { prefCode: string; lawName: string; district: DistrictKey; partial: boolean }[];
  warnings: string[];
}

export const muniKey = (prefCode: string, name: string) => `${prefCode}:${name}`;

/** 表記ゆれをそろえる（ヶ/ケ、ヵ/カ、ッ/ツ（二ッ屋/二ツ屋）、空白） */
export function normalizeName(s: string): string {
  return s
    .replace(/[ヶヵッ]/g, (c) => (c === "ヶ" ? "ケ" : c === "ヵ" ? "カ" : "ツ"))
    .replace(/[\s　]/g, "");
}

/** 町名の照合用：先頭の「大字」「字」を除く */
export function normalizeTown(s: string): string {
  return normalizeName(s).replace(/^大?字/, "");
}

/** 括弧の入れ子を考えて、外側の「、」で区切る */
export function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "（") depth++;
    else if (ch === "）") depth = Math.max(0, depth - 1);
    if (ch === "、" && depth === 0) {
      if (cur.trim() !== "") out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim() !== "") out.push(cur.trim());
  return out;
}

export function parseTownRef(raw: string): TownRef {
  const open = raw.indexOf("（");
  const name = open >= 0 ? raw.slice(0, open) : raw;
  const qualified = open >= 0;
  // 「本通一丁目南」のように、丁目のあとに方角が付くもの（郵便番号データでは「本通（南）」）も丁目として読む
  const m = /^(.*?)([一二三四五六七八九十]+)丁目[東西南北]?$/.exec(name);
  const base = normalizeTown(m?.[1] ?? name);
  return { raw, base, chome: m?.[2] ? kanjiNumber(m[2]) : null, qualified };
}

/**
 * 別表の町名と郵便番号データの町域名が、表記の違いで当たらないもの（人が確かめた対応）。
 * キーは muniKey(都道府県コード, 郵便番号データの市区町村名)、値は 別表の町名 → 郵便番号データの町域名
 */
export type TownAliases = Map<string, Map<string, string>>;

/**
 * 振興局・支庁の所管区域。キーは muniKey(都道府県コード, 局の名前)。局の名前は都道府県名と「管内」を除いたもの（例「石狩振興局」）。
 * 値は所管区域の市町村名（「当別町」「古宇郡泊村」のように、郵便番号データの市区町村名の末尾と照合できる形）
 */
export type BureauAreas = Map<string, string[]>;

/** 別表の「北海道石狩振興局管内」→「石狩振興局」 */
export function bureauShortName(lawText: string, prefName: string): string {
  return normalizeName(lawText)
    .replace(/管内$/, "")
    .replace(new RegExp(`^${prefName}`), "");
}

/**
 * 所管区域の一覧の名前に当たる郵便番号データの市区町村。
 * 「当別町」は「石狩郡当別町」に、「札幌市」は「札幌市中央区」などに当たる
 */
export function matchListedMunicipality(listed: string, munis: Iterable<string>): string[] {
  const l = normalizeName(listed);
  return [...munis].filter((m) => {
    const n = normalizeName(m);
    if (n === l) return true;
    if (n.endsWith(l) && /郡$/.test(n.slice(0, n.length - l.length))) return true;
    return l.endsWith("市") && n.startsWith(l) && /区$/.test(n.slice(l.length));
  });
}

const REMAINDER = /^((?:第[一二三四五六七八九十]+区(?:及び)?)+)に属しない区域$/;
const BUREAU = /(振興局|支庁)管内$/;

function parsePart(node: AreaNode): Coverage[] {
  const rem = REMAINDER.exec(node.text);
  if (rem?.[1]) {
    const except = [...rem[1].matchAll(/第([一二三四五六七八九十]+)区/g)].map((x) =>
      kanjiNumber(x[1] ?? ""),
    );
    return [{ kind: "remainder", except, text: node.text }];
  }
  if (node.text.endsWith("管内")) {
    // 管轄区域の中をさらに町名で限っている場合は、その町名で判別できる
    if (node.children.length === 0) return [{ kind: "office", name: node.text }];
    return node.children.flatMap(parsePart);
  }
  // 「〇〇支所管内（…に限る。）」「…（…を除く。）」：管轄区域を番地などで限ったもの。町名では判別できない
  if (/^[^（]+管内（.+）$/.test(node.text) && node.children.length === 0)
    return [{ kind: "office", name: node.text }];
  const towns = splitTopLevel(node.text).map(parseTownRef);
  return [{ kind: "towns", towns, text: node.text }, ...node.children.flatMap(parsePart)];
}

/**
 * 別表第一の区域を、郵便番号データの市区町村ごとの「どの区がどこまで含むか」に直す。
 * @param munisByPref 都道府県コード → 郵便番号データの市区町村名
 */
export function buildCoverage(
  rows: SingleMemberRow[],
  munisByPref: Map<string, Set<string>>,
  bureauAreas: BureauAreas = new Map(),
  townAliases: TownAliases = new Map(),
): CoverageIndex {
  const byMuni = new Map<string, MuniCoverage[]>();
  const bureaus: CoverageIndex["bureaus"] = [];
  const renamed: CoverageIndex["renamed"] = [];
  const warnings: string[] = [];
  /** 指定都市・郡（都道府県コード + ":" + 名前）→ その一部でも含む区 */
  const parentDistricts = new Map<string, Set<DistrictKey>>();

  for (const row of rows) {
    const pref = prefByName(row.prefName);
    const district = districtKey(pref.code, row.number);
    const munis = munisByPref.get(pref.code) ?? new Set<string>();
    const byNorm = new Map([...munis].map((m) => [normalizeName(m), m]));
    const add = (muni: string, coverage: Coverage) => {
      const key = muniKey(pref.code, muni);
      const aliases = townAliases.get(key);
      const c: Coverage =
        coverage.kind === "towns" && aliases
          ? {
              ...coverage,
              towns: coverage.towns.map((t) => {
                const to = aliases.get(t.base);
                return to === undefined ? t : { ...t, base: normalizeTown(to) };
              }),
            }
          : coverage;
      byMuni.set(key, [...(byMuni.get(key) ?? []), { district, coverage: c }]);
    };

    const visit = (node: AreaNode, prefix: string) => {
      if (BUREAU.test(node.text)) {
        bureaus.push({ prefCode: pref.code, prefName: pref.name, name: node.text, district });
        return;
      }
      const name = normalizeName(prefix + node.text);
      const exact = byNorm.get(name);
      if (exact) {
        if (node.children.length === 0) add(exact, { kind: "whole" });
        else for (const c of node.children.flatMap(parsePart)) add(exact, c);
        return;
      }
      // 指定都市（区に分かれる）や郡：郵便番号データでは「札幌市中央区」「石狩郡当別町」のように続けて書く
      const under = [...byNorm.entries()].filter(([n]) => n.startsWith(name)).map(([, m]) => m);
      if (under.length > 0) {
        const pk = muniKey(pref.code, name);
        parentDistricts.set(pk, new Set([...(parentDistricts.get(pk) ?? []), district]));
        if (node.children.length === 0) for (const m of under) add(m, { kind: "whole" });
        else for (const c of node.children) visit(c, prefix + node.text);
        return;
      }
      if (prefix !== "") {
        renamed.push({
          prefCode: pref.code,
          lawName: prefix + node.text,
          district,
          partial: node.children.length > 0,
        });
        return;
      }
      warnings.push(
        `${row.prefName}第${row.number}区：「${node.text}」に当たる市区町村が郵便番号データにありません`,
      );
    };
    for (const a of row.areas) visit(a, "");
  }

  // 名前が変わった区域：別表に名前のない今の区は、旧区のどの区域を含むか分からないので、
  // その指定都市・郡の一部でも含む区をすべて候補にする
  for (const r of renamed) {
    const parent = normalizeName(r.lawName.replace(/[^市郡]+$/, ""));
    const districts = parentDistricts.get(muniKey(r.prefCode, parent)) ?? new Set([r.district]);
    for (const m of munisByPref.get(r.prefCode) ?? []) {
      if (!normalizeName(m).startsWith(parent)) continue;
      const key = muniKey(r.prefCode, m);
      const existing = byMuni.get(key) ?? [];
      if (existing.some((e) => e.coverage.kind !== "renamed")) continue;
      const have = new Set(existing.map((e) => e.district));
      const added = [...districts]
        .filter((d) => !have.has(d))
        .map((d) => ({
          district: d,
          coverage: { kind: "renamed", lawName: r.lawName } as Coverage,
        }));
      byMuni.set(key, [...existing, ...added]);
    }
  }

  // 振興局・支庁の管内（所管区域の一覧があるもの）：一覧の市町村のうち、別表で名前を挙げて
  // 割り当てられていないものが、その管内を含む区に入る
  const byBureau = new Map<string, string>();
  for (const b of bureaus) {
    const listed = bureauAreas.get(muniKey(b.prefCode, bureauShortName(b.name, b.prefName)));
    if (!listed) continue;
    const munis = munisByPref.get(b.prefCode) ?? new Set<string>();
    for (const l of listed) {
      const hits = matchListedMunicipality(l, munis);
      // 指定都市は区ごとに当たる（「札幌市」→「札幌市中央区」…）。それ以外で複数に当たるのは同名の町村
      const city =
        hits.length > 1 && hits.every((h) => normalizeName(h).startsWith(normalizeName(l)));
      if (hits.length === 0 || (hits.length > 1 && !city)) {
        warnings.push(
          `${b.name}の所管区域「${l}」に当たる市町村が郵便番号データに${hits.length === 0 ? "ありません" : `複数あります（${hits.join("、")}）`}`,
        );
        continue;
      }
      for (const m of hits) {
        const key = muniKey(b.prefCode, m);
        const other = byBureau.get(key);
        if (other !== undefined && other !== b.name) {
          warnings.push(`「${m}」が${other}と${b.name}の両方の所管区域にあります`);
          continue;
        }
        byBureau.set(key, b.name);
        if (byMuni.has(key)) continue; // 別表で名前を挙げて割り当て済み（市など）
        byMuni.set(key, [
          { district: b.district, coverage: { kind: "bureau", name: b.name, listed: true } },
        ]);
      }
    }
  }

  // 所管区域の一覧がない管内：同じ都道府県で、名前で割り当てられなかった市町村がそこに入る。
  // 管内を含む区が1つだけなら、その区に決まる。複数あれば、管内ごとの市町村の一覧が別に必要
  const bureauPrefs = new Set(bureaus.map((b) => b.prefCode));
  for (const prefCode of bureauPrefs) {
    const inPref = bureaus.filter((b) => b.prefCode === prefCode);
    const districts = new Set(inPref.map((b) => b.district));
    const hasLists = inPref.some((b) =>
      bureauAreas.has(muniKey(prefCode, bureauShortName(b.name, b.prefName))),
    );
    for (const m of munisByPref.get(prefCode) ?? []) {
      const key = muniKey(prefCode, m);
      if (byMuni.has(key)) continue;
      if (hasLists) warnings.push(`「${m}」は別表にも振興局・支庁の所管区域の一覧にもありません`);
      if (districts.size === 1) {
        const [only] = districts;
        const name = inPref.map((b) => b.name).join("・");
        if (only)
          byMuni.set(key, [{ district: only, coverage: { kind: "bureau", name, listed: false } }]);
      } else {
        byMuni.set(
          key,
          [...districts].map((d) => ({
            district: d,
            coverage: { kind: "office", name: "振興局・支庁の管内" } as Coverage,
          })),
        );
      }
    }
  }
  return { byMuni, bureaus, renamed, warnings };
}

export type Reason =
  | "whole-municipality"
  | "town"
  | "split-by-chome"
  | "split-by-office"
  | "unnamed-town"
  | "bureau-area"
  | "bureau-unresolved"
  | "renamed-area"
  | "unlisted-town"
  /** 別表に名前がなく、令和2年国勢調査の町丁・字の一覧にある別の町なので、「第N区に属しない区域」の区にした */
  | "census-town"
  /** 条例で、受け持つ支所の町名にある（offices.ts） */
  | "office-town"
  /** 条例の支所の町名になく、国勢調査にある町なので、本庁の区にした（offices.ts） */
  | "office-rest"
  | "not-found";

export interface PostalDistricts {
  postalCode: string;
  candidates: DistrictKey[];
  /** 候補が複数・見つからない理由（1つに決まったときは決まり方） */
  reasons: Reason[];
}

/**
 * 国勢調査の町名で、別表に名前のない町域を決められる市区町村か：別表が町名を挙げ、残りを「第N区に属しない区域」とし、
 * 本庁・支所の管内では分けていない（管内で分かれる所は、町名だけでは決められない）
 */
export function usesCensusTowns(entries: readonly MuniCoverage[]): boolean {
  const kinds = new Set(entries.map((e) => e.coverage.kind));
  return kinds.has("towns") && kinds.has("remainder") && !kinds.has("office");
}

/**
 * 国勢調査の町丁・字の名前（市区町村ごと。キーは muniKey、値は別表の町名と同じ形の町名）のうち、
 * 別表の町名（丁目を除いた町名）がすべてその一覧にある市区町村のものだけを残す（別表が国勢調査と同じ町名で書かれているしるし）。
 * 一覧にない別表の町名がある市区町村は、名前の書き方や区切り方が違うので使わない。
 * 一覧のうち、別表が挙げる町の中の字（「一庫字北中島」：別表の「一庫」の一部）は、別の町ではないので除く
 */
export function alignedCensusTowns(
  index: CoverageIndex,
  census: ReadonlyMap<string, ReadonlySet<string>>,
): {
  aligned: Map<string, ReadonlySet<string>>;
  misaligned: { muni: string; missing: string[] }[];
} {
  const aligned = new Map<string, ReadonlySet<string>>();
  const misaligned: { muni: string; missing: string[] }[] = [];
  for (const [muni, entries] of index.byMuni) {
    if (!usesCensusTowns(entries)) continue;
    const listed = [
      ...new Set(
        entries.flatMap((e) =>
          e.coverage.kind === "towns" ? e.coverage.towns.map((t) => t.base) : [],
        ),
      ),
    ];
    const names = census.get(muni);
    if (!names) continue;
    const missing = listed.filter((b) => !names.has(b)).sort();
    if (missing.length > 0) {
      misaligned.push({ muni, missing });
      continue;
    }
    aligned.set(
      muni,
      new Set([...names].filter((n) => !listed.some((b) => n.startsWith(`${b}字`)))),
    );
  }
  return { aligned, misaligned };
}

/**
 * 郵便番号データの1行（町域）の小選挙区の候補。
 * census は alignedCensusTowns で残した国勢調査の町名（別表に名前のない町域を決めるのに使う）。
 * officeTowns は、条例の支所の受け持ちの町名（別表が「〇〇支所管内」で区を分けている市区町村）
 */
export function resolveTown(
  t: JapanPostTown,
  index: CoverageIndex,
  census: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
  officeTowns: ReadonlyMap<string, OfficeTowns> = new Map(),
): { candidates: Set<DistrictKey>; reason: Reason } {
  const muni = muniKey(t.prefCode, t.municipalityName);
  const entries = index.byMuni.get(muni) ?? [];
  const all = new Set(entries.map((e) => e.district));
  if (all.size === 0) return { candidates: all, reason: "not-found" };
  if (all.size === 1)
    return {
      candidates: all,
      reason: entries.some((e) => e.coverage.kind === "bureau")
        ? "bureau-area"
        : "whole-municipality",
    };
  if (entries.some((e) => e.coverage.kind === "office" && e.coverage.name === "振興局・支庁の管内"))
    return { candidates: all, reason: "bureau-unresolved" };
  if (entries.some((e) => e.coverage.kind === "renamed"))
    return { candidates: all, reason: "renamed-area" };
  if (t.kind !== "named") return { candidates: all, reason: "unnamed-town" };

  const town = normalizeTown(t.town);
  const full = new Set<DistrictKey>();
  const partial = new Set<DistrictKey>();
  const remainders = new Set<DistrictKey>();
  const offices = new Set<DistrictKey>();
  for (const e of entries) {
    const c = e.coverage;
    if (c.kind === "towns") {
      for (const ref of c.towns) {
        if (ref.base !== town) continue;
        if (ref.chome === null && !ref.qualified) full.add(e.district);
        else partial.add(e.district);
      }
    } else if (c.kind === "remainder") remainders.add(e.district);
    else if (c.kind === "office") offices.add(e.district);
    else if (c.kind === "whole" || c.kind === "bureau") full.add(e.district);
  }

  if (full.size === 1 && partial.size === 0) return { candidates: full, reason: "town" };
  if (full.size === 0 && partial.size === 0) {
    // 別表に名前のない町域。国勢調査の町丁・字の一覧にある町なら、別表が挙げる町とは別の町なので、
    // 「第N区に属しない区域」の区に決める（別表の町名がすべて一覧にある市区町村だけ）
    if (offices.size === 0 && remainders.size === 1 && census.get(muni)?.has(town))
      return { candidates: remainders, reason: "census-town" };
    // 支所の管内で分かれている市区町村は、条例の受け持ちの町名で決める
    const byOffice = officeTowns.get(muni);
    const d = offices.size > 0 && byOffice ? districtByOffice(town, byOffice) : null;
    if (d) return { candidates: new Set([d.district]), reason: d.how };
    // それ以外は、「第N区に属しない区域」の区に入るとは限らない（別表のあとにできた町名・
    // 表記の違いなど）ので、その市区町村を含む区をすべて候補にする
    return { candidates: all, reason: offices.size > 0 ? "split-by-office" : "unlisted-town" };
  }
  if (partial.size > 0) {
    return {
      candidates: new Set([...full, ...partial, ...remainders, ...offices]),
      reason: "split-by-chome",
    };
  }
  return { candidates: full, reason: "split-by-chome" };
}

export interface UnmatchedTownRef {
  /** muniKey(都道府県コード, 郵便番号データの市区町村名) */
  muni: string;
  district: DistrictKey;
  /** 別表の町名（原文） */
  raw: string;
}

/**
 * 別表の町名のうち、その市区町村の郵便番号データのどの町域にも当たらないもの。
 * 表記の違いで当たらないと、その町域は別表に名前のない町域として扱われ、区が決まらなくなる。
 * また、別表やデータの書き方が変わったしるしでもあるので、取り込みで確かめる
 */
export function unmatchedTownRefs(
  index: CoverageIndex,
  towns: JapanPostTown[],
): UnmatchedTownRef[] {
  const names = new Map<string, Set<string>>();
  for (const t of towns) {
    if (t.kind !== "named") continue;
    const key = muniKey(t.prefCode, t.municipalityName);
    names.set(key, (names.get(key) ?? new Set<string>()).add(normalizeTown(t.town)));
  }
  const out: UnmatchedTownRef[] = [];
  for (const [muni, entries] of index.byMuni) {
    for (const e of entries) {
      if (e.coverage.kind !== "towns") continue;
      for (const ref of e.coverage.towns)
        if (!names.get(muni)?.has(ref.base)) out.push({ muni, district: e.district, raw: ref.raw });
    }
  }
  return out;
}

/** 郵便番号ごとにまとめる（1つの郵便番号が複数の町域を表すことがある） */
export function resolvePostal(
  towns: JapanPostTown[],
  index: CoverageIndex,
  census: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
  officeTowns: ReadonlyMap<string, OfficeTowns> = new Map(),
): PostalDistricts[] {
  const byPostal = new Map<string, { candidates: Set<DistrictKey>; reasons: Set<Reason> }>();
  for (const t of towns) {
    const r = resolveTown(t, index, census, officeTowns);
    const cur = byPostal.get(t.postalCode) ?? { candidates: new Set(), reasons: new Set() };
    for (const d of r.candidates) cur.candidates.add(d);
    cur.reasons.add(r.reason);
    byPostal.set(t.postalCode, cur);
  }
  return [...byPostal.entries()]
    .map(([postalCode, v]) => ({
      postalCode,
      candidates: [...v.candidates].sort(compareDistrictKey),
      reasons: [...v.reasons].sort(),
    }))
    .sort((a, b) => a.postalCode.localeCompare(b.postalCode));
}

export function compareDistrictKey(a: DistrictKey, b: DistrictKey): number {
  const [pa = "", na = "0"] = a.split("-");
  const [pb = "", nb = "0"] = b.split("-");
  return pa.localeCompare(pb) || Number(na) - Number(nb);
}
