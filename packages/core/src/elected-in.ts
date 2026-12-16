/**
 * 当選した回（決定事項39）。衆議院のサイトは総選挙の回次を、参議院のサイトは当選した年を載せている
 */
import type { CandidateResult, ElectedIn } from "@gikai-lens/schema";

/** 総選挙の回次で書かれた、当選した回 */
export type ElectedTermEntry = Extract<ElectedIn, { term: number }>;

/** 総選挙の回次で書かれたもの（衆議院）だけ */
export const electedTermsOf = (electedIn: readonly ElectedIn[] | null | undefined) =>
  (electedIn ?? []).flatMap((x): ElectedTermEntry[] => ("term" in x ? [x] : []));

/** 当選した年で書かれたもの（参議院）だけ */
export const electedYearsOf = (electedIn: readonly ElectedIn[] | null | undefined) =>
  (electedIn ?? []).flatMap((x) => ("year" in x ? [x.year] : []));

/** 画面に出す、当選した回1つずつの文：「第46回」「第48回の後の繰上当選」「2016年」 */
export function electedInLabels(electedIn: readonly ElectedIn[]): string[] {
  return electedIn.map((x) => {
    if ("year" in x) return `${x.year}年`;
    const round = `第${x.term}回`;
    if (x.via === "by-election") return `${round}の後の補欠選挙`;
    if (x.via === "replacement") return `${round}の後の繰上当選`;
    return round;
  });
}

/** 配布データに出す文：「第46回・第47回・第48回の後の繰上当選」「2016年・2022年」 */
export const electedInText = (electedIn: readonly ElectedIn[]) =>
  electedInLabels(electedIn).join("・");

/**
 * 候補者の行が、衆議院のサイトの「当選した回」と食い違わないか：
 * - 当選の行（比例復活を含む）は、総選挙で当選した回だけ。落選の行は、当選した回ではない回だけ
 * - 小選挙区の「新」は、それより前に当選した回がないとき、「前」「元」は、あるときだけ
 */
export function agreesWithElectedTerms(
  r: Pick<CandidateResult, "elected" | "prWinner" | "status">,
  term: number,
  electedTerms: readonly ElectedTermEntry[],
): boolean {
  const won = r.elected || r.prWinner === true;
  if (won !== electedTerms.some((x) => x.term === term && x.via === "general")) return false;
  const before = electedTerms.some((x) => x.term < term);
  return r.status === null || (r.status === "new" ? !before : before);
}
