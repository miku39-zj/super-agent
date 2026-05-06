import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";
import { chunkText } from "./chunker.js";
import { buildIndex, embedText, search } from "./vectorStore.js";
import { rerank } from "./reranker.js";
import { Document } from "./types.js";

const qwen = createOpenAI({
  baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  apiKey: process.env.DASHSCOPE_API_KEY,
});

function isInappropriateContentBlock(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg.includes("inappropriate-content") ||
    msg.includes("inappropriate content") ||
    msg.includes("Input data may contain inappropriate content")
  );
}

// 轻度脱敏：避免把明显露骨词原样送进生成模型导致合规失败
function sanitizeForLLM(text: string): string {
  return text
    .replace(/\b(whore|bitch|slut)\b/gi, "[redacted]")
    .replace(/\b(fuck|f\*+k|dick|c\*+k)\b/gi, "[redacted]");
}

function isProbablySensitive(text: string): boolean {
  return /\b(whore|bitch|slut|fuck|dick)\b/i.test(text);
}

export class RAGPipeline {
  private chunks: Awaited<ReturnType<typeof buildIndex>> = [];

  async addDocuments(docs: Document[]): Promise<void> {
    const raw = (await Promise.all(docs.map((doc) => chunkText(doc.id, doc.content)))).flat();
    this.chunks = await buildIndex(raw);
    console.log(`Indexed ${this.chunks.length} chunks from ${docs.length} documents`);
  }

  async query(question: string): Promise<string> {
    const candidates = await search(question, 10);
    const reranked = await rerank(question, candidates, 3);
    const rawContext = reranked.map((r) => r.chunk.content).join("\n\n---\n\n");
    const context = sanitizeForLLM(rawContext);

    const basePrompt = (ctx: string) =>
      `Answer the question based on the context below.\n\nContext:\n${ctx}\n\nQuestion: ${question}`;

    try {
      const { text } = await generateText({
        model: qwen("qwen-plus-latest"),
        prompt: basePrompt(context),
      });
      return text;
    } catch (e) {
      if (!isInappropriateContentBlock(e)) throw e;

      // 降级：过滤掉高风险 chunk，再尝试一次（避免整条链路崩）
      const filtered = reranked
        .map((r) => r.chunk.content)
        .filter((c) => !isProbablySensitive(c))
        .join("\n\n---\n\n");
      const safeContext = sanitizeForLLM(filtered);

      if (!safeContext.trim()) {
        return "触发了内容合规拦截，且可用上下文为空，无法继续回答。";
      }

      const { text } = await generateText({
        model: qwen("qwen-plus-latest"),
        prompt: basePrompt(safeContext),
      });
      return text;
    }
  }
}
