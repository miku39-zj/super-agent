import { ChromaClient, Collection } from "chromadb";
import { Chunk, SearchResult } from "../types.js";

const chroma = new ChromaClient();
let collection: Collection;

export async function initCollection(name = "rag"): Promise<void> {
  collection = await chroma.getOrCreateCollection({ name });
}

export async function buildIndex(chunks: Chunk[]): Promise<Chunk[]> {
  await collection.upsert({
    ids: chunks.map((c) => c.id),
    documents: chunks.map((c) => c.content),
    metadatas: chunks.map((c) => ({ docId: c.docId })),
  });
  return chunks;
}

// Delete all chunks for a doc, then re-index with new chunks
export async function updateDocument(docId: string, newChunks: Chunk[]): Promise<void> {
  const existing = await collection.get({ where: { docId } });
  if (existing.ids.length > 0) {
    await collection.delete({ ids: existing.ids });
  }
  await collection.upsert({
    ids: newChunks.map((c) => c.id),
    documents: newChunks.map((c) => c.content),
    metadatas: newChunks.map((c) => ({ docId: c.docId })),
  });
}

export async function search(query: string, topK = 10): Promise<SearchResult[]> {
  const results = await collection.query({ queryTexts: [query], nResults: topK });
  const ids = results.ids[0] ?? [];
  const docs = results.documents[0] ?? [];
  const distances = results.distances?.[0] ?? [];
  const metadatas = results.metadatas[0] ?? [];
  return ids.map((id, i) => ({
    chunk: { id, docId: (metadatas[i] as { docId: string }).docId, content: docs[i] ?? "" },
    score: 1 - (distances[i] ?? 0),
  }));
}
