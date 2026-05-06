import OpenAI from "openai";
import { Chunk, SearchResult } from "../types.js";

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function embedText(text: string): Promise<number[]> {
  const res = await openai.embeddings.create({
    model: "text-embedding-3-small",
    input: text,
  });
  return res.data[0].embedding;
}

function cosineSimilarity(a: number[], b: number[]): number {
  const dot = a.reduce((sum, v, i) => sum + v * b[i], 0);
  const normA = Math.sqrt(a.reduce((sum, v) => sum + v * v, 0));
  const normB = Math.sqrt(b.reduce((sum, v) => sum + v * v, 0));
  return dot / (normA * normB);
}

export async function buildIndex(chunks: Chunk[]): Promise<Chunk[]> {
  return Promise.all(
    chunks.map(async (chunk) => ({
      ...chunk,
      embedding: await embedText(chunk.content),
    }))
  );
}

export function search(
  queryEmbedding: number[],
  chunks: Chunk[],
  topK = 10
): SearchResult[] {
  return chunks
    .map((chunk) => ({
      chunk,
      score: cosineSimilarity(queryEmbedding, chunk.embedding!),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
