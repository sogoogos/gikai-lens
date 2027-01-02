/**
 * 一覧・選挙の結果・そのほかの決まったページの、共有用の画像に書く文。
 * ページの側（components/Seo.astro）は URL から画像を決め、画像は scripts/postbuild.ts が作る。
 * ここにないページは、共通の画像（/og/default.png）を使う
 */
import type { Chamber } from "@gikai-lens/schema";
import {
  chambers,
  currentDistricts,
  dissolutionOf,
  ds,
  hasMemberData,
  partyDataPending,
} from "./data.ts";
import { electionsOf, electionView, kindsOf, shortName, timelineRounds } from "./elections.ts";
import { formatDate, formatNumber } from "./format.ts";
import { GLOSSARY } from "./glossary.ts";
import { hasOrganization } from "./organization-data.ts";
import { partySubsidies } from "./party-subsidies.ts";
import { hasPopulation } from "./population-view.ts";
import { hasSameAge } from "./same-age-view.ts";
import { urls } from "./urls.ts";
import { type WordPageView, wordPages, wordPageUrl } from "./words.ts";

/** 委員会の一覧の見出しと並び */
export const COMMITTEE_KINDS = [
  { kind: "standing", label: "常任委員会" },
  { kind: "special", label: "特別委員会" },
  { kind: "research", label: "調査会" },
  { kind: "council", label: "審査会など" },
  { kind: "other", label: "その他" },
] as const;

export interface PageImage {
  /** ページの URL */
  path: string;
  file: string;
  kicker: string;
  name: string;
  /** 画像で2行に分けて書くときの、行ごとの文字（つなげると name になる） */
  nameLines?: readonly string[];
  line: string;
  note: string;
  /** 絵のある画像の種類。なければ、名前を大きく書く画像にする */
  art?: "chamber" | "timeline" | "report" | "words" | "births";
  /** art が words のときの、年か月 */
  words?: WordPageView;
}

/** 「第45回」と「衆議院議員総選挙」に分ける（1行だと、LINE の正方形の切り取りで両端が欠けるため） */
export function splitElectionName(name: string): string[] {
  const m = /^(第\d+回)(.+)$/.exec(name);
  return m ? [m[1] as string, m[2] as string] : [name];
}

function chamberPages(chamber: Chamber): PageImage[] {
  const of = (kind: string) => `/og/pages/${chamber.slug}-${kind}.png`;
  const dissolved = dissolutionOf(chamber) ? "解散したときの" : "";
  const elections = electionsOf(chamber);
  const [first, last] = [elections[0], elections.at(-1)];
  const timeline = timelineRounds(chamber);
  const committees = ds.committees.filter((c) => c.chamberId === chamber.id);
  return [
    // 準備中の院の一覧は検索に載せないので、共通の画像のままにする
    ...(hasMemberData(chamber)
      ? [
          {
            path: urls.members(chamber),
            file: of("members"),
            kicker: "議員から探す",
            name: `${dissolved}${chamber.name}議員の一覧`,
            // 1行だと、LINE の正方形の切り取りで両端が欠ける
            ...(dissolved ? { nameLines: [dissolved, `${chamber.name}議員の一覧`] } : {}),
            line: "会派・選挙区・当選回数",
            note: "五十音順・出典つきで掲載",
          },
          {
            path: urls.factions(chamber),
            file: of("factions"),
            kicker: chamber.name,
            name: "会派の一覧",
            line: "会派ごとの議員の数",
            note: "会派ごとの議員の一覧へ進めます",
          },
        ]
      : []),
    ...(committees.length > 0
      ? [
          {
            path: urls.committees(chamber),
            file: of("committees"),
            kicker: chamber.name,
            name: "委員会の一覧",
            // 調査会・審査会は委員会ではないので、まとめて「○の委員会」と書かない
            line: COMMITTEE_KINDS.map(({ kind, label }) => ({
              label,
              count: committees.filter((c) => c.kind === kind).length,
            }))
              .filter((x) => x.count > 0)
              .map((x) => `${x.label}${x.count}`)
              .join("・"),
            note: "委員会ごとの委員の一覧へ進めます",
          },
        ]
      : []),
    {
      path: urls.districts(chamber),
      file: of("districts"),
      kicker: chamber.name,
      name: "選挙区の一覧",
      line: `${currentDistricts.filter((d) => d.chamberId === chamber.id).length}の区域`,
      note: "選挙区ごとのページへ進めます",
    },
    ...(first && last
      ? [
          {
            path: urls.elections(chamber),
            file: of("elections"),
            ...(timeline.length > 0
              ? {
                  art: "timeline" as const,
                  kicker: "選挙の結果",
                  name: `${chamber.name}の当選者の議席の移り変わり`,
                  line: `${timeline[0]?.date.slice(0, 4)}年から${timeline.at(-1)?.date.slice(0, 4)}年まで・${timeline.length}回分`,
                }
              : {
                  kicker: chamber.name,
                  name: "選挙の結果",
                  line: `${shortName(first)}から${shortName(last)}まで・${elections.length}回分`,
                }),
            note: "党派別の当選者数を出典つきで掲載",
          },
        ]
      : []),
    ...elections.map((e) => {
      const view = electionView(chamber, e);
      const kinds = kindsOf(chamber)
        .map((k) => `${k.label}${formatNumber(view.byKind.get(k.kind) ?? 0)}`)
        .join("・");
      return {
        path: urls.election(e),
        file: `/og/elections/${chamber.slug}-${e.slug}.png`,
        kicker: `選挙の結果・${formatDate(e.date)}執行`,
        name: e.name,
        nameLines: splitElectionName(e.name),
        line: `当選者 ${formatNumber(view.total.total)}人（${kinds}）`,
        note: "党派別の当選者数と得票数を出典つきで掲載",
      };
    }),
  ];
}

export const pageImages: PageImage[] = [
  ...chambers.filter((c) => c.assemblyId === "kokkai" && c.slug).flatMap(chamberPages),
  {
    path: urls.map(),
    file: "/og/pages/map.png",
    kicker: "国会",
    name: "地図から探す",
    line: "都道府県ごとの国会議員と選挙区",
    note: "議員の情報を出典つきで掲載",
  },
  // 準備中のページは検索に載せないので、共通の画像のままにする
  ...(hasOrganization
    ? [
        {
          path: urls.organization(),
          file: "/og/pages/organization.png",
          kicker: "国会と内閣",
          name: "組織図",
          line: "大臣・委員長・党首",
          note: "いまの役職を出典つきで掲載",
        },
      ]
    : []),
  ...(hasPopulation
    ? [
        {
          path: urls.population(),
          file: "/og/pages/population.png",
          kicker: "国会",
          name: "国会議員と人口",
          line: "年代と女性の割合",
          note: "国の統計と並べて、出典つきで掲載",
        },
      ]
    : []),
  // 同い年の国会議員（決定事項91）：ページと同じ、生まれ年ごとの人数の棒を見せる。どの年も目立たせない
  ...(hasSameAge
    ? [
        {
          path: urls.sameAge(),
          file: "/og/pages/same-age.png",
          kicker: "国会",
          name: "自分と同い年の議員は、何人いる？",
          nameLines: ["自分と同い年の議員は、", "何人いる？"],
          line: "棒は、生まれ年ごとの国会議員の人数",
          note: "",
          art: "births" as const,
        },
      ]
    : []),
  // 国会で出た言葉（決定事項78）：図のいちばん大きいほうの言葉を、同じレンズの形で見せる
  ...wordPages.map((page) => ({
    path: wordPageUrl(page),
    file: `/og/pages/words-${page.month ?? page.year.year}.png`,
    kicker: "国会の会議録から",
    name: "国会で出た言葉",
    line: page.label,
    note: "",
    art: "words" as const,
    words: page,
  })),
  {
    path: urls.area(),
    file: "/og/pages/area.png",
    kicker: "郵便番号から",
    name: "地元の代表を調べる",
    line: "小選挙区・比例代表ブロック・参議院の選挙区",
    note: "郵便番号は、どこにも送信・記録しません",
  },
  ...(partyDataPending
    ? []
    : [
        {
          path: urls.parties(),
          file: "/og/pages/parties.png",
          kicker: "国会",
          name: "政党の一覧",
          line: "政党ごとの国会議員",
          note: "五十音順・出典つきで掲載",
        },
      ]),
  ...(partySubsidies
    ? [
        {
          path: urls.partySubsidies(),
          file: "/og/pages/party-subsidies.png",
          kicker: "政党",
          name: "政党交付金",
          line: "党ごとの額と使い道",
          note: "五十音順・出典つきで掲載",
        },
      ]
    : []),
  {
    path: urls.about(),
    file: "/og/pages/about.png",
    kicker: "議会レンズ",
    name: "誰でも、同じ事実を見られるように",
    nameLines: ["誰でも、同じ事実を", "見られるように"],
    line: "このサイトを作った理由",
    note: "",
    art: "chamber",
  },
  {
    path: urls.about("report"),
    file: "/og/pages/report.png",
    kicker: "議会レンズ",
    name: "誤りを見つけたら教えてください",
    nameLines: ["誤りを見つけたら", "教えてください"],
    line: "確かめて直し、訂正も残します",
    note: "",
    art: "report",
  },
  {
    path: urls.changes(),
    file: "/og/pages/changes.png",
    kicker: "議会レンズ",
    name: "最近の変更と訂正",
    line: "議員・会派・政党・委員会",
    note: "公式の資料の変更を、日ごとに出典つきで掲載",
  },
  {
    path: urls.data(),
    file: "/og/pages/data.png",
    kicker: "議会レンズ",
    name: "データの配布",
    line: "CSV・JSON",
    note: "サイトに載せているデータを配っています",
  },
  {
    path: urls.glossary(),
    file: "/og/pages/glossary.png",
    kicker: "議会レンズ",
    name: "用語解説",
    line: "議員と政治資金のページに出てくる言葉",
    note: "根拠の法令などとあわせて短く説明します",
  },
  ...GLOSSARY.map((g) => ({
    path: urls.glossary(g.slug),
    file: `/og/glossary/${g.slug}.png`,
    kicker: "用語解説",
    name: g.term,
    line: "言葉の意味を短く説明します",
    note: "根拠の法令など、出典つきで掲載",
  })),
];

const byPath = new Map(pageImages.map((p) => [p.path, p]));

/** その URL のページの画像。最近の変更の月ごとのページと、データの種類ごとのページは、親のページと同じ画像を使う */
export function pageImageFor(path: string): PageImage | null {
  const parent = [urls.changes(), urls.data()].find((p) => path.startsWith(p));
  return byPath.get(path) ?? (parent ? (byPath.get(parent) ?? null) : null);
}
