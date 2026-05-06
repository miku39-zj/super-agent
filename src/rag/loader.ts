import { readFile } from "fs/promises";
import path from "node:path";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { fileURLToPath } from "node:url";
import { Document } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const standardFontDataUrl = path.resolve(
  __dirname,
  "../../node_modules/pdfjs-dist/standard_fonts/"
) + path.sep;

export async function loadPDF(filePath: string): Promise<Document> {
  const buffer = await readFile(filePath);
  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    standardFontDataUrl,
  }).promise;

  let text = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    text += content.items.map((item: any) => item.str).join(" ") + "\n";
  }

  const id = filePath.split("/").pop()!.replace(".pdf", "");
  return { id, content: text.trim() };
}
