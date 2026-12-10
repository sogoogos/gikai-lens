/**
 * 読み取った金額の照合（#78・決定事項31）。内訳の合計が報告書に書かれた合計と一致するものだけを載せる。
 * 1つでも合わない式、読めない欄があれば、数値は載せず「合計が合わない」として人が確かめる。
 */
import type { SummaryRead } from "./extract.ts";
import type { IncomeSection } from "./pages.ts";

export interface Check {
  label: string;
  ok: boolean;
  /** 書かれた値 */
  stated: number | null;
  /** 内訳から計算した値 */
  computed: number | null;
}

/** 足し算。読めない値（負の数）があれば null */
const sum = (...xs: number[]): number | null =>
  xs.some((x) => x < 0) ? null : xs.reduce((a, b) => a + b, 0);

export interface Reconciled {
  checks: Check[];
  ok: boolean;
  /** 収入の (3)〜(6) の合計（帯を読めた項目。ページのない項目は 0） */
  sections: Record<IncomeSection, number> | null;
  /** 読めなかった欄（負の値） */
  unreadable: string[];
}

/** 金額の欄に負の値（読めない・ない）があれば、その欄の名前 */
function negatives(x: unknown, path: string[] = []): string[] {
  if (typeof x === "number") return x < 0 ? [path.join(".")] : [];
  if (x && typeof x === "object" && !Array.isArray(x))
    return Object.entries(x).flatMap(([k, v]) => negatives(v, [...path, k]));
  return [];
}

/** その3〜その6 の合計の帯の読み取り（どの項目かは、ページを見分けた OCR で決めたもの） */
export interface IncomeBandRead {
  section: IncomeSection;
  pageSubtotal: number;
  under100k: number;
  total: number;
}

export function reconcile(s: SummaryRead, income: readonly IncomeBandRead[]): Reconciled {
  const checks: Check[] = [];
  const eq = (label: string, stated: number, computed: number | null) =>
    checks.push({
      label,
      ok: stated >= 0 && computed !== null && stated === computed,
      stated,
      computed,
    });

  const m = s.summary;
  eq(
    "収入総額 = 前年からの繰越 + 本年の収入",
    m.incomeTotal,
    sum(m.carriedFromLastYear, m.incomeThisYear),
  );
  eq(
    "翌年への繰越 = 収入総額 − 支出総額",
    m.carriedToNextYear,
    m.incomeTotal < 0 || m.expenditureTotal < 0 ? null : m.incomeTotal - m.expenditureTotal,
  );
  const d = s.donations;
  eq(
    "寄附の小計 = 個人 + 法人その他の団体 + 政治団体",
    d.subtotal,
    sum(d.individual, d.corporate, d.politicalOrg),
  );
  eq("寄附の合計 = 小計 + 政党匿名寄附", d.total, sum(d.subtotal, d.partyAnonymous));
  // 「うち」の数は元の数を超えない（式にかからない欄なので、ここで確かめる。数値としては載せない）
  checks.push({
    label: "個人の寄附のうち特定寄附 ≦ 個人からの寄附",
    ok:
      d.specifiedOfIndividual >= 0 && d.individual >= 0 && d.specifiedOfIndividual <= d.individual,
    stated: d.specifiedOfIndividual,
    computed: d.individual,
  });
  checks.push({
    label: "寄附のうちあっせんによるもの ≦ 寄附の小計",
    ok: d.viaMediation >= 0 && d.subtotal >= 0 && d.viaMediation <= d.subtotal,
    stated: d.viaMediation,
    computed: d.subtotal,
  });
  const o = s.ordinary;
  eq("経常経費の小計 = 4項目の和", o.subtotal, sum(o.personnel, o.utilities, o.supplies, o.office));
  const p = s.political;
  const b = p.business;
  eq(
    "事業費 = ア〜エの和",
    b.total,
    sum(b.publication, b.advertising, b.fundraisingParty, b.other),
  );
  eq(
    "政治活動費の小計 = 6項目の和",
    p.subtotal,
    sum(p.organization, p.election, b.total, p.research, p.donationsGrants, p.other),
  );
  eq("支出の合計 = 経常経費 + 政治活動費", s.expenditureTotal, sum(o.subtotal, p.subtotal));
  eq(
    "その2 の支出総額 = その13 の合計",
    m.expenditureTotal,
    s.expenditureTotal >= 0 ? s.expenditureTotal : null,
  );

  // 収入の (3)〜(6)：項目ごとに、合計 = ページの小計の和 + 1件10万円未満のもの
  let sections: Record<IncomeSection, number> | null = { 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const n of [3, 4, 5, 6] as const) {
    const pages = income.filter((x) => x.section === n);
    if (pages.length === 0) continue;
    const totals = pages.filter((x) => x.total !== -1);
    const total = totals.at(-1)?.total ?? -2;
    const under = pages.map((x) => x.under100k).filter((x) => x !== -1);
    eq(
      `(${n}) の合計 = この頁の小計 + 1件10万円未満のもの`,
      total,
      sum(...pages.map((x) => x.pageSubtotal), ...under),
    );
    if (totals.length !== 1 || total < 0) sections = null;
    else if (sections) sections[n] = total;
  }
  eq(
    "本年の収入 = 党費 + 寄附 + (3)〜(6)",
    m.incomeThisYear,
    sections === null
      ? null
      : sum(s.membershipFees.amount, d.total, sections[3], sections[4], sections[5], sections[6]),
  );

  const unreadable = [
    ...negatives({ ...s, corrections: undefined, unreadable: undefined }),
    ...s.unreadable,
  ];
  return { checks, ok: checks.every((c) => c.ok) && unreadable.length === 0, sections, unreadable };
}
