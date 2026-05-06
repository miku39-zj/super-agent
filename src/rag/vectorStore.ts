import { createOpenAI } from "@ai-sdk/openai";
import { embed, embedMany } from "ai";
import { create, insert, search as oramaSearch, Orama } from "@orama/orama";
import { Chunk, SearchResult } from "./types.js";

const qwen = createOpenAI({
  baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  apiKey: process.env.DASHSCOPE_API_KEY,
});

const EMBEDDING_BATCH_SIZE = Number(process.env.RAG_EMBED_BATCH_SIZE ?? 8);
const EMBEDDING_BATCH_DELAY_MS = Number(
  process.env.RAG_EMBED_BATCH_DELAY_MS ?? 800
);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function embedText(text: string): Promise<number[]> {
  const { embedding } = await embed({
    model: qwen.embedding("text-embedding-v3"),
    value: text,
  });
  return embedding;
}

async function embedTexts(texts: string[]): Promise<number[][]> {
  const { embeddings } = await embedMany({
    model: qwen.embedding("text-embedding-v3"),
    values: texts,
  });
  return embeddings;
}

function cosineSimilarity(a: number[], b: number[]): number {
  const dot = a.reduce((sum, v, i) => sum + v * b[i], 0);
  const normA = Math.sqrt(a.reduce((sum, v) => sum + v * v, 0));
  const normB = Math.sqrt(b.reduce((sum, v) => sum + v * v, 0));
  return dot / (normA * normB);
}

// RRF merge: score = Σ 1/(k + rank)
function rrf(lists: SearchResult[][], k = 60): SearchResult[] {
  const scores = new Map<string, { chunk: Chunk; score: number }>();
  for (const list of lists) {
    list.forEach(({ chunk }, rank) => {
      const prev = scores.get(chunk.id)?.score ?? 0;
      scores.set(chunk.id, { chunk, score: prev + 1 / (k + rank + 1) });
    });
  }
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .map(({ chunk, score }) => ({ chunk, score }));
}

let indexedChunks: Chunk[] = [];
let bm25Db: Orama<{ id: "string"; content: "string"; docId: "string" }>;

export async function buildIndex(chunks: Chunk[]): Promise<Chunk[]> {
  const indexed: Chunk[] = [];

  for (let i = 0; i < chunks.length; i += EMBEDDING_BATCH_SIZE) {
    const batch = chunks.slice(i, i + EMBEDDING_BATCH_SIZE);
    const embeddings = await embedTexts(batch.map((c) => c.content));

    indexed.push(
      ...batch.map((chunk, index) => ({
        ...chunk,
        embedding: embeddings[index],
      }))
    );

    if (i + EMBEDDING_BATCH_SIZE < chunks.length) {
      await sleep(EMBEDDING_BATCH_DELAY_MS);
    }
  }

  indexedChunks = indexed;

  bm25Db = await create({
    schema: { id: "string", content: "string", docId: "string" },
  });
  for (const c of chunks) {
    await insert(bm25Db, { id: c.id, content: c.content, docId: c.docId });
  }

  return indexedChunks;
}

export async function search(
  query: string,
  topK = 10
): Promise<SearchResult[]> {
  const queryEmbedding = await embedText(query);

  // Vector search
  const vectorResults = indexedChunks
    .map((c) => ({ chunk: c, score: cosineSimilarity(queryEmbedding, c.embedding!) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  // BM25 search
  const bm25Results = await oramaSearch(bm25Db, { term: query, limit: topK });
  const bm25Hits: SearchResult[] = bm25Results.hits.map((h) => ({
    chunk: { id: h.document.id, docId: h.document.docId, content: h.document.content },
    score: h.score,
  }));

  return rrf([vectorResults, bm25Hits], 60).slice(0, topK);
}
