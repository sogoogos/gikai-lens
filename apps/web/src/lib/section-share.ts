/**
 * 選挙の結果のページの、図・表ごとの共有（決定事項82）。
 * 画像の置き場所・共有の文に使う題名・リンク先を、ページ（SectionShare.astro）と画像の生成（postbuild）の両方がここから読む
 */
import type { Chamber, Election } from "@gikai-lens/schema";
import {
  electionsOf,
  electsHalves,
  hasTimeline,
  pastRoundsOf,
  shortName,
  timelineRounds,
} from "./elections.ts";
import { turnoutOf } from "./turnout.ts";
import { urls } from "./urls.ts";
import { type WordPageView, wordPageUrl } from "./words.ts";

export interface SectionShare {
  /** サイト内パス */
  image: string;
  /** 共有の文に使う題名（サイト名は付けない） */
  title: string;
  /** リンク先（サイト内パス。# と、選んだ回の ?kai= を含んでよい） */
  path: string;
}

/** 回の名前（「第49回…」）から、リンクに付ける回の番号を取り出す */
export const roundNumber = (name: string): string | null => /第(\d+)回/.exec(name)?.[1] ?? null;

export function electionShares(chamber: Chamber) {
  const elections = electionsOf(chamber);
  const [first, last] = [elections[0], elections.at(-1)];
  if (!first || !last) throw new Error(`${chamber.id}: 選挙がない`);
  const past = hasTimeline(chamber) ? pastRoundsOf(chamber) : null;
  const image = (key: string) => `/og/cards/${chamber.slug}-${key}.png`;
  const at = (hash: string) => `${urls.elections(chamber)}#${hash}`;
  const span = (a: string, b: string) => `${a.slice(0, 4)}〜${b.slice(0, 4)}年`;
  const years = span(first.date, last.date);
  return {
    /** 議席図の回ごと（もっと古い回を含む。古い順） */
    rounds: timelineRounds(chamber).map((r): SectionShare & { kai: string } => {
      const kai = roundNumber(r.name) ?? r.date;
      return {
        kai,
        image: image(`seats-${kai}`),
        title: electsHalves(chamber)
          ? `${r.name}のあとの議席図（${r.date.slice(0, 4)}年。前の回の当選者を合わせたもの）`
          : `${r.name}の当選者の議席図（${r.date.slice(0, 4)}年）`,
        path: `${urls.elections(chamber)}?kai=${kai}#timeline`,
      };
    }),
    chart: {
      image: image("parties"),
      title: `${chamber.name}の党派別の当選者数の変遷（${years}）`,
      path: at("chart"),
    },
    table: {
      image: image("table"),
      title: `${chamber.name}の党派別の当選者数の表（${shortName(first)}〜${shortName(last)}）`,
      path: at("table"),
    },
    past: past && {
      image: image("past"),
      title: `${chamber.name}の党派別の当選者数の表（${span(past.rounds[0]?.date ?? "", past.rounds.at(-1)?.date ?? "")}）`,
      path: at("past"),
    },
    status: {
      image: image("status"),
      title: `${chamber.name}の当選者の新人・前職・元職の人数（${years}）`,
      path: at("status"),
    },
    turnout: elections.some((e) => turnoutOf(e))
      ? {
          image: image("turnout"),
          title: `${chamber.name}の選挙の投票率（${years}）`,
          path: at("turnout"),
        }
      : null,
  } satisfies Record<string, SectionShare | SectionShare[] | null>;
}

/** 1回分の選挙の結果のページ */
export function roundShares(chamber: Chamber, election: Election) {
  const image = (key: string) => `/og/cards/${chamber.slug}-round-${election.slug}-${key}.png`;
  const at = (hash: string) => `${urls.election(election)}#${hash}`;
  const share = (key: string, title: string): SectionShare => ({
    image: image(key),
    title: `${election.name}の${title}`,
    path: at(key),
  });
  return {
    chart: share("chart", "党派別の当選者数"),
    seats: share("seats", "党派別の当選者数の表（区分・男女・新前元）"),
    votes: share("votes", "党派別の得票数"),
    turnout: turnoutOf(election) ? share("turnout", "投票率") : null,
  } satisfies Record<string, SectionShare | null>;
}

/** 国会議員と人口のページの、1つの院の分 */
export const populationShare = (chamber: Chamber): SectionShare => ({
  image: `/og/cards/population-${chamber.slug}.png`,
  title: `${chamber.name}議員と人口：年代と女性の割合`,
  path: `${urls.population()}#${chamber.slug}`,
});

/** 国会で出た言葉の、年か月の図 */
export const wordShare = (page: WordPageView): SectionShare => ({
  image: `/og/cards/words-${page.month ?? page.year.year}.png`,
  title: `国会で出た言葉（${page.label}）`,
  path: wordPageUrl(page),
});
