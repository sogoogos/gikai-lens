/**
 * 首相官邸の「歴代内閣」に名簿のない時期（2013年9月29日まで）の副大臣・大臣政務官・政務次官などを、
 * 国会会議録の発言者の肩書きから作る（決定事項90）。
 *
 * 名簿は第2次安倍内閣（2012年12月26日から）の分からあるが、この内閣の名簿は2014年8月18日現在のもので、2013年9月30日に
 * 副大臣・大臣政務官が一斉に替わったあとの顔ぶれしか載っていない。替わる前の分は、会議録で確かめる
 *
 * - 保存するのは、肩書き・発言のあった日・発言の URL だけ（発言の本文は保存しない）
 * - その役職で一度も発言していない人は分からない。日付は、就いた日ではなく、その肩書きの発言が最初に載った日
 * - 運営者が1度だけ調べて置く（新しく議員になった人がいれば、その人の分だけ足す）
 */
import { type CabinetPostKind, HttpUrl, IsoDate, PersonId } from "@gikai-lens/schema";
import { z } from "zod";
import type { CabinetsFile } from "./kantei-rekidai.ts";
import { NDL } from "./ndl-speech.ts";

export const CABINET_SPEECH_POSTS_FILE = "data/reference/cabinet-speech-posts.json";

/** 名簿が、途中の一斉の入れ替えのあとの顔ぶれしか載せていない内閣 */
export const ROSTER_TURNOVER = {
  cabinetId: "cabinet-96-1",
  kinds: ["vice-minister", "secretary"] as readonly CabinetPostKind[],
  on: "2013-09-30",
} as const;
/** 調べる期間。終わりは、名簿に載っている副大臣・大臣政務官が就いた日の前の日 */
export const SPEECH_POSTS_RANGE = { from: "1947-05-20", until: "2013-09-29" } as const;

/** 検索する肩書き（半角空白は OR、部分一致） */
export const SPEECH_POSITIONS = "副大臣 政務官 政務次官 総理大臣補佐官 防衛庁副長官";

export const CabinetSpeechPostsFile = z.strictObject({
  publisher: z.literal(NDL.publisher),
  licenseId: z.literal(NDL.licenseId),
  from: IsoDate,
  until: IsoDate,
  /** 調べ終えた人（役職が見つからなかった人を含む）と、調べた日 */
  searched: z.record(PersonId, IsoDate),
  posts: z.array(
    z.strictObject({
      personId: PersonId,
      /** 取り違えを防ぐための氏名 */
      name: z.string().min(1),
      cabinetId: z.string().min(1),
      kind: z.enum(["vice-minister", "secretary", "aide"]),
      title: z.string().min(1),
      /** その内閣で、その肩書きの発言が最初に載った日と、最後に載った日 */
      firstOn: IsoDate,
      lastOn: IsoDate,
      /** 最初の日の発言 */
      url: HttpUrl,
    }),
  ),
});
export type CabinetSpeechPostsFile = z.infer<typeof CabinetSpeechPostsFile>;
export type SpeechPost = CabinetSpeechPostsFile["posts"][number];

/** 肩書きで発言のあった日と、その発言の URL */
export interface TitledSpeech {
  title: string;
  date: string;
  url: string;
}

export function speechPostKind(title: string): Exclude<CabinetPostKind, "minister"> | null {
  if (/大臣政務官|政務官$/.test(title)) return "secretary";
  if (/補佐官$|補佐官[（(]/.test(title)) return "aide";
  if (/副大臣|政務次官|防衛庁副長官/.test(title)) return "vice-minister";
  return null;
}

/** 内閣が替わった直後の、前の内閣の役職のままの発言とみる日数（副大臣などは、内閣の発足から何日か遅れて替わる） */
const CARRYOVER_DAYS = 14;
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

/** 肩書きごとの発言の日を、内閣ごとの役職にする（人の番号と氏名は呼び出し側で付ける） */
export function speechPosts(
  speeches: readonly TitledSpeech[],
  cabinets: CabinetsFile["cabinets"],
): Omit<SpeechPost, "personId" | "name">[] {
  const out = new Map<string, Omit<SpeechPost, "personId" | "name">>();
  for (const { title: raw, ...s } of [...speeches].sort((a, b) => a.date.localeCompare(b.date))) {
    const title = raw.replace(/(?<=大臣|政務官|次官)兼/g, "・"); // 「総務副大臣兼内閣府副大臣」とも書かれる
    const kind = speechPostKind(title);
    const cabinet = cabinets.findLast((c) => c.startedOn <= s.date);
    if (!kind || !cabinet) continue;
    const key = `${cabinet.id}/${title}`;
    const known = out.get(key);
    if (known) known.lastOn = s.date;
    else
      out.set(key, {
        cabinetId: cabinet.id,
        kind,
        title,
        firstOn: s.date,
        lastOn: s.date,
        url: s.url,
      });
  }
  // 前の内閣から同じ肩書きで、新しい内閣では始まりの数日にしか発言がなければ、続けたとは言えない
  return [...out.values()].filter((p) => {
    const at = cabinets.findIndex((c) => c.id === p.cabinetId);
    const before = cabinets[at - 1];
    return !(
      before &&
      out.has(`${before.id}/${p.title}`) &&
      daysBetween(cabinets[at]?.startedOn ?? "", p.lastOn) <= CARRYOVER_DAYS
    );
  });
}
