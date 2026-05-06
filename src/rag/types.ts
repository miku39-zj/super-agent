export interface Document {
  id: string;
  content: string;
  metadata?: Record<string, string>;
}

export interface Chunk {
  id: string;
  docId: string;
  content: string;
  embedding?: number[];
}

export interface SearchResult {
  chunk: Chunk;
  score: number;
}
