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
  pm: Seat<R>[];
  chief: Seat<R>[];
  deputy: Seat<R>[];
  advisor: Seat<R>[];
  /** だれかがいる府省庁だけ */
  ministries: MinistryView<R>[];
  /** 府省庁の決まらない人 */
  others: R[];
}

/** 置き場所の名前（兼任の相手として書く） */
const unitOf = (p: Place) =>
  "ministry" in p ? p.ministry : p.kind === "pm" ? "内閣総理大臣" : "内閣官房";

/**
 * 内閣の役職を府省庁（と内閣官房）ごとに分ける。いくつかを兼ねる人は、それぞれに載せる。
 * 先に書かれているほうには役職の名前を全部、ほかにはそこの役職だけを書く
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
      return place ? [{ text: text.replace(/^兼/, ""), place, unit: unitOf(place) }] : [];
    });
    if (posts.length === 0) {
      view.others.push(role);
      continue;
    }
    const units = [...new Set(posts.map((x) => x.unit))];
    for (const unit of units) {
      const here = posts.filter((x) => x.unit === unit);
      const place = here[0]?.place;
      if (!place) continue;
      const main = unit === units[0];
      const seat: Seat<R> = {
        role,
        title: main ? role.title : here.map((x) => x.text).join("、"),
        also: units.filter((u) => u !== unit),
        main,
      };
      if ("ministry" in place)
        view.ministries.find((m) => m.name === unit)?.[place.kind].push(seat);
      else view[place.kind].push(seat);
    }
  }
  // 兼ねている人は、そこが先に書かれている人のあとに並べる（それぞれの中は名簿の順）
  const mainFirst = (xs: Seat<R>[]) => [...xs.filter((x) => x.main), ...xs.filter((x) => !x.main)];
  return {
    pm: mainFirst(view.pm),
    chief: mainFirst(view.chief),
    deputy: mainFirst(view.deputy),
    advisor: mainFirst(view.advisor),
    ministries: view.ministries
      .map((m) => ({
        name: m.name,
        minister: mainFirst(m.minister),
        vice: mainFirst(m.vice),
        parliamentary: mainFirst(m.parliamentary),
      }))
      .filter((m) => m.minister.length + m.vice.length + m.parliamentary.length > 0),
    others: view.others,
  };
}
