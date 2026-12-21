/**
 * 「わたしの代表カード」を作る欄（郵便番号の結果の下）。画像の中身と描き方は lib/rep-card.ts。
 * 画像はこのブラウザの中で作る。「画像を共有」を押したときだけ、端末の共有の画面に画像を渡す。
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { formatNumber } from "../lib/format.ts";
import { dissolvedOf, type LookupGroup, type PostalPayload } from "../lib/postal-lookup.ts";
import {
  choosable,
  defaultChoice,
  drawRepCard,
  type RepCardChoice,
  type RepCardMeta,
  repCardModel,
  repCardText,
} from "../lib/rep-card.ts";

export type RepCardProps = RepCardMeta & {
  /** 共有の文（ページの題名とハッシュタグ。決定事項42） */
  shareTitle: string;
  hashtag: string;
};

const FILE_NAME = "gikai-lens-watashi-no-daihyou.png";
/** フォントを待つ時間の上限（ミリ秒）。過ぎたら端末の字で描く */
const FONT_WAIT = 5000;

async function loadFonts(family: string, text: string): Promise<void> {
  await Promise.race([
    Promise.allSettled([400, 700].map((w) => document.fonts.load(`${w} 24px ${family}`, text))),
    new Promise((ok) => setTimeout(ok, FONT_WAIT)),
  ]);
}

export default function RepCardMaker({
  groups,
  payload,
  card,
}: {
  groups: LookupGroup[];
  payload: PostalPayload;
  card: RepCardProps;
}) {
  // 一度開いたら、閉じても中身を残す（選んだ選挙区が、開き直したときに戻らないように）
  const [opened, setOpened] = useState(false);
  return (
    // 結果の欄（aria-live）の中にあるので、選ぶたびに画像の中身を全部読み上げないよう、ここは止める
    <details
      class="card rep-card"
      aria-live="off"
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) setOpened(true);
      }}
    >
      <summary>画像にする（わたしの代表カード）</summary>
      {opened && <Maker groups={groups} payload={payload} card={card} />}
    </details>
  );
}

function Maker({
  groups,
  payload,
  card,
}: {
  groups: LookupGroup[];
  payload: PostalPayload;
  card: RepCardProps;
}) {
  const { shareTitle, hashtag, ...meta } = card;
  const [choice, setChoice] = useState<RepCardChoice>(() => defaultChoice(payload, groups));
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const model = repCardModel(payload, groups, choice, meta);
  const choiceKey = JSON.stringify(choice);

  // 選んだ選挙区が変わるたびに描き直す（画像の中身は choice だけで決まる）。
  // 先に始めた描画が後から終わっても、新しいものを上書きしない
  useEffect(() => {
    let stale = false;
    setFile(null);
    const canvas = canvasRef.current;
    if (!model || !canvas) {
      setStatus("");
      return;
    }
    setStatus("画像を作っています…");
    (async () => {
      const family = getComputedStyle(document.body).fontFamily;
      await loadFonts(family, repCardText(model).join(""));
      if (stale) return;
      drawRepCard(canvas, model, family);
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
      if (stale) return;
      if (!blob) throw new Error("PNG を作れない");
      setFile(new File([blob], FILE_NAME, { type: "image/png" }));
      setStatus("");
    })().catch(() => {
      if (!stale) setStatus("画像を作れませんでした。");
    });
    return () => {
      stale = true;
    };
  }, [choiceKey]);

  const save = () => {
    if (!file) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = FILE_NAME;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    setStatus("保存を始めました。ブラウザのダウンロードの表示を確かめてください。");
  };
  // サンプルデータのビルドには、共有のボタンを出さない（決定事項42）
  const canShare =
    !card.sample && file !== null && navigator.canShare?.({ files: [file] }) === true;
  const share = async () => {
    if (!file) return;
    try {
      await navigator.share({
        files: [file],
        title: shareTitle,
        text: `${shareTitle} ${hashtag} ${card.url}`,
      });
    } catch (e) {
      // 利用者がやめたときは何もしない
      if (e instanceof DOMException && e.name === "AbortError") return;
      setStatus("共有の画面を開けませんでした。「画像を保存」で保存した画像を使ってください。");
    }
  };
  const pick = (kind: LookupGroup["kind"], district: number | null) =>
    setChoice((c) => ({ ...c, [kind]: district }));
  // 解散中の院の区は選べない（決定事項47③）。そのことを院ごとに1回だけ書く
  const dissolvedNotes = [
    ...new Set(groups.flatMap((g) => dissolvedOf(payload, g.districts[0] ?? -1)?.card ?? [])),
  ];

  return (
    <div class="maker">
      <p class="small note">
        画像には選挙区の名前が入るので、見た人に、住んでいる地域がおおよそ分かります。郵便番号と町の名前は入りません。画像はこの端末の中で作り、自動ではどこにも送りません。
      </p>
      <fieldset>
        <legend>画像に入れる選挙区</legend>
        {dissolvedNotes.map((text) => (
          <p class="small sub" key={text}>
            {text}
          </p>
        ))}
        {groups.map((g) => {
          const options = choosable(payload, g);
          const only = g.ambiguous ? undefined : payload.districts[options[0] ?? -1];
          const chosen = choice[g.kind] ?? null;
          if (options.length === 0) return null;
          if (only)
            return (
              <label class="choice" key={g.kind}>
                <input
                  type="checkbox"
                  checked={chosen !== null}
                  onChange={(e) =>
                    pick(g.kind, e.currentTarget.checked ? (options[0] ?? null) : null)
                  }
                />
                <span>
                  {g.label}：{only.name}
                  <span class="sub small">（{formatNumber(only.members.length)}人）</span>
                </span>
              </label>
            );
          return (
            <fieldset class="candidates" key={g.kind}>
              <legend>{g.label}：候補から、お住まいの区を選んでください</legend>
              {[null, ...options].map((i) => (
                <label class="choice" key={i ?? "none"}>
                  <input
                    type="radio"
                    name={`rep-card-${g.kind}`}
                    checked={chosen === i}
                    onChange={() => pick(g.kind, i)}
                  />
                  <span>{i === null ? "入れない" : payload.districts[i]?.name}</span>
                </label>
              ))}
            </fieldset>
          );
        })}
      </fieldset>
      {model ? (
        <>
          <canvas
            ref={canvasRef}
            class="preview"
            role="img"
            aria-label="わたしの代表カードの画像。中身は、下の「画像の中身を文字で読む」と同じです"
          />
          <div class="actions">
            <button type="button" class="btn btn-primary" disabled={!file} onClick={save}>
              画像を保存
            </button>
            {canShare && (
              <button type="button" class="btn" onClick={() => void share()}>
                画像を共有
              </button>
            )}
          </div>
        </>
      ) : (
        <p class="small">画像に入れる選挙区を選んでください。</p>
      )}
      <p class="small sub status" role="status">
        {status}
      </p>
      {model && (
        <details>
          <summary>画像の中身を文字で読む</summary>
          <ul class="text small">
            {repCardText(model).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
