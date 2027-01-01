/**
 * 郵便番号から「あなたの代表」を表示する。
 * 対応表を丸ごと読み込んでブラウザ内で照合し、入力値はどこにも送信・記録しない（URL にも入れない）。
 */
import { useEffect, useRef, useState } from "preact/hooks";
import "./PostalLookup.css";
import { takeHandoff } from "../lib/client/handoff.ts";
import {
  AMBIGUITY_TEXT,
  BASIS_TEXT,
  dissolvedOf,
  formatPostal,
  type LookupResult,
  lookupPostal,
  type PostalPayload,
  sourcesFor,
} from "../lib/postal-lookup.ts";
import RepCardMaker, { type RepCardProps } from "./RepCardMaker.tsx";

type Props = {
  /** 対応表のURL */
  dataUrl: string;
  /** サンプルデータのときの入力例 */
  examples: { postal: string; note: string }[];
  /** 入力欄に薄く出す例（「例：100-0014」）。データにある番号を渡す */
  placeholder?: string | undefined;
  /** わたしの代表カード（画像）に入れる文 */
  card: RepCardProps;
};

let payloadPromise: Promise<PostalPayload> | null = null;
function loadPayload(url: string): Promise<PostalPayload> {
  payloadPromise ??= fetch(url).then((r) => {
    if (!r.ok) throw new Error(`対応表を読み込めませんでした（${r.status}）`);
    return r.json() as Promise<PostalPayload>;
  });
  return payloadPromise;
}

export default function PostalLookup({ dataUrl, examples, placeholder, card }: Props) {
  const [input, setInput] = useState("");
  const [result, setResult] = useState<LookupResult | null>(null);
  const [payload, setPayload] = useState<PostalPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);

  const run = async (value: string) => {
    setError(null);
    setLoading(true);
    try {
      const p = await loadPayload(dataUrl);
      setPayload(p);
      setResult(lookupPostal(p, value));
      requestAnimationFrame(() => resultRef.current?.focus());
    } catch (e) {
      payloadPromise = null;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  // ヘッダーの検索欄から渡された郵便番号（sessionStorage 経由）
  useEffect(() => {
    const handed = takeHandoff("postal");
    if (handed) {
      setInput(formatPostal(handed));
      void run(handed);
    }
  }, []);

  return (
    <div class="lookup">
      <form
        class="form"
        onSubmit={(e) => {
          e.preventDefault();
          void run(input);
        }}
      >
        <label for="postal-input" class="label">
          郵便番号（7桁）
        </label>
        <div class="row">
          <input
            id="postal-input"
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            placeholder={placeholder}
            value={input}
            onInput={(e) => setInput((e.target as HTMLInputElement).value)}
            onFocus={() => void loadPayload(dataUrl).catch(() => {})}
            aria-describedby="postal-privacy"
          />
          <button type="submit" class="btn btn-primary" disabled={loading}>
            {loading ? "照合中…" : "調べる"}
          </button>
        </div>
        <p id="postal-privacy" class="small sub">
          入力した郵便番号は、このブラウザの中だけで照合します。どこにも送信・記録しません（全国分の対応表を読み込んで手元で探しています）。
        </p>
        {examples.length > 0 && (
          <p class="small sub examples">
            サンプルの入力例：
            {examples.map((ex) => (
              <button
                type="button"
                class="example"
                key={ex.postal}
                onClick={() => {
                  setInput(formatPostal(ex.postal));
                  void run(ex.postal);
                }}
              >
                {formatPostal(ex.postal)}（{ex.note}）
              </button>
            ))}
          </p>
        )}
      </form>

      <div ref={resultRef} tabIndex={-1} aria-live="polite" class="result">
        {error && <p class="error">{error}</p>}
        {result?.status === "invalid" && (
          <p class="error">
            郵便番号は7桁の数字で入力してください（ハイフンはあってもなくても構いません）。
          </p>
        )}
        {result?.status === "not-found" && (
          <p class="error">
            {formatPostal(result.postal)} は対応表に見つかりませんでした。番号をご確認ください。
          </p>
        )}
        {result?.status === "found" && payload && (
          <Found result={result} payload={payload} card={card} />
        )}
      </div>
    </div>
  );
}

function Found({
  result,
  payload,
  card,
}: {
  result: Extract<LookupResult, { status: "found" }>;
  payload: PostalPayload;
  card: RepCardProps;
}) {
  return (
    <div class="found">
      <h2 class="title">
        〒{formatPostal(result.postal)}
        <span class="sub places">{result.places.join("、")}</span>
      </h2>
      {result.groups.map((g) => {
        // 解散中の院の区（決定事項47②）：解散したときの議員であることを書く
        const dissolved = dissolvedOf(payload, g.districts[0] ?? -1);
        return (
          <section class="card group" key={g.kind}>
            <h3 class="group-title">{g.label}</h3>
            {dissolved && (
              <p class="small note dissolved" role="note">
                {dissolved.notice}
                <span class="sub">
                  （解散の日の出典：
                  <a href={dissolved.source.url} rel="noopener">
                    {dissolved.source.publisher}「{dissolved.source.title}」
                  </a>
                  、取得日 {dissolved.source.retrievedAt}）
                </span>
              </p>
            )}
            {g.ambiguous && (
              <div class="small note">
                <p>
                  この郵便番号からは、選挙区を1つに決められません。候補は次の{g.districts.length}
                  つです。
                </p>
                {g.reasons.length > 0 && (
                  <ul class="reasons">
                    {g.reasons.map((r) => (
                      <li key={r}>{AMBIGUITY_TEXT[r]}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {g.districts.map((di) => {
              const d = payload.districts[di];
              if (!d) return null;
              return (
                <div class="district" key={di}>
                  <p class="district-name">
                    <a href={d.url}>{d.name}</a>
                    {g.ambiguous && <span class="pill">候補</span>}
                  </p>
                  {d.pending ? (
                    <p class="small sub">{d.chamber}の議員のデータは準備中です</p>
                  ) : (
                    <MemberList
                      ids={d.members}
                      payload={payload}
                      collapse={d.members.length > 6}
                      word={dissolved ? "解散したときの議員" : "現職の議員"}
                    />
                  )}
                </div>
              );
            })}
            {g.bases.length > 0 && (
              <details class="small basis">
                <summary>この区に決めた方法</summary>
                {g.bases.map((b) => (
                  <p key={b}>{BASIS_TEXT[b]}</p>
                ))}
              </details>
            )}
          </section>
        );
      })}
      {/* 郵便番号を変えたら、選んだ選挙区と画像を作り直す。カードには選挙区だけを渡す（郵便番号・町の名前は渡さない） */}
      <RepCardMaker key={result.postal} groups={result.groups} payload={payload} card={card} />
      <p class="small sub">
        出典：
        {sourcesFor(payload, result).map((s, i) => (
          <span key={s.url}>
            {i > 0 && "、"}
            <a href={s.url} rel="noopener">
              {s.title}
            </a>
            （取得日 {s.retrievedAt}）
          </span>
        ))}
      </p>
    </div>
  );
}

function MemberList({
  ids,
  payload,
  collapse,
  word,
}: {
  ids: number[];
  payload: PostalPayload;
  collapse: boolean;
  /** 「現職の議員」。解散中の院は「解散したときの議員」 */
  word: string;
}) {
  if (ids.length === 0) return <p class="small sub">{word}はいません（欠員）</p>;
  const list = (
    <ul class="members">
      {ids.map((i) => {
        const m = payload.members[i];
        if (!m) return null;
        return (
          <li key={i}>
            <a href={m.url}>{m.name}</a>
            <span class="sub kana">{m.kana}</span>
            <span class="pill">
              <span class={`swatch bg-${m.color}`} aria-hidden="true" />
              {m.faction}
            </span>
          </li>
        );
      })}
    </ul>
  );
  return collapse ? (
    <details>
      <summary>
        {word} {ids.length}人を表示
      </summary>
      {list}
    </details>
  ) : (
    list
  );
}
