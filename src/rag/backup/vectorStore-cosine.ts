import { createOpenAI } from "@ai-sdk/openai";
import { embed } from "ai";
import { Chunk, SearchResult } from "../types.js";

const qwen = createOpenAI({
  baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  apiKey: process.env.DASHSCOPE_API_KEY,
});

export async function embedText(text: string): Promise<number[]> {
  const { embedding } = await embed({
    model: qwen.embedding("text-embedding-v3"),
    value: text,
  });
  return embedding;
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
