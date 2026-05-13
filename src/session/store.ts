import { existsSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelMessage } from 'ai';

const SESSION_DIR = '.sessions';

export interface SessionEntry {
  type: 'message';
  timestamp: string;
  message: ModelMessage;
}

/** 兼容旧版 jsonl：message 曾被写成纯字符串 */
function normalizeStoredMessage(raw: unknown): ModelMessage | null {
  if (typeof raw === 'string') {
    return { role: 'user', content: raw };
  }
  if (!raw || typeof raw !== 'object' || !('role' in raw)) {
    return null;
  }
  if (typeof (raw as { role: unknown }).role !== 'string') {
    return null;
  }
  return raw as ModelMessage;
}

export class SessionStore {
  private dir: string;
  private sessionId: string;

  constructor(sessionId: string = 'default') {
    this.sessionId = sessionId;
    this.dir = SESSION_DIR;
    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true });
    }
  }

  private get filePath(): string {
    return join(this.dir, `${this.sessionId}.jsonl`);
  }

  append(message: ModelMessage | string): void {
    const normalized =
      typeof message === 'string'
        ? ({ role: 'user' as const, content: message } satisfies ModelMessage)
        : message;
    const entry: SessionEntry = {
      type: 'message',
      timestamp: new Date().toISOString(),
      message: normalized,
    };
    appendFileSync(this.filePath, JSON.stringify(entry) + '\n', 'utf-8');
  }

  appendAll(messages: ModelMessage[]): void {
    for (const msg of messages) {
      this.append(msg);
    }
  }

  load(): ModelMessage[] {
    if (!existsSync(this.filePath)) return [];
    const content = readFileSync(this.filePath, 'utf-8').trim();
    if (!content) return [];

    const messages: ModelMessage[] = [];
    for (const line of content.split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry: SessionEntry = JSON.parse(line);
        if (entry.type === 'message') {
          const normalized = normalizeStoredMessage(entry.message);
          if (normalized) messages.push(normalized);
        }
      } catch {
        /* skip malformed lines */
      }
    }
    return messages;
  }

  exists(): boolean {
    return existsSync(this.filePath);
  }
}
