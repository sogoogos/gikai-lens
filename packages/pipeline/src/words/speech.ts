/** 国会会議録の API の応答から、発言ごとの言葉の集まりを作る（決定事項78）。発言の本文は返さない */
import { stanceOf } from "../sources/ndl-speech.ts";
import type { SpeechWords } from "./select.ts";

/** 漢字・カタカナ・英字の続き。英字のあとの数字は残す（CO2 など） */
const RUN = /(?:[一-龠々〆ヶァ-ヴー]|[A-Za-z][A-Za-z0-9]*)+/g;
const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

export interface WordPage {
  total: number;
  next: number | null;
  speeches: SpeechWords[];
  /** 発言者の氏名（人名を外すために使う。空白なし） */
  names: string[];
}

export function parseWordPage(json: unknown, url: string): WordPage {
  const j = json as {
    numberOfRecords?: unknown;
    nextRecordPosition?: unknown;
    speechRecord?: unknown;
  };
  if (typeof j.numberOfRecords !== "number")
    throw new Error(`国会会議録の API の応答を読めません（numberOfRecords がない）: ${url}`);
  const names = new Set<string>();
  const speeches = (
    Array.isArray(j.speechRecord) ? (j.speechRecord as Record<string, unknown>[]) : []
  ).map((r): SpeechWords => {
    const { issueID, nameOfMeeting, speaker, speech, speakerPosition } = r;
    if (typeof issueID !== "string" || typeof nameOfMeeting !== "string")
      throw new Error(`国会会議録の API の発言を読めません（${String(r.speechID)}）: ${url}`);
    const base = { i: issueID, m: nameOfMeeting };
    // 出席者の一覧など（だれの発言でもない）
    if (speaker === "会議録情報") return { ...base, st: "header", runs: [], seg: [] };
    if (typeof speaker === "string" && speaker) names.add(speaker.replace(/\s/g, ""));
    const text = typeof speech === "string" ? speech : "";
    const label = /^○([^\s　]+)/.exec(text)?.[1] ?? "";
    const body = text.replace(/^○[^\s　]+[\s　]*/, "").normalize("NFKC");
    const runs = (body.match(RUN) ?? []).filter((w) => w.length >= 2);
    const seg = [...segmenter.segment(body)]
      .filter((x) => x.isWordLike && x.segment.length >= 2)
      .map((x) => x.segment);
    const st = stanceOf({
      label,
      speakerPosition: typeof speakerPosition === "string" ? speakerPosition : null,
    });
    return { ...base, st, runs: [...new Set(runs)], seg: [...new Set(seg)] };
  });
  const next = j.nextRecordPosition;
  return {
    total: j.numberOfRecords,
    next: typeof next === "number" ? next : null,
    speeches,
    names: [...names],
  };
}
