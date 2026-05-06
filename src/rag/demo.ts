import "dotenv/config";
import { RAGPipeline } from "./pipeline.js";
import { loadPDF } from "./loader.js";

const pdfDoc = await loadPDF("doc/story-test.pdf");

const pipeline = new RAGPipeline();
await pipeline.addDocuments([pdfDoc]);

const questions = ['小说第二章出现的人物'];

for (const q of questions) {
  console.log(`\nQ: ${q}`);
  const answer = await pipeline.query(q);
  console.log(`A: ${answer}`);
}
