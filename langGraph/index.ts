import { config as loadEnv } from 'dotenv';
import { AIMessageChunk, HumanMessage } from '@langchain/core/messages';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';

import { createQwenReactAgent } from './agent.js';

const _here = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(_here, '..', '.env') });

function isAIMessageChunk(msg: unknown): msg is AIMessageChunk {
  return msg instanceof AIMessageChunk;
}

function textFromAIMessageChunk(msg: AIMessageChunk): string {
  const c = msg.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part)
          return String((part as { text?: string }).text ?? '');
        return '';
      })
      .join('');
  }
  return '';
}

function formatToolOutput(output: unknown): string {
  if (output == null) return String(output);
  if (typeof output === 'string') return output;
  if (typeof output === 'object') {
    const o = output as Record<string, unknown>;
    if (typeof o.content === 'string') return o.content;
    const kwargs = o.kwargs as Record<string, unknown> | undefined;
    if (kwargs && typeof kwargs.content === 'string') return kwargs.content;
  }
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

async function runTurn(
  agent: ReturnType<typeof createQwenReactAgent>,
  userText: string,
) {
  process.stdout.write('Assistant: ');

  const stream = await agent.stream(
    { messages: [new HumanMessage(userText)] },
    {
      configurable: { thread_id: 'langgraph-cli' },
      streamMode: ['messages', 'tools'],
    },
  );

  for await (const chunk of stream) {
    if (!Array.isArray(chunk)) continue;
    const [mode, payload] = chunk as [string, unknown];

    if (mode === 'messages') {
      const tuple = payload as [unknown, Record<string, unknown>];
      const msg = tuple[0];
      if (isAIMessageChunk(msg)) {
        const t = textFromAIMessageChunk(msg);
        if (t.length > 0) process.stdout.write(t);
      }
      continue;
    }

    if (mode === 'tools') {
      const ev = payload as {
        event: string;
        name?: string;
        input?: unknown;
        output?: unknown;
        error?: unknown;
      };
      if (ev.event === 'on_tool_start') {
        process.stdout.write(
          `\n  [调用工具: ${ev.name}(${JSON.stringify(ev.input)})]`,
        );
      } else if (ev.event === 'on_tool_end') {
        process.stdout.write(
          `\n  [工具返回: ${formatToolOutput(ev.output)}]\n`,
        );
      } else if (ev.event === 'on_tool_error') {
        process.stdout.write(`\n  [工具错误: ${String(ev.error)}]\n`);
      }
    }
  }

  console.log();
}

async function main() {
  let agent;
  try {
    agent = createQwenReactAgent();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }

  const rl = createInterface({ input, output });

  console.log(
    'Super Agent v0.1 — LangGraph / Qwen (type "exit" to quit)\n',
  );

  try {
    process.stdout.write('You: ');
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed || trimmed === 'exit') {
        console.log('Bye!');
        break;
      }

      try {
        await runTurn(agent, trimmed);
      } catch (e) {
        console.error('\n[错误]', e instanceof Error ? e.message : e);
      }

      process.stdout.write('You: ');
    }
  } finally {
    rl.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
