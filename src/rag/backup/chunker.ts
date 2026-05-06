import { Chunk } from "../types.js";

const SENTENCE_END = new Set([".", "!", "?"]);

function isDigit(ch: string | undefined): boolean {
  return ch != null && ch >= "0" && ch <= "9";
}

/** 按 `.` `!` `?` 切句；`3.14` 这类小数点不切分 */
function splitIntoSentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const sentences: string[] = [];
  let buf = "";
  const n = trimmed.length;

  for (let i = 0; i < n; i++) {
    const c = trimmed[i]!;
    buf += c;

    if (!SENTENCE_END.has(c)) continue;

    if (
      c === "." &&
      isDigit(trimmed[i - 1]) &&
      isDigit(trimmed[i + 1])
    ) {
      continue;
    }

    const s = buf.trim();
    if (s) sentences.push(s);
    buf = "";

    while (i + 1 < n && /\s/.test(trimmed[i + 1]!)) {
      i++;
    }
  }

  const tail = buf.trim();
  if (tail) sentences.push(tail);

  return sentences;
}

/** 单句超过 chunkSize 时按固定长度硬切（保证不超过上限） */
function hardChunkLongSentence(sentence: string, chunkSize: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < sentence.length; i += chunkSize) {
    out.push(sentence.slice(i, i + chunkSize));
  }
  return out;
}

/** 将句子合并为多个块，每块字符数不超过 chunkSize */
function packSentences(sentences: string[], chunkSize: number): string[] {
  const packs: string[] = [];
  let current = "";

  const flush = () => {
    const t = current.trim();
    if (t) packs.push(t);
    current = "";
  };

  for (const sent of sentences) {
    if (sent.length > chunkSize) {
      flush();
      packs.push(...hardChunkLongSentence(sent, chunkSize));
      continue;
    }

    const sep = current.length > 0 ? " " : "";
    const candidate = current + sep + sent;
    if (candidate.length <= chunkSize) {
      current = candidate;
    } else {
      flush();
      current = sent;
    }
  }

  flush();
  return packs;
}

/** 相邻块之间保留 overlap 字符重叠（与原先滑动窗口语义一致） */
function applyOverlap(packs: string[], overlap: number): string[] {
  if (overlap <= 0 || packs.length <= 1) return [...packs];

  return packs.map((p, i) => {
    if (i === 0) return p;
    const prev = packs[i - 1]!;
    const tail = prev.slice(Math.max(0, prev.length - overlap));
    const needSpace =
      tail.length > 0 &&
      p.length > 0 &&
      !/\s$/.test(tail) &&
      !/^\s/.test(p);
    return tail + (needSpace ? " " : "") + p;
  });
}

export function chunkText(
  docId: string,
  text: string,
  chunkSize = 500,
  overlap = 50
): Chunk[] {
  const sentences = splitIntoSentences(text);
  if (sentences.length === 0) return [];

  const packed = packSentences(sentences, chunkSize);
  const withOverlap = applyOverlap(packed, overlap);

  return withOverlap.map((content, index) => ({
    id: `${docId}-${index}`,
    docId,
    content,
  }));
}
