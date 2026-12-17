/**
 * 読み取り済みの収支報告書の PDF が、届出先のサイトで差し替わっていないかを確かめる（#78・決定事項31・41）。
 * 団体が訂正を届け出ると、PDF が差し替わる。古い数値を載せ続けないように、夜間の取り込みのあとに少しずつ確かめ、
 * 変わっていれば Pull Request の本文に書く（読み直しは費用がかかるので、運営者が「政治資金の取り込み」で動かす）。
 *
 * PDF は、ハッシュを計算するためだけに取得し、保存しない。中身は読まず、Claude にも送らない。
 */
import { createHash } from "node:crypto";
import type { Dataset, FundReport, PoliticalOrganization } from "@gikai-lens/schema";
import type { PoliteFetcher } from "../fetch/http.ts";
import { errorDetail, type FundsOffice, type LocatedReport } from "./funds.ts";

/** 全部の報告書を、この日数で1回りする */
export const RECHECK_DAYS = 30;

export type RecheckResult =
  | { personId: string; kind: "same" }
  /** 差し替わっている、または一覧からなくなった */
  | { personId: string; kind: "changed"; detail: string }
  | { personId: string; kind: "failed"; detail: string };

type Target = { org: PoliticalOrganization; report: FundReport };

/**
 * 確かめる報告書（いちばん新しい年分で、読んだ PDF のハッシュがあるもの）。届出先ごとにまとめて並べ、days 回に等分する
 * （1晩に読む一覧のページを少なくするため）。turn は何回目か（0〜days-1）。turn が null なら全部
 */
export function recheckTargets(
  ds: Pick<Dataset, "fundReports" | "politicalOrganizations">,
  turn: number | null,
  days = RECHECK_DAYS,
): Target[] {
  const year = Math.max(0, ...ds.fundReports.map((r) => r.year));
  const orgById = new Map(ds.politicalOrganizations.map((o) => [o.id, o]));
  const officeOf = (o: PoliticalOrganization) =>
    o.filedWith.kind === "minister" ? "00" : o.filedWith.prefCode;
  const num = (o: PoliticalOrganization) => Number(o.personId.replace(/\D/g, ""));
  const all = ds.fundReports
    .flatMap((report) => {
      const org = orgById.get(report.orgId);
      return report.year === year && report.pdf && org ? [{ org, report }] : [];
    })
    .sort((a, b) => officeOf(a.org).localeCompare(officeOf(b.org)) || num(a.org) - num(b.org));
  return turn === null ? all : all.filter((_, i) => Math.floor((i * days) / all.length) === turn);
}

/** その日が何回目か（日本時間の日付から決める。どこにも記録しなくて済むように） */
export function recheckTurn(today: string, days = RECHECK_DAYS): number {
  return Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000) % days;
}

export async function recheckFundReports(
  targets: readonly Target[],
  args: {
    fetcher: PoliteFetcher;
    /** 届出先の一覧を開く（1回の実行で1度だけ） */
    officeOf: (org: PoliticalOrganization, year: number) => Promise<FundsOffice>;
    personName: (personId: string) => string;
  },
): Promise<RecheckResult[]> {
  const out: RecheckResult[] = [];
  for (const { org, report } of targets) {
    const { personId } = org;
    let hit: LocatedReport | null = null;
    try {
      const office = await args.officeOf(org, report.year);
      hit = await office.locate(org, args.personName(personId));
      if (hit.kind !== "found") {
        out.push({
          personId,
          kind: "changed",
          detail: `一覧で報告書を決められなくなった（${hit.kind === "absent" ? hit.note : hit.detail}）`,
        });
        continue;
      }
      const { body } = await args.fetcher.get(hit.pdfUrl);
      const digest = createHash("sha256").update(body).digest("hex");
      out.push(
        digest === report.pdf?.sha256
          ? { personId, kind: "same" }
          : {
              personId,
              kind: "changed",
              detail: `PDF が、${report.checkedOn} に読んだものと違う${hit.note ? `（${hit.note.replace(/。$/, "")}）` : ""}`,
            },
      );
    } catch (e) {
      const detail =
        hit?.kind === "found" ? errorDetail(e, hit) : e instanceof Error ? e.message : String(e);
      out.push({ personId, kind: "failed", detail });
    }
  }
  return out;
}

/** 夜間の取り込みの Pull Request の本文に足す注意（なければ空） */
export function recheckNotes(
  results: readonly RecheckResult[],
  ds: Pick<Dataset, "politicalOrganizations">,
  personName: (personId: string) => string,
): string[] {
  const orgOf = new Map(ds.politicalOrganizations.map((o) => [o.personId, o]));
  const notes: string[] = [];
  for (const kind of ["minister", "prefecture"] as const) {
    const changed = results.flatMap((r) =>
      r.kind === "changed" && orgOf.get(r.personId)?.filedWith.kind === kind ? [r] : [],
    );
    if (changed.length === 0) continue;
    const who = changed.map(
      (r) =>
        `${personName(r.personId)}（${r.personId}）・${orgOf.get(r.personId)?.name}：${r.detail}`,
    );
    notes.push(
      `収支報告書が差し替わっている：${who.join("／")}。Actions の「政治資金の取り込み」を、office を ${kind}、only を ${changed.map((r) => r.personId).join(",")}、redo をオンにして動かすと読み直す`,
    );
  }
  const failed = results.filter((r) => r.kind === "failed");
  if (failed.length > 0)
    notes.push(
      `収支報告書が差し替わっていないかを確かめられなかった：${failed.map((r) => `${personName(r.personId)}（${r.personId}）：${r.detail}`).join("／")}（${RECHECK_DAYS}日後にまた確かめる）`,
    );
  return notes;
}
