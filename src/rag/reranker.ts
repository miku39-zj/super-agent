import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";
import { SearchResult } from "./types.js";

const qwen = createOpenAI({
  baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  apiKey: process.env.DASHSCOPE_API_KEY,
});

function scoreFromText(text: string): number {
  const score = parseInt(text.trim(), 10);
  if (Number.isFinite(score) && score >= 1 && score <= 10) return score;
  return 0;
}

function isInappropriateContentBlock(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg.includes("inappropriate-content") ||
    msg.includes("inappropriate content") ||
    msg.includes("Input data may contain inappropriate content")
  );
}

export async function rerank(
  query: string,
  results: SearchResult[],
  topK = 3
): Promise<SearchResult[]> {
  const scored = await Promise.all(
    results.map(async (result) => {
      try {
        const { text } = await generateText({
          model: qwen("qwen-plus-latest"),
          prompt: `Rate how relevant this passage is for answering the query. Reply with only a number 1-10.\n\nQuery: ${query}\n\nPassage: ${result.chunk.content}`,
        });
        return { ...result, score: scoreFromText(text) };
      } catch (e) {
        // DashScope 可能因为内容合规返回 failed response（HTTP 200），AI SDK 会在解析时报错；
        // 对 rerank 来说直接降权即可，避免整个 pipeline 被中断。
        const score = isInappropriateContentBlock(e) ? 0 : 0;
        return { ...result, score };
      }
    })
  );
  return scored.sort((a, b) => b.score - a.score).slice(0, topK);
}
