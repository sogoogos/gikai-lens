/** 国会議員と人口のページの、院ごとの共有用の画像（決定事項61・82） */
import { C, type Child, column, frame, h, type SectionImage } from "./card-image.ts";
import { dissolutionOf, ds, refDate, resolveSource, seatTotalSourceId } from "./data.ts";
import { formatDate, formatNumber } from "./format.ts";
import { type PopulationView, percent, populationViews } from "./population-view.ts";
import { populationShare } from "./section-share.ts";

/** 1% あたりの長さ。2つの院でも、年代と女性の割合でも同じにする */
const PER = 12;
const text = (p: number) => `${p.toFixed(1)}%`;
const bandLabel = (b: { from: number; to: number | null }) =>
  b.to === null ? `${b.from}歳以上` : b.from % 10 === 0 ? `${b.from}代` : `${b.from}〜${b.to}歳`;

const bar = (kind: "members" | "population", p: number, label: string) =>
  h(
    { alignItems: "center", gap: 14, fontSize: 28, lineHeight: 1.2 },
    h({
      width: Math.max(2, p * PER),
      height: 26,
      borderRadius: "0 7px 7px 0",
      ...(kind === "members"
        ? { background: C.line }
        : { background: "#cdd5df", border: "2px solid #7c8a9d" }),
    }),
    label,
  );
const row = (label: string, ...bars: Child[]) =>
  h({ alignItems: "center", gap: 18 }, h({ width: 150, fontSize: 28 }, label), column(6, ...bars));
const key = (kind: "members" | "population", label: string) =>
  h(
    { alignItems: "center", gap: 12, fontSize: 28 },
    h({
      width: 26,
      height: 26,
      borderRadius: 6,
      ...(kind === "members"
        ? { background: C.line }
        : { background: "#cdd5df", border: "2px solid #7c8a9d" }),
    }),
    label,
  );
const heading = (label: string) => h({ fontSize: 34, fontWeight: 700, lineHeight: 1.3 }, label);

function image(view: PopulationView): SectionImage | null {
  const { chamber, ages, women, minAge } = view;
  if (!ds.population) return null;
  const share = populationShare(chamber);
  const source = resolveSource(ds.population.sourceId);
  const law = seatTotalSourceId(chamber);
  const left = [
    ages.noBirth > 0 ? `生年のデータがない${ages.noBirth}人` : null,
    ages.ambiguous > 0 ? `年代が決まらない${ages.ambiguous}人` : null,
  ].filter((x) => x !== null);
  const sources = [...new Set([...(law ? [law] : []), ...(women?.sourceIds ?? [])])].map(
    resolveSource,
  );
  return {
    file: share.image.slice(1),
    element: frame({
      title: `${chamber.name}議員と人口：年代と女性の割合`,
      lead: `${dissolutionOf(chamber) ? "解散したときの" : ""}議員${formatNumber(view.members)}人と、${minAge}歳以上の日本人`,
      path: share.path,
      body: [
        h({ gap: 36 }, key("members", "議員"), key("population", "人口")),
        heading("年代"),
        view.pending > 0
          ? h(
              { fontSize: 28, color: C.sub },
              `生年が準備中の議員が${view.pending}人いるため、割合は出していません。`,
            )
          : column(
              16,
              ...ages.bands.map((b) =>
                row(
                  bandLabel(b),
                  bar(
                    "members",
                    percent(b.members, ages.known),
                    `${text(percent(b.members, ages.known))}（${b.members}人）`,
                  ),
                  bar(
                    "population",
                    percent(b.population, ages.populationTotal),
                    text(percent(b.population, ages.populationTotal)),
                  ),
                ),
              ),
            ),
        heading("女性の割合"),
        column(
          16,
          row(
            "女性",
            women
              ? bar(
                  "members",
                  percent(women.count, women.members),
                  `${text(percent(women.count, women.members))}（${women.count}人）`,
                )
              : h({ fontSize: 28, color: C.sub }, "議員：データなし"),
            bar(
              "population",
              percent(ages.populationWomen, ages.populationTotal),
              text(percent(ages.populationWomen, ages.populationTotal)),
            ),
          ),
        ),
      ],
      notes: [
        `人口は、${formatDate(ds.population.asOf)}現在の日本人のうち、${chamber.name}議員に立候補できる${minAge}歳以上の人です。割合の違いは、評価を表すものではありません。`,
        view.pending === 0 &&
          `年代の割合は、年代の分かる議員${ages.known}人の中での割合です（${formatDate(refDate)}時点の年齢）。${left.length > 0 ? `${left.join("と、")}は入れていません。` : ""}生年月日の出典は、それぞれの議員のページにあります。`,
        women &&
          `女性の議員の人数は、${chamber.name}が公表する会派別の人数の合計です${women.note ? `（${women.note}）` : ""}。`,
      ],
      source: `人口の割合は、${source.publisher}「${source.title}」（${formatDate(source.retrievedAt)}取得）を加工して作成しました。議員の人数の出典：${[...new Set(sources.map((s) => s.publisher))].join("・")}（それぞれの名前と取得日は、下のページにあります）`,
    }),
  };
}

export const populationSectionImages = (): SectionImage[] =>
  populationViews.flatMap((v) => image(v) ?? []);
