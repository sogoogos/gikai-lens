/**
 * 組織図のページ（決定事項69）：内閣の役職を、名簿の役職の名前から府省庁ごとに分ける。
 * 府省庁の一覧はここに持つが、だれがどの役職かはデータだけで決める。どの府省庁にも入らない役職は捨てずに others に入れる
 */

/** 府省庁（見出しの名前と、役職の名前の先頭）。並びは内閣府・庁・省 */
const MINISTRIES: readonly { name: string; stem: string }[] = [
  { name: "内閣府", stem: "内閣府" },
  { name: "デジタル庁", stem: "デジタル" },
  { name: "復興庁", stem: "復興" },
  { name: "防災庁", stem: "防災" },
  ...[
    "総務",
    "法務",
    "外務",
    "財務",
    "文部科学",
    "厚生労働",
    "農林水産",
    "経済産業",
    "国土交通",
    "環境",
    "防衛",
  ].map((stem) => ({ name: `${stem}省`, stem })),
];

const SECRETARIAT = {
  内閣官房長官: "chief",
  内閣官房副長官: "deputy",
  内閣総理大臣補佐官: "advisor",
} as const;

export type MinistryRank = "minister" | "vice" | "parliamentary";
type Place =
  | { kind: "pm" }
  | { kind: (typeof SECRETARIAT)[keyof typeof SECRETARIAT] }
  | { kind: MinistryRank; ministry: string };

/** つないだ役職を1つずつに分ける（かっこの中の「、」では分けない） */
export function splitPosts(title: string): string[] {
  return title
    .split(/、(?![^（]*）)/)
    .map((x) => x.trim())
    .filter((x) => x !== "");
}

/** 役職1つの置き場所。「〇〇担当」のように府省庁の決まらない役職は null */
export function placeOf(post: string): Place | null {
  const name = post.replace(/^兼/, "").replace(/（.*$/, "");
  if (name === "内閣総理大臣") return { kind: "pm" };
  if (name in SECRETARIAT) return { kind: SECRETARIAT[name as keyof typeof SECRETARIAT] };
  if (name === "内閣府特命担当大臣") return { kind: "minister", ministry: "内閣府" };
  for (const { name: ministry, stem } of MINISTRIES) {
    if (name === `${stem}副大臣`) return { kind: "vice", ministry };
    if (name === `${stem}大臣政務官`) return { kind: "parliamentary", ministry };
    if (name === `${stem}大臣`) return { kind: "minister", ministry };
  }
  return null;
}

/** 組織図に出す1人。title は、その欄に書く役職の名前 */
export interface Seat<R> {
  role: R;
  title: string;
  /** 兼ねているほかの府省庁など（なければ空） */
  also: string[];
  /** 名簿で先に書かれている府省庁か（いくつかを兼ねる人で、先に書かれているほう） */
  main: boolean;
}
export interface MinistryView<R> {
  name: string;
  minister: Seat<R>[];
  vice: Seat<R>[];
  parliamentary: Seat<R>[];
}
export interface CabinetView<R> {
  pm: R[];
  chief: R[];
  deputy: R[];
  advisor: R[];
  /** だれかがいる府省庁だけ */
  ministries: MinistryView<R>[];
  /** 府省庁の決まらない人 */
  others: R[];
}

/**
 * 内閣の役職を府省庁ごとに分ける。いくつかの府省庁を兼ねる人は、それぞれに載せる。
 * 先に書かれている府省庁には役職の名前を全部、ほかの府省庁にはそこの役職だけを書く
 */
export function cabinetView<R extends { title: string }>(roles: readonly R[]): CabinetView<R> {
  const view: CabinetView<R> = {
    pm: [],
    chief: [],
    deputy: [],
    advisor: [],
    ministries: MINISTRIES.map(({ name }) => ({ name, minister: [], vice: [], parliamentary: [] })),
    others: [],
  };
  for (const role of roles) {
    const posts = splitPosts(role.title).flatMap((text) => {
      const place = placeOf(text);
      return place ? [{ text: text.replace(/^兼/, ""), place }] : [];
    });
    const first = posts[0]?.place;
    if (!first) {
      view.others.push(role);
      continue;
    }
    if (!("ministry" in first)) view[first.kind].push(role);
    const names = [
      ...new Set(posts.flatMap(({ place: p }) => ("ministry" in p ? [p.ministry] : []))),
    ];
    const outside = "ministry" in first ? [] : [first.kind === "pm" ? "内閣総理大臣" : "内閣官房"];
    for (const name of names) {
      const here = posts.filter(({ place: p }) => "ministry" in p && p.ministry === name);
      const place = here[0]?.place;
      const ministry = view.ministries.find((m) => m.name === name);
      if (!ministry || !place || !("ministry" in place)) continue;
      const main = "ministry" in first && first.ministry === name;
      ministry[place.kind].push({
        role,
        title: main ? role.title : here.map((x) => x.text).join("、"),
        also: [...outside, ...names.filter((n) => n !== name)],
        main,
      });
    }
  }
  // 兼ねている人は、その府省庁が先に書かれている人のあとに並べる（それぞれの中は名簿の順）
  const mainFirst = (xs: Seat<R>[]) => [...xs.filter((x) => x.main), ...xs.filter((x) => !x.main)];
  view.ministries = view.ministries
    .map((m) => ({
      name: m.name,
      minister: mainFirst(m.minister),
      vice: mainFirst(m.vice),
      parliamentary: mainFirst(m.parliamentary),
    }))
    .filter((m) => m.minister.length + m.vice.length + m.parliamentary.length > 0);
  return view;
}
