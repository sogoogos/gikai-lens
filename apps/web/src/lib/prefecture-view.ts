/**
 * 都道府県のページと、その共有用の画像（scripts/postbuild.ts）で同じ計算を使うもの。
 */
import type { Chamber, District, Prefecture } from "@gikai-lens/schema";
import { currentDistricts, dissolutionOf, ds, hasMemberData } from "./data.ts";

const kokkai = ds.chambers.filter((c) => c.assemblyId === "kokkai");

export interface PrefectureSection {
  chamber: Chamber;
  /** 解散中は、解散したときの議員（決定事項47②） */
  membersWord: string;
  /** 小選挙区・参議院の選挙区 */
  local: District[];
  blocks: District[];
}

/** 院ごとの、その都道府県の選挙区と比例代表ブロック */
export function prefectureSections(prefecture: Prefecture): PrefectureSection[] {
  return kokkai.map((chamber) => {
    const here = currentDistricts.filter(
      (d) => d.chamberId === chamber.id && d.prefCodes.includes(prefecture.code),
    );
    return {
      chamber,
      membersWord: dissolutionOf(chamber) ? "解散したときの議員" : "現職の議員",
      local: here
        .filter((d) => d.kind === "single-member" || d.kind === "councillor-prefectural")
        .sort((a, b) => (a.number ?? 0) - (b.number ?? 0)),
      blocks: here.filter((d) => d.kind === "pr-block"),
    };
  });
}

/** 「現職」と書く所の文。解散中の院があれば、どの院が解散したときの議員かを書く（決定事項47②） */
export function prefectureMembersText(current: string): string {
  const dissolved = kokkai.filter((c) => dissolutionOf(c)).map((c) => c.name);
  return dissolved.length > 0 ? `国会議員（${dissolved.join("・")}は解散したときの議員）` : current;
}

/**
 * 画像に書く行：院ごとに、選挙区とブロック。ブロックは行を分ける（1行だと、LINE の正方形の切り取りで両端が欠ける）。
 * 小選挙区は数だけを書く（「小選挙区5」だと第5区と読めるので「全5区」）
 */
export function prefectureImageLines(prefecture: Prefecture): string[] {
  return prefectureSections(prefecture).flatMap(({ chamber, local, blocks }) => {
    const single = local.filter((d) => d.kind === "single-member").length;
    const parts = [
      ...(single > 0 ? [`小選挙区（全${single}区）`] : []),
      ...local.filter((d) => d.kind !== "single-member").map((d) => d.name),
      ...blocks.map((d) => d.name),
    ];
    return parts.map((part, i) => (i === 0 ? `${chamber.name}：${part}` : part));
  });
}

/** 画像の下に書く、ページに載せているもの（解散中は、正方形の切り取りに1行で収まるように短く書く） */
export function prefectureContents(): string {
  if (!kokkai.some(hasMemberData)) return "選挙区の一覧";
  const dissolved = kokkai.filter((c) => dissolutionOf(c)).map((c) => c.name);
  return dissolved.length > 0
    ? `選挙区と議員（${dissolved.join("・")}は解散時）の一覧`
    : "選挙区と現職の国会議員の一覧";
}
