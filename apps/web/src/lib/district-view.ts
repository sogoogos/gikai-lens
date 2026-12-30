/**
 * 選挙区のページと、その共有用の画像（scripts/postbuild.ts）で同じ計算を使うもの。
 */
import type { District, DistrictKind, Election } from "@gikai-lens/schema";
import { textUnits } from "./committee-view.ts";
import {
  chamberById,
  currentMembers,
  dissolutionOf,
  ds,
  get,
  hasMemberData,
  prefByCode,
} from "./data.ts";

export const DISTRICT_KIND_LABEL: Record<DistrictKind, string> = {
  "single-member": "小選挙区",
  "pr-block": "比例代表ブロック",
  "councillor-prefectural": "選挙区（参議院）",
  "councillor-national-pr": "比例代表（全国）",
  local: "選挙区",
};

/** いまの議員（解散中は、解散したときの議員） */
export const districtMembers = (district: District) =>
  currentMembers(get(chamberById, district.chamberId)).filter(
    (m) => m.districtId.value === district.id,
  );

/** 候補者ごとの結果がある回（新しい順） */
export function districtResultElections(district: District): Election[] {
  const ids = new Set(
    ds.candidateResults.filter((r) => r.districtId === district.id).map((r) => r.electionId),
  );
  return ds.elections.filter((e) => ids.has(e.id)).sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** 現職も区割りもないページ（廃止された区など）は中身が乏しいので検索に載せない */
export const districtIsThin = (district: District): boolean =>
  districtMembers(district).length === 0 && (district.municipalities.value ?? []).length === 0;

/** 共有用の画像を作る選挙区か（廃止された区と、中身の乏しいページには作らず、共通の画像を使う） */
export const districtHasImage = (district: District): boolean =>
  !district.abolished && !districtIsThin(district);

/**
 * 名前を「・」でつないで、幅（全角の字数）に収まる行に分ける。名前の途中では切らない。
 * maxLines に収まらないときは、最後の行を「ほか○（unit）」で終える
 */
export function nameLines(
  names: readonly string[],
  maxUnits: number,
  maxLines: number,
  unit: string,
): string[] {
  const pack = (parts: readonly string[]) => {
    const lines: string[] = [];
    for (const part of parts) {
      const last = lines.at(-1);
      if (last !== undefined && textUnits(`${last}・${part}`) <= maxUnits)
        lines[lines.length - 1] = `${last}・${part}`;
      else lines.push(part);
    }
    return lines;
  };
  const all = pack(names);
  if (all.length <= maxLines) return all;
  for (let shown = names.length - 1; shown > 0; shown--) {
    const lines = pack(names.slice(0, shown));
    const last = `${lines.at(-1)} ほか${names.length - shown}${unit}`;
    if (lines.length <= maxLines && textUnits(last) <= maxUnits)
      return [...lines.slice(0, -1), last];
  }
  return [`${names.length}${unit}`];
}

/** 画像に書く区域の行（「一部」の市区町村は、ページと同じく「（一部）」を付ける） */
export function districtAreaLines(district: District, maxUnits: number): string[] {
  const munis = district.municipalities.value ?? [];
  if (munis.length > 0)
    return nameLines(
      munis.map((m) => `${m.name}${m.partial ? "（一部）" : ""}`),
      maxUnits,
      2,
      "市区町村",
    );
  // 参議院の選挙区は、名前に都道府県が入っている
  if (district.kind !== "pr-block") return [];
  return nameLines(
    district.prefCodes.map((code) => prefByCode.get(code)?.name ?? code),
    maxUnits,
    2,
    "都道府県",
  );
}

/** 画像の下に書く、ページに載せているもの。ページにあるものだけを書く。氏名は書かない */
export function districtContents(district: District): string | null {
  const chamber = get(chamberById, district.chamberId);
  const byCandidate =
    district.kind === "single-member" || district.kind === "councillor-prefectural";
  const items = [
    (district.municipalities.value ?? []).length > 0 && "区割り",
    byCandidate && districtResultElections(district).length > 1
      ? "歴代の当選者"
      : hasMemberData(chamber) &&
        districtMembers(district).length > 0 &&
        (dissolutionOf(chamber) ? "解散したときの議員" : "現職議員"),
  ].filter((x) => x !== false);
  return items.length > 0 ? `${items.join("と")}を出典つきで掲載` : null;
}
