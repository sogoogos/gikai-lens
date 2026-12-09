/**
 * かな → ローマ字（外務省ヘボン式：パスポートの表記方式）。URL の slug 用。
 * - 長音は表記しない（おう・おお → o、うう → u）。ただし、かなだけでは語の切れ目が分からないので、
 *   次の形はまとめない：「o＋う＋え」（いのうえ → inoue）、語末の「o＋お」（ひろお → hiroo）。
 *   長音が取り込むのは1音まで（おおおか → ooka）
 * - ん は常に n
 * - っ は次の子音を重ねる（ch の前は t）
 *
 * 長音の判断が読みの区切りに左右される語（長音のあとに母音が続く・「o＋お」・「u＋う」・「o＋う＋ち」）は
 * uncertainRomajiWords で返す。取り込みの差分の報告に出して、人が確かめる。
 *
 * slug は初回付与時にだけ使い、以後はデータに保存した値を使う（改名や規則変更で URL を変えない）。
 */

// biome-ignore format: 五十音表として読みやすくするため
const BASE: Record<string, string> = {
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no",
  は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo",
  や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro",
  わ: "wa", ゐ: "i", ゑ: "e", を: "o", ん: "n",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
  ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
  ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
  ゔ: "bu",
  ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o",
};

// biome-ignore format: 五十音表として読みやすくするため
const YOON: Record<string, string> = {
  きゃ: "kya", きゅ: "kyu", きょ: "kyo",
  しゃ: "sha", しゅ: "shu", しょ: "sho",
  ちゃ: "cha", ちゅ: "chu", ちょ: "cho",
  にゃ: "nya", にゅ: "nyu", にょ: "nyo",
  ひゃ: "hya", ひゅ: "hyu", ひょ: "hyo",
  みゃ: "mya", みゅ: "myu", みょ: "myo",
  りゃ: "rya", りゅ: "ryu", りょ: "ryo",
  ぎゃ: "gya", ぎゅ: "gyu", ぎょ: "gyo",
  じゃ: "ja", じゅ: "ju", じょ: "jo",
  ぢゃ: "ja", ぢゅ: "ju", ぢょ: "jo",
  びゃ: "bya", びゅ: "byu", びょ: "byo",
  ぴゃ: "pya", ぴゅ: "pyu", ぴょ: "pyo",
};

function katakanaToHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

const VOWELS = new Set(["a", "i", "u", "e", "o"]);

/** 1語（空白を含まない）を音節のローマ字に分ける */
function syllablesOf(word: string): string[] {
  const chars = [...katakanaToHiragana(word)];
  const syllables: string[] = [];
  let geminate = false;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] ?? "";
    if (c === "っ") {
      geminate = true;
      continue;
    }
    if (c === "ー") continue; // 長音記号は表記しない
    const pair = c + (chars[i + 1] ?? "");
    let roma = YOON[pair];
    if (roma) i++;
    else roma = BASE[c];
    if (roma === undefined) continue; // かな以外は捨てる
    if (geminate) {
      roma = (roma.startsWith("ch") ? "t" : roma[0]) + roma;
      geminate = false;
    }
    syllables.push(roma);
  }
  return syllables;
}

/** 1語をローマ字にする。uncertain は、長音の判断が読みの区切りに左右される形があったか */
function convertWord(word: string): { romaji: string; uncertain: boolean } {
  const syllables = syllablesOf(word);
  const out: string[] = [];
  let uncertain = false;
  // 直前の音節が、すでに長音を1つ取り込んだか（おおおか の3つめの お は取り込まない）
  let absorbed = false;
  for (let i = 0; i < syllables.length; i++) {
    const s = syllables[i] ?? "";
    const prev = out[out.length - 1];
    const next = syllables[i + 1];
    // 長音の省略：o+u, o+o → o、u+u → u（直前の音節が該当母音で終わり、次が単独の母音）
    const longVowel =
      prev !== undefined &&
      !absorbed &&
      ((prev.endsWith("o") && (s === "u" || s === "o")) || (prev.endsWith("u") && s === "u"));
    if (longVowel) {
      const wordEndOo = next === undefined && s === "o"; // ひろお
      // 語の切れ目でも同じ形になるもの（人が確かめる）：長音のあとに母音が続く（こう＋いち／いの＋うえ）、
      // 「o＋お」（おお＋の／とよ＋おか）、「u＋う」（ゆう＋き／まつ＋うら）、「o＋う＋ち」（こう＋ち／ほりの＋うち）
      if (
        (next !== undefined && VOWELS.has(next)) ||
        s === "o" ||
        prev.endsWith("u") ||
        next === "chi"
      )
        uncertain = true;
      const keep = wordEndOo || (s === "u" && next === "e"); // いのうえ
      if (!keep) {
        absorbed = true;
        continue;
      }
    }
    out.push(s);
    absorbed = false;
  }
  return { romaji: out.join(""), uncertain };
}

function words(kana: string): string[] {
  return kana.trim().split(/[\s　・]+/);
}

/** かな（空白区切り可）→ ハイフン区切りの小文字ローマ字 */
export function kanaToRomajiSlug(kana: string): string {
  return words(kana)
    .map((w) => convertWord(w).romaji)
    .filter((w) => w.length > 0)
    .join("-");
}

/**
 * 長音の判断が読みの区切りに左右される語（かな）を返す。
 * 例：こういち（こう＋いち → koichi）といのうえ（いの＋うえ → inoue）は、かなの形だけでは見分けられない
 */
export function uncertainRomajiWords(kana: string): string[] {
  return words(kana).filter((w) => convertWord(w).uncertain);
}

/** 人の slug（m123-kaku-ichiro） */
export function personSlug(id: string, kana: string): string {
  const r = kanaToRomajiSlug(kana);
  return r ? `${id}-${r}` : id;
}
