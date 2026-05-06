import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { Chunk } from "./types.js";

const splitter = new RecursiveCharacterTextSplitter({
  chunkSize: 500,
  chunkOverlap: 50,
});

export async function chunkText(docId: string, text: string): Promise<Chunk[]> {
  const docs = await splitter.createDocuments([text]);
  return docs.map((doc, i) => ({
    id: `${docId}-${i}`,
    docId,
    content: doc.pageContent,
  }));
}
