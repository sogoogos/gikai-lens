/** 国会で出た言葉の図の、保存・投稿用の画像（決定事項78・82）。ページの図と同じ並べ方で、大きく出す */
import { C, frame, h, INNER, type SectionImage, sourceLine } from "./card-image.ts";
import { formatNumber } from "./format.ts";
import { wordShare } from "./section-share.ts";
import { lensCloud } from "./word-cloud.ts";
import { FIELD_COLOR, FIELD_LABEL } from "./word-fields.ts";
import { kokkaiWords, monthLabel, type WordPageView, wordPages, wordRows } from "./words.ts";

const LENS = 1000;

function image(page: WordPageView, sourceId: string): SectionImage {
  const share = wordShare(page);
  const rows = wordRows(page).sort((a, b) => b.speeches - a.speeches || (a.word < b.word ? -1 : 1));
  const placed = lensCloud(rows.slice(0, 44), { diameter: LENS, min: 26, max: 136, gap: 16 });
  // 分野は、どの月の画像でも同じ順に書く
  const shown = new Set(placed.map((p) => p.item.field));
  const fields = (Object.keys(FIELD_LABEL) as (keyof typeof FIELD_LABEL)[]).filter((f) =>
    shown.has(f),
  );
  const partial = page.month
    ? page.partial && "この月"
    : page.year.months.find((m) => m.partial)?.month;
  return {
    file: share.image.slice(1),
    element: frame({
      title: `国会で出た言葉 ${page.label}`,
      lead: `${formatNumber(page.period.meetings)}の会議・${formatNumber(page.period.speeches)}件の発言から、ほかの月より多く出た言葉${page.month ? "" : "を1年分"}`,
      path: share.path,
      body: [
        h(
          {
            width: INNER,
            justifyContent: "center",
            padding: "28px 0",
            borderRadius: 32,
            background: "#eaf1ee",
          },
          h(
            {
              position: "relative",
              width: LENS,
              height: LENS,
              borderRadius: LENS,
              background: "#fff",
              boxShadow: "0 0 0 3px #c9dcd4",
            },
            ...placed.map((p) =>
              h(
                {
                  position: "absolute",
                  left: p.x - LENS / 2,
                  top: p.y - p.size / 2,
                  width: LENS,
                  justifyContent: "center",
                  fontSize: p.size,
                  lineHeight: 1,
                  color: FIELD_COLOR[p.item.field],
                },
                p.item.word,
              ),
            ),
          ),
        ),
        h(
          { width: INNER, flexWrap: "wrap", gap: "8px 28px" },
          ...fields.map((f) =>
            h(
              { alignItems: "center", gap: 10, fontSize: 28, color: C.text },
              h({ width: 22, height: 22, borderRadius: 22, background: FIELD_COLOR[f] }),
              FIELD_LABEL[f],
            ),
          ),
        ),
      ],
      notes: [
        "字の大きさは、その言葉が出た発言の数です。賛成・反対や、重要さを表すものではありません。色は、その言葉がよく出た委員会の分野です（党の色ではありません）。",
        partial &&
          `${partial === "この月" ? partial : monthLabel(partial)}の会議録は、まだ出そろっていないことがあります。`,
        "言葉は、数の規則で選んでいます。選び方と、全部の言葉は、下のページにあります。",
      ],
      source: sourceLine([sourceId]),
    }),
  };
}

export const wordSectionImages = (): SectionImage[] =>
  wordPages.map((p) => image(p, kokkaiWords?.sourceId ?? ""));
