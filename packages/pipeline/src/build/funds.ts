/**
 * 資金管理団体の収支報告書を読み取る（#78・docs/plan.md の決定事項31）。夜間の取り込みとは別に、定期公表のあとに運営者が動かす。
 *
 * 1. 届出先（総務大臣か、都道府県の選挙管理委員会か）の公表の一覧から、衆議院議員の資金管理団体の報告書の PDF を探す
 *    （探し方は届出先ごとに build/fund-offices.ts）
 * 2. PDF を取得し（data/raw には保存しない）、手元の OCR でページを見分け、その2・その13 と、その3〜その6 の合計の帯を作る
 * 3. Claude に送って読み、照合する。照合がすべて合ったものだけ数値を載せる
 * 4. PDF と画像は、読んだらすぐ消す。出典には URL とハッシュだけを残す
 *
 * 個人の寄附の明細などのページは送らない。OCR で読んだ文字は、見分けと位置のためだけに使い、保存も出力もしない。
 */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Dataset,
  FundReport,
  FundReportValues,
  PoliticalOrganization,
  Source,
} from "@gikai-lens/schema";
import type { PoliteFetcher } from "../fetch/http.ts";
import { isAuthError } from "../funds/client.ts";
import {
  type FundsClient,
  type IncomeBand,
  readIncomeBands,
  readSummary,
  type SummaryRead,
  type Usage,
} from "../funds/extract.ts";
import { ocr, pageCount, renderPage } from "../funds/ocr.ts";
import {
  type BandRead,
  bandRows,
  chooseBandRead,
  classifyPage,
  findTotalBand,
  type IncomeSection,
} from "../funds/pages.ts";
import { type IncomeBandRead, reconcile } from "../funds/reconcile.ts";
import { CHAMBER_IDS } from "../normalize/kokkai-districts.ts";

/** 見分けに使うページの上の部分（150dpi の A4 横は 1754×1240。その上 25%） */
const TOP_CROP = { x: 0, y: 0, w: 1754, h: 310 };
/** 帯を探すときに試す解像度（OCR の読み違いは解像度で変わる） */
const BAND_DPIS = [200, 150, 250, 175, 300];
/** その13 が見つからなかったときに読み直す、ページの上の部分（200dpi の A4 横は 2339×1654。その上 40%） */
const TOP_RETRY = { dpi: 200, crop: { x: 0, y: 0, w: 2339, h: 660 } };

/** 報告書の場所。見つからなければ、その理由 */
export type LocatedReport =
  | {
      kind: "found";
      pdfUrl: string;
      source: Source;
      /** 出典の URL が PDF そのものでない（サイトのリンクの決まりに合わせた） */
      notLinked?: true;
      /** 探したときに分かったこと（Pull Request の説明に書く） */
      note?: string;
    }
  /** 公表の一覧にない・取り込めない（その理由を記録する） */
  | { kind: "absent"; status: "not-found" | "not-collected"; source: Source; note: string }
  /** 決められない（記録しない。一覧のページの登録などを直して、もう一度動かす） */
  | { kind: "unresolved"; detail: string };

/** 届出先ごとの、公表の一覧と報告書の探し方（build/fund-offices.ts） */
export interface FundsOffice {
  year: number;
  /** 公表の名前（報告の見出しに使う） */
  title: string;
  /** 何を読むか（報告に書く） */
  what: string;
  covers: (org: PoliticalOrganization) => boolean;
  locate: (org: PoliticalOrganization, personName: string) => Promise<LocatedReport>;
}

export interface FundsContext {
  fetcher: PoliteFetcher;
  office: FundsOffice;
  today: string;
  /** null なら Claude に送らない（ページの見分けと帯の確かめだけ） */
  client: FundsClient | null;
  /** 読む団体の数の上限（議員の番号の小さい順） */
  limit?: number;
  /** この人の団体だけ */
  only?: ReadonlySet<string>;
  /** 同じ年分の結果があっても読み直す */
  redo?: boolean;
  /** 同じ年分の結果が「合わない」（mismatch）のものだけ読み直す */
  retryMismatch?: boolean;
}

/** 1団体の処理の記録（Pull Request の説明に使う。OCR の文字は入れない） */
export interface FundLog {
  personId: string;
  personName: string;
  orgName: string;
  filedWith: PoliticalOrganization["filedWith"];
  status: FundReport["status"] | "skipped" | "dry-run" | "error";
  detail: string;
  values?: FundReportValues;
  corrections?: string[];
  failedChecks?: { label: string; stated: number | null; computed: number | null }[];
  usage?: Usage;
  /** Claude に送らずに確かめたとき、収入のページの帯をすべて送れるか */
  sendable?: boolean;
}

export interface FundsResult {
  office: Pick<FundsOffice, "year" | "title" | "what">;
  reports: FundReport[];
  sources: Source[];
  logs: FundLog[];
  usage: Usage;
  /** 認証を断られて途中で止めたとき、その理由（それまでに読めた分は reports にある） */
  stopped?: string;
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** 衆議院議員の資金管理団体のうち、今回読むもの */
function targets(ds: Dataset, ctx: FundsContext) {
  const { year } = ctx.office;
  const current = new Set(
    ds.memberships
      .filter((m) => m.chamberId === CHAMBER_IDS.shugiin && m.to === null)
      .map((m) => m.personId),
  );
  const done = new Set(
    ds.fundReports
      .filter((r) => r.year === year && !(ctx.retryMismatch && r.status === "mismatch"))
      .map((r) => r.orgId),
  );
  const num = (id: string) => Number(id.replace(/\D/g, ""));
  return ds.politicalOrganizations
    .filter(
      (o) =>
        o.kind === "fund-management" &&
        ctx.office.covers(o) &&
        current.has(o.personId) &&
        (!ctx.only || ctx.only.has(o.personId)),
    )
    .sort((a, b) => num(a.personId) - num(b.personId))
    .map((org) => ({ org, done: done.has(org.id) }));
}

/** PDF からページを見分け、送る画像を作る */
async function preparePages(pdf: string, dir: string) {
  const pages = await pageCount(pdf);
  let summary = 0;
  let expenditure = 0;
  const income: { page: number; section: IncomeSection }[] = [];
  for (let p = 1; p <= pages; p++) {
    const top = await ocr(await renderPage(pdf, p, 150, join(dir, `top-${p}`), TOP_CROP));
    const k = classifyPage(top, p);
    if (k.kind === "summary" && summary === 0) summary = p;
    else if (k.kind === "income") income.push({ page: p, section: k.section });
    else if (k.kind === "expenditure") {
      expenditure = p;
      break; // 支出の総括表より後ろ（支出の明細・資産等）は使わない
    }
  }
  // その13 が見つからなければ、その2 より後ろのページの上の部分を、高い解像度で広く読み直す
  if (expenditure === 0 && summary > 0)
    for (let p = summary + 1; p <= pages && expenditure === 0; p++) {
      const top = await ocr(
        await renderPage(pdf, p, TOP_RETRY.dpi, join(dir, `retry-${p}`), TOP_RETRY.crop),
      );
      if (classifyPage(top, p).kind === "expenditure") expenditure = p;
    }
  const bands: IncomeBand[] = [];
  const skipped: number[] = [];
  for (const { page, section } of income.filter((x) => x.page > summary)) {
    // 最初に帯が見つかった解像度で確かめを通れば、それを送る。通らなければ、ほかの解像度でも読み、
    // 帯の位置が同じで、通らなかった行がどれも目印の行の読み違いと分かるときだけ送る（chooseBandRead）
    const reads: (BandRead & { dpi: number; band: { y: number; h: number }; width: number })[] = [];
    for (const dpi of BAND_DPIS) {
      const full = await ocr(await renderPage(pdf, page, dpi, join(dir, `full-${page}-${dpi}`)));
      const band = findTotalBand(full, section);
      if (!band) continue;
      const rows = bandRows(full, band);
      reads.push({ dpi, band, width: full.width, top: band.y / full.height, rows });
      if (reads.length === 1 && rows.every((r) => r.ok)) break;
    }
    const chosen = reads[chooseBandRead(reads) ?? -1];
    if (!chosen) {
      skipped.push(page);
      continue;
    }
    const crop = { x: 0, y: chosen.band.y, w: chosen.width, h: chosen.band.h };
    const png = await renderPage(
      pdf,
      page,
      chosen.dpi,
      join(dir, `total-${page}-${chosen.dpi}`),
      crop,
    );
    bands.push({ page, section, total: await readFile(png) });
  }
  return { pages, summary, expenditure, income: income.map((x) => x.page), bands, skipped };
}

function valuesOf(s: SummaryRead, sections: Record<IncomeSection, number>): FundReportValues {
  return {
    summary: s.summary,
    income: {
      // 照合の式にかからない欄（員数・特定寄附・あっせん）は載せない
      membershipFees: s.membershipFees.amount,
      donations: {
        individual: s.donations.individual,
        corporate: s.donations.corporate,
        politicalOrg: s.donations.politicalOrg,
        subtotal: s.donations.subtotal,
        partyAnonymous: s.donations.partyAnonymous,
        total: s.donations.total,
      },
      business: sections[3],
      loans: sections[4],
      grants: sections[5],
      other: sections[6],
    },
    expenditure: { ordinary: s.ordinary, political: s.political, total: s.expenditureTotal },
  };
}

type FoundReport = Extract<LocatedReport, { kind: "found" }>;

/** 読んだ報告書の情報（データに残すもの）。PDF にリンクしない届出先なら、その印を付ける */
export function pdfInfoOf(
  hit: Pick<FoundReport, "notLinked">,
  sha256: string,
  p: { pages: number; summary: number; expenditure: number; income: number[]; bandPages: number[] },
): NonNullable<FundReport["pdf"]> {
  return {
    sha256,
    pages: p.pages,
    ...(hit.notLinked ? { notLinked: hit.notLinked } : {}),
    read: {
      summary: p.summary,
      expenditure: p.expenditure,
      income: p.income,
      incomeBands: p.bandPages,
    },
  };
}

/**
 * 失敗の理由（Pull Request の本文に出る）。PDF に直接リンクしない届出先では、取得の失敗の文に入る PDF の URL を除く
 */
export function errorDetail(e: unknown, hit: Pick<FoundReport, "notLinked" | "pdfUrl">): string {
  const detail = e instanceof Error ? e.message : String(e);
  return hit.notLinked ? detail.replaceAll(hit.pdfUrl, "（報告書の PDF）") : detail;
}

/** 読み取った結果を、前の結果と合わせる。使われなくなった報告書・一覧の出典は除く */
export function mergeFundReports(
  prev: Pick<Dataset, "fundReports" | "sources">,
  result: Pick<FundsResult, "reports" | "sources">,
): Pick<Dataset, "fundReports" | "sources"> {
  const replaced = new Set(result.reports.map((r) => r.id));
  const fundReports = [
    ...prev.fundReports.filter((r) => !replaced.has(r.id)),
    ...result.reports,
  ].sort((a, b) => (a.id < b.id ? -1 : 1));
  const used = new Set(fundReports.map((r) => r.sourceId));
  const fresh = result.sources.filter((s) => used.has(s.id));
  const isFundSource = (s: Source) => /^src-(?:soumu|pref)-fund-reports?-/.test(s.id);
  const sources = [
    ...prev.sources.filter((s) => !fresh.some((f) => f.id === s.id)),
    ...fresh,
  ].filter((s) => !isFundSource(s) || used.has(s.id));
  return { fundReports, sources };
}

export async function buildFundReports(ds: Dataset, ctx: FundsContext): Promise<FundsResult> {
  const { office } = ctx;
  const personById = new Map(ds.people.map((p) => [p.id, p]));
  const reports: FundReport[] = [];
  const sources: Source[] = [];
  const logs: FundLog[] = [];
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  let processed = 0;
  let stopped: string | undefined;

  for (const { org, done } of targets(ds, ctx)) {
    const personName = personById.get(org.personId)?.name.value ?? "";
    const log = (l: Omit<FundLog, "personId" | "personName" | "orgName" | "filedWith">) =>
      logs.push({
        personId: org.personId,
        personName,
        orgName: org.name,
        filedWith: org.filedWith,
        ...l,
      });
    if (done && !ctx.redo) {
      log({ status: "skipped", detail: "同じ年分の結果がある" });
      continue;
    }
    if (ctx.limit !== undefined && processed >= ctx.limit) break;
    processed++;
    const id = `fund-report-${office.year}-${org.id}`;
    const base = {
      id,
      orgId: org.id,
      personId: org.personId,
      year: office.year,
      checkedOn: ctx.today,
    };
    let hit: LocatedReport;
    try {
      hit = await office.locate(org, personName);
    } catch (e) {
      // 一覧のページを取得できない・読めない（次に動かしたときに読み直す）
      log({ status: "error", detail: e instanceof Error ? e.message : String(e) });
      continue;
    }
    if (hit.kind === "unresolved") {
      log({ status: "error", detail: hit.detail });
      continue;
    }
    if (hit.kind === "absent") {
      reports.push({ ...base, status: hit.status, sourceId: hit.source.id, note: hit.note });
      if (!sources.some((x) => x.id === hit.source.id)) sources.push(hit.source);
      log({ status: hit.status, detail: hit.note });
      continue;
    }

    const { source } = hit;
    const sourceId = source.id;
    const dir = await mkdtemp(join(tmpdir(), "gikai-funds-"));
    try {
      const res = await ctx.fetcher.get(hit.pdfUrl);
      const pdf = join(dir, "report.pdf");
      await writeFile(pdf, res.body);
      const digest = sha256(res.body);
      // 前の年分と同じ PDF なら、一覧のページの登録が前の年分のまま（見出しに年分のないページでは、ここで気づく）
      const same = ds.fundReports.find(
        (r) => r.orgId === org.id && r.year !== office.year && r.pdf?.sha256 === digest,
      );
      if (same)
        throw new Error(
          `${same.year}年分の報告書と同じ PDF です（一覧のページの年分を確かめてください）`,
        );
      const prepared = await preparePages(pdf, dir);
      const where = `${hit.note ?? ""}ページ ${prepared.pages}、その2 ${prepared.summary || "なし"}・その13 ${prepared.expenditure || "なし"}・その3〜6 ${prepared.income.join(",") || "なし"}${prepared.skipped.length > 0 ? `（帯を作れないか、帯に明細の行がかかるので送らない ${prepared.skipped.join(",")}）` : ""}`;
      if (prepared.summary === 0 || prepared.expenditure === 0) {
        const note = "その2（収支の総括表）か その13（支出の総括表）のページを見分けられない";
        reports.push({ ...base, status: "mismatch", sourceId, note });
        sources.push(source);
        log({ status: "mismatch", detail: `${note}。${where}` });
        continue;
      }
      if (!ctx.client) {
        log({ status: "dry-run", detail: where, sendable: prepared.skipped.length === 0 });
        continue;
      }
      const sono2 = await readFile(
        await renderPage(pdf, prepared.summary, 150, join(dir, "sono2")),
      );
      const sono13 = await readFile(
        await renderPage(pdf, prepared.expenditure, 150, join(dir, "sono13")),
      );
      const s = await readSummary(ctx.client, sono2, sono13);
      let incomeRead: IncomeBandRead[] = [];
      let u: Usage = s.usage;
      if (prepared.bands.length > 0) {
        const b = await readIncomeBands(ctx.client, prepared.bands);
        incomeRead = b.value;
        u = {
          inputTokens: u.inputTokens + b.usage.inputTokens,
          outputTokens: u.outputTokens + b.usage.outputTokens,
        };
      }
      usage.inputTokens += u.inputTokens;
      usage.outputTokens += u.outputTokens;
      const r = reconcile(s.value, incomeRead);
      const pdfInfo = pdfInfoOf(hit, digest, {
        ...prepared,
        bandPages: prepared.bands.map((b) => b.page),
      });
      const corrections =
        s.value.corrections.length > 0 ? { corrections: s.value.corrections } : {};
      sources.push(source);
      if (r.ok && r.sections) {
        const values = valuesOf(s.value, r.sections);
        reports.push({ ...base, status: "ok", sourceId, pdf: pdfInfo, values, ...corrections });
        log({ status: "ok", detail: where, values, ...corrections, usage: u });
      } else {
        const failed = r.checks.filter((c) => !c.ok);
        const note = [
          failed.length > 0 ? `合わない式：${failed.map((c) => c.label).join("、")}` : "",
          r.unreadable.length > 0 ? `読めない欄：${r.unreadable.join("、")}` : "",
          prepared.skipped.length > 0
            ? `帯を作れず送らなかったページ：${prepared.skipped.join("、")}`
            : "",
        ]
          .filter(Boolean)
          .join("。");
        reports.push({ ...base, status: "mismatch", sourceId, pdf: pdfInfo, note, ...corrections });
        log({
          status: "mismatch",
          detail: `${note}。${where}`,
          failedChecks: failed,
          ...corrections,
          usage: u,
        });
      }
    } catch (e) {
      // 取得や読み取りに失敗したものは書かない（次に動かしたときに読み直す）
      const detail = errorDetail(e, hit);
      log({ status: "error", detail });
      // 認証を断られたら、どの団体でも同じく失敗するので、ここで止める（届出先のサイトから取得し続けない）。
      // それまでに読めた分は返す
      if (isAuthError(e)) {
        stopped = detail;
        break;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  return {
    office: { year: office.year, title: office.title, what: office.what },
    reports,
    sources,
    logs,
    usage,
    ...(stopped ? { stopped } : {}),
  };
}
