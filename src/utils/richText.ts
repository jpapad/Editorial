// Text with a few words in color (a picture book's key words: "*Μπαμ!*").
// TextData keeps its plain `text`; `emphasis` lists the words to color.
// These helpers split the text into words, mark the emphasised ones and
// wrap them into lines the way Konva wraps plain text (by word, at the box
// width) — so CanvasEditor can draw it word by word. Pure: the caller
// passes a measure function (canvas measureText in the browser).

export interface RichWord {
  text: string;
  /** Printed in the emphasis color. */
  em: boolean;
  /** Width of the word, without the space after it. */
  width: number;
}

export interface RichLine {
  words: RichWord[];
  /** Width of the line, spaces included. */
  width: number;
}

/** Lower-cased, accents and punctuation removed — so "Μπαμ!" matches "μπαμ". */
export function wordKey(word: string): string {
  return word
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Splits "*starred* words" out of text written by the AI: the plain text,
 * and the starred words (each may be a short phrase, stored word by word).
 */
export function takeStars(text: string): { text: string; emphasis: string[] } {
  const emphasis: string[] = [];
  const plain = text.replace(/\*([^*\n]{1,60})\*/g, (_, inner: string) => {
    for (const w of inner.split(/\s+/)) if (wordKey(w)) emphasis.push(w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));
    return inner;
  });
  return { text: plain.replace(/\*/g, ""), emphasis: [...new Set(emphasis)] };
}

/** The text in lines of words (explicit line breaks kept), each word marked when it's one of `emphasis`. */
export function wrapRichText(text: string, emphasis: string[], maxWidth: number, measure: (s: string) => number): RichLine[] {
  const keys = new Set(emphasis.map(wordKey).filter(Boolean));
  const space = measure(" ");
  const lines: RichLine[] = [];
  for (const paragraph of text.split("\n")) {
    let line: RichLine = { words: [], width: 0 };
    for (const token of paragraph.split(/ +/).filter(Boolean)) {
      const word: RichWord = { text: token, em: keys.has(wordKey(token)), width: measure(token) };
      const next = line.words.length ? line.width + space + word.width : word.width;
      if (line.words.length && next > maxWidth) {
        lines.push(line);
        line = { words: [word], width: word.width };
      } else {
        line.words.push(word);
        line.width = next;
      }
    }
    lines.push(line);
  }
  return lines;
}
