/**
 * 資金管理団体の収支報告書を読み取る（#78・docs/plan.md の決定事項31）。夜間の取り込みとは別に、定期公表のあとに運営者が動かす。
 *
 * 1. 総務省の定期公表の一覧（総務大臣届出の国会議員関係政治団体）から、衆議院議員の資金管理団体の報告書の PDF を探す
 *    （議員の氏名と団体名で照合。都道府県届出の団体は、まだ扱わない）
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
import type { Dataset, FundReport, FundReportValues, Source } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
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
import { decodePage } from "../sources/soumu-election.ts";
import { normalizeName } from "../sources/soumu-fund-orgs.ts";
import {
  type FundsIndex,
  type FundsIndexRow,
  parseFundsIndex,
  SOUMU_FUNDS,
} from "../sources/soumu-funds.ts";
import { comparableName } from "../util/japanese-name.ts";

/** 見分けに使うページの上の部分（150dpi の A4 横は 1754×1240。その上 25%） */
const TOP_CROP = { x: 0, y: 0, w: 1754, h: 310 };
/** 帯を探すときに試す解像度（OCR の読み違いは解像度で変わる） */
const BAND_DPIS = [200, 150, 250, 175, 300];
/** その13 が見つからなかったときに読み直す、ページの上の部分（200dpi の A4 横は 2339×1654。その上 40%） */
const TOP_RETRY = { dpi: 200, crop: { x: 0, y: 0, w: 2339, h: 660 } };

export interface FundsContext {
  fetcher: PoliteFetcher;
  repoRoot: string;
  publication: string;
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
  index: FundsIndex;
  indexSource: Source;
  reports: FundReport[];
  sources: Source[];
  logs: FundLog[];
  usage: Usage;
  /** 認証を断られて途中で止めたとき、その理由（それまでに読めた分は reports にある） */
  stopped?: string;
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** 衆議院議員の資金管理団体（総務大臣届出）のうち、今回読むもの */
function targets(ds: Dataset, ctx: FundsContext, year: number) {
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
        o.filedWith.kind === "minister" &&
        current.has(o.personId) &&
        (!ctx.only || ctx.only.has(o.personId)),
    )
    .sort((a, b) => num(a.personId) - num(b.personId))
    .map((org) => ({ org, done: done.has(org.id) }));
}

/**
 * 一覧の団体名。同じ名前の団体があると、一覧は団体名のあとに議員の名前を付ける（「真政会(石田 真敏)」）ので、それを除く
 */
export function indexOrgName(row: FundsIndexRow): string {
  const m = /^(.*)[(（]([^()（）]+)[)）]$/.exec(row.orgName);
  return m?.[1] && comparableName(m[2] ?? "") === comparableName(row.name) ? m[1] : row.orgName;
}

/**
 * 一覧の行のうち、その議員のその団体。氏名と団体名が両方合う行が1つならそれ。
 * 氏名の書き方が違う（衆議院の議員一覧は通称・かな書きのことがある）ときは、一覧にその団体名が1つだけならそれ
 */
export function findIndexRow(
  rows: readonly FundsIndexRow[],
  personName: string,
  orgName: string,
): { row: FundsIndexRow; nameDiffers: boolean } | null {
  // 公職の種類では絞らない（一覧はその年分の公職で載せる。前の年に参議院議員だった人は「参議院議員」）
  const sameOrg = rows.filter((r) => normalizeName(indexOrgName(r)) === normalizeName(orgName));
  const both = sameOrg.filter((r) => comparableName(r.name) === comparableName(personName));
  if (both.length === 1 && both[0]) return { row: both[0], nameDiffers: false };
  // 団体名だけで照合するのは、一覧でその団体名が1つだけのとき（同じ名前の団体があると、一覧は団体名に
  // 「(議員の名前)」を付ける。その印のある団体は、ほかの議員の団体かもしれないので、氏名も合わないと使わない）
  const only = sameOrg[0];
  if (both.length === 0 && sameOrg.length === 1 && only && indexOrgName(only) === only.orgName)
    return { row: only, nameDiffers: true };
  return null;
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

export async function buildFundReports(ds: Dataset, ctx: FundsContext): Promise<FundsResult> {
  const indexUrl = SOUMU_FUNDS.indexUrl(ctx.publication);
  const got = await obtain(ctx.fetcher, ctx.repoRoot, indexUrl);
  const index = parseFundsIndex(decodePage(got.body), indexUrl);
  const indexSource: Source = {
    id: `src-soumu-fund-reports-${index.year}`,
    url: indexUrl,
    title: `${index.title} 総務大臣届出の国会議員関係政治団体の収支報告書`,
    publisher: SOUMU_FUNDS.publisher,
    retrievedAt: got.retrievedOn,
    raw: got.snapshot,
    licenseId: SOUMU_FUNDS.licenseId,
  };
  const personById = new Map(ds.people.map((p) => [p.id, p]));
  const reports: FundReport[] = [];
  const sources: Source[] = [];
  const logs: FundLog[] = [];
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  let processed = 0;
  let stopped: string | undefined;

  for (const { org, done } of targets(ds, ctx, index.year)) {
    const personName = personById.get(org.personId)?.name.value ?? "";
    const log = (l: Omit<FundLog, "personId" | "personName" | "orgName">) =>
      logs.push({ personId: org.personId, personName, orgName: org.name, ...l });
    if (done && !ctx.redo) {
      log({ status: "skipped", detail: "同じ年分の結果がある" });
      continue;
    }
    if (ctx.limit !== undefined && processed >= ctx.limit) break;
    processed++;
    const id = `fund-report-${index.year}-${org.id}`;
    const base = {
      id,
      orgId: org.id,
      personId: org.personId,
      year: index.year,
      checkedOn: ctx.today,
    };
    const hit = findIndexRow(index.rows, personName, org.name);
    if (!hit) {
      const note =
        "総務省の定期公表（総務大臣届出の国会議員関係政治団体）の一覧に、この団体の報告書が見つからない";
      reports.push({ ...base, status: "not-found", sourceId: indexSource.id, note });
      log({ status: "not-found", detail: note });
      continue;
    }

    const { row, nameDiffers } = hit;
    const dir = await mkdtemp(join(tmpdir(), "gikai-funds-"));
    try {
      const res = await ctx.fetcher.get(row.pdfUrl);
      const pdf = join(dir, "report.pdf");
      await writeFile(pdf, res.body);
      const digest = sha256(res.body);
      const prepared = await preparePages(pdf, dir);
      const sourceId = `src-soumu-fund-report-${index.year}-${org.personId}`;
      const source: Source = {
        id: sourceId,
        url: row.pdfUrl,
        title: `${indexOrgName(row)} 収支報告書（${index.title}）`,
        publisher: SOUMU_FUNDS.publisher,
        retrievedAt: ctx.today,
        licenseId: SOUMU_FUNDS.licenseId,
      };
      const where = `${nameDiffers ? `一覧の氏名は「${row.name}」（団体名で照合）。` : ""}${row.office !== "衆議院議員" ? `一覧の公職の種類は「${row.office}」（${index.year}年分の時点）。` : ""}ページ ${prepared.pages}、その2 ${prepared.summary || "なし"}・その13 ${prepared.expenditure || "なし"}・その3〜6 ${prepared.income.join(",") || "なし"}${prepared.skipped.length > 0 ? `（帯を作れないか、帯に明細の行がかかるので送らない ${prepared.skipped.join(",")}）` : ""}`;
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
      const pdfInfo = {
        sha256: digest,
        pages: prepared.pages,
        read: {
          summary: prepared.summary,
          expenditure: prepared.expenditure,
          income: prepared.income,
          incomeBands: prepared.bands.map((b) => b.page),
        },
      };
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
      const detail = e instanceof Error ? e.message : String(e);
      log({ status: "error", detail });
      // 認証を断られたら、どの団体でも同じく失敗するので、ここで止める（総務省から取得し続けない）。
      // それまでに読めた分は返す
      if (isAuthError(e)) {
        stopped = detail;
        break;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  return { index, indexSource, reports, sources, logs, usage, ...(stopped ? { stopped } : {}) };
}
