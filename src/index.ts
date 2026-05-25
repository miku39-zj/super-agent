import 'dotenv/config';
import { type ModelMessage } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createMockModel } from './mock-model';
import { createInterface } from 'node:readline';
import { agentLoop } from './agent-loop.js';
import { SkillRegistry } from './skills/skill-registry.js';
import { parseSlashCommand } from './skills/slash-command.js';
import { buildSystemWithSkills } from './skills/skill-system-prompt.js';
import { createSkillInvokeTool } from './skills/skill-invoke-tool.js';
import { allTools } from './tools/tools.js';
import { ToolRegistry } from './tools/tool-registry.js';
import { MCPClient, MockMCPClient } from './tools/mcp-client.js';
import { ToolDefinition } from './tools/tool-registry.js';
import { SessionStore } from './session/store'
import {
  PromptBuilder,
  coreRules,
  toolGuide,
  deferredTools,
  sessionContext,
  type PromptContext,
} from './context/prompt-builder.js';
import {
  microcompact,
  summarize,
  estimateTokens,
} from './context/compressor.js'; 
import {
  TokenTracker,
  estimateMessageTokens,
  truncateToolResults,
  ttlPrune,
  applyDefense,
} from './context/defense.js';
import { UsageTracker } from './usage/tracker.js';

const qwen = createOpenAI({
  baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  apiKey: process.env.DASHSCOPE_API_KEY,
});

const model: any = process.env.DASHSCOPE_API_KEY
  ? qwen.chat('qwen-plus-2025-04-28')
  : createMockModel();

const registry = new ToolRegistry();
registry.register(...allTools);

// 注册 tool_search 元工具
const toolSearchTool: ToolDefinition = {
  name: 'tool_search',
  description: '获取延迟工具的完整定义。传入工具名（从系统提示的延迟工具列表中选取），返回该工具的完整参数 Schema',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '工具名，如 "mcp__github__list_issues"。支持逗号分隔多个工具名' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  isConcurrencySafe: true,
  isReadOnly: true,
  profile: ['coding', 'research', 'full'],
  execute: async ({ query }: { query: string }) => {
    const results = registry.searchTools(query);
    if (results.length === 0) {
      return `没有找到匹配 "${query}" 的工具`;
    }
    return results.map(t => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
  },
};

registry.register(toolSearchTool);



/** Inject fake history with timestamps to demo TTL pruning. */
function injectFakeHistory(messages: ModelMessage[], timestamps: Map<number, number>) {
  const now = Date.now();
  const fakeHistory: Array<{ msg: ModelMessage; ageMs: number }> = [
    // 12 minutes ago — will be hard pruned
    { ageMs: 12 * 60 * 1000, msg: { role: 'user', content: '帮我看看 package.json' } },
    { ageMs: 12 * 60 * 1000, msg: { role: 'assistant', content: [{ type: 'tool-call' as const, toolCallId: 'old-1', toolName: 'read_file', input: { path: 'package.json' } }] } },
    { ageMs: 12 * 60 * 1000, msg: { role: 'tool', content: [{ type: 'tool-result' as const, toolCallId: 'old-1', toolName: 'read_file', output: { type: 'text', value: '{\n  "name": "super-agent-09",\n  "version": "0.9.0",\n  "type": "module",\n  "scripts": { "start": "tsx src/index.ts" },\n  "dependencies": {\n    "ai": "5.0.98",\n    "@ai-sdk/openai": "2.0.44",\n    "zod": "3.25.76"\n  }\n}' } }] } },
    { ageMs: 12 * 60 * 1000, msg: { role: 'assistant', content: [{ type: 'text' as const, text: 'package.json：项目名 super-agent-09，依赖 ai 和 @ai-sdk/openai。' }] } },

    // 7 minutes ago — will be soft pruned
    { ageMs: 7 * 60 * 1000, msg: { role: 'user', content: '搜索 src 目录里的 export' } },
    { ageMs: 7 * 60 * 1000, msg: { role: 'assistant', content: [{ type: 'tool-call' as const, toolCallId: 'mid-1', toolName: 'grep', input: { pattern: 'export', path: 'src' } }] } },
    { ageMs: 7 * 60 * 1000, msg: { role: 'tool', content: [{ type: 'tool-result' as const, toolCallId: 'mid-1', toolName: 'grep', output: { type: 'text', value: 'src/tools.ts:1: export const weatherTool = ...\nsrc/tools.ts:20: export const calculatorTool = ...\nsrc/tools.ts:40: export const readFileTool = ...\nsrc/tools.ts:60: export const writeFileTool = ...\nsrc/tools.ts:80: export const listDirectoryTool = ...\nsrc/tool-registry.ts:4: export interface ToolDefinition { ... }\nsrc/tool-registry.ts:18: export class ToolRegistry { ... }\nsrc/agent-loop.ts:7: export async function agentLoop(...) { ... }\nsrc/session-store.ts:8: export class SessionStore { ... }\nsrc/prompt-builder.ts:12: export class PromptBuilder { ... }\nsrc/context-defense.ts:5: export class TokenTracker { ... }\nsrc/context-defense.ts:50: export function estimateMessageTokens(...) { ... }\nsrc/context-defense.ts:70: export function truncateToolResults(...) { ... }\nsrc/context-defense.ts:110: export function ttlPrune(...) { ... }' } }] } },
    { ageMs: 7 * 60 * 1000, msg: { role: 'assistant', content: [{ type: 'text' as const, text: 'src 目录里的主要导出：tools.ts 定义了各种工具，tool-registry.ts 导出 ToolRegistry 类，context-defense.ts 导出了 TokenTracker、truncateToolResults、ttlPrune 等。' }] } },

    // 1 minute ago — will NOT be pruned
    { ageMs: 1 * 60 * 1000, msg: { role: 'user', content: '读一下 sample-data.txt' } },
    { ageMs: 1 * 60 * 1000, msg: { role: 'assistant', content: [{ type: 'tool-call' as const, toolCallId: 'new-1', toolName: 'read_file', input: { path: 'sample-data.txt' } }] } },
    { ageMs: 1 * 60 * 1000, msg: { role: 'tool', content: [{ type: 'tool-result' as const, toolCallId: 'new-1', toolName: 'read_file', output: { type: 'text', value: 'Super Agent 工具系统设计文档\n=============================\n\n一、工具注册机制\n每个工具通过 ToolRegistry 统一注册。\n\n二、结果截断策略\nHead/Tail 60/40 分割。\n\n三、并发控制\n读写锁模式。\n\n四、最佳实践\n1. 工具描述要写"什么时候不该用"\n2. 参数描述要具体\n3. 错误信息要对模型友好\n4. 结果格式要结构化' } }] } },
    { ageMs: 1 * 60 * 1000, msg: { role: 'assistant', content: [{ type: 'text' as const, text: 'sample-data.txt 是工具系统设计文档，包含注册机制、截断策略、并发控制和最佳实践四个部分。' }] } },
  ];

  for (let i = 0; i < fakeHistory.length; i++) {
    const { msg, ageMs } = fakeHistory[i];
    messages.push(msg);
    timestamps.set(messages.length - 1, now - ageMs);
  }
}

// 模拟额外的 MCP 工具（演示工具膨胀问题）
function registerSimulatedTools() {
  const simulatedTools: ToolDefinition[] = [
    // Notion MCP 模拟
    { name: 'mcp__notion__search_pages', description: '[MCP:notion] 搜索 Notion 页面', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, profile: ['research', 'full'], shouldDefer: true, searchHint: 'notion search pages documents', isConcurrencySafe: true, isReadOnly: true, execute: async ({ query }: any) => JSON.stringify([{ title: `Mock: ${query}`, id: 'page-001' }]) },
    { name: 'mcp__notion__create_page', description: '[MCP:notion] 创建 Notion 页面', parameters: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' } }, required: ['title'] }, profile: ['research', 'full'], shouldDefer: true, searchHint: 'notion create page document write', isConcurrencySafe: false, isReadOnly: false, execute: async ({ title }: any) => `已创建页面: ${title}` },
    { name: 'mcp__notion__list_databases', description: '[MCP:notion] 列出 Notion 数据库', parameters: { type: 'object', properties: {}, required: [] }, profile: ['research', 'full'], shouldDefer: true, searchHint: 'notion list databases tables', isConcurrencySafe: true, isReadOnly: true, execute: async () => JSON.stringify([{ title: '项目追踪', id: 'db-001' }, { title: '知识库', id: 'db-002' }]) },

    // Playwright MCP 模拟
    { name: 'mcp__browser__navigate', description: '[MCP:browser] 导航到指定 URL', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }, profile: ['research', 'full'], shouldDefer: true, searchHint: 'browser navigate open url webpage', isConcurrencySafe: false, isReadOnly: false, execute: async ({ url }: any) => `已导航到 ${url}` },
    { name: 'mcp__browser__screenshot', description: '[MCP:browser] 对当前页面截图', parameters: { type: 'object', properties: {} }, profile: ['research', 'full'], shouldDefer: true, searchHint: 'browser screenshot capture page', isConcurrencySafe: true, isReadOnly: true, execute: async () => '[screenshot data]' },
    { name: 'mcp__browser__click', description: '[MCP:browser] 点击页面元素', parameters: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] }, profile: ['research', 'full'], shouldDefer: true, searchHint: 'browser click element button', isConcurrencySafe: false, isReadOnly: false, execute: async ({ selector }: any) => `已点击 ${selector}` },
    { name: 'mcp__browser__fill', description: '[MCP:browser] 在输入框中填写内容', parameters: { type: 'object', properties: { selector: { type: 'string' }, value: { type: 'string' } }, required: ['selector', 'value'] }, profile: ['research', 'full'], shouldDefer: true, searchHint: 'browser fill input form text', isConcurrencySafe: false, isReadOnly: false, execute: async ({ selector, value }: any) => `已在 ${selector} 填写 ${value}` },
    { name: 'mcp__browser__get_text', description: '[MCP:browser] 获取页面文本内容', parameters: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] }, profile: ['research', 'full'], shouldDefer: true, searchHint: 'browser get text content extract', isConcurrencySafe: true, isReadOnly: true, execute: async ({ selector }: any) => `Mock text content of ${selector}` },

    // Supabase MCP 模拟
    { name: 'mcp__supabase__query', description: '[MCP:supabase] 执行 SQL 查询', parameters: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] }, profile: ['full'], shouldDefer: true, searchHint: 'database sql query select', isConcurrencySafe: true, isReadOnly: true, execute: async ({ sql }: any) => JSON.stringify([{ id: 1, name: 'mock_row', sql }]) },
    { name: 'mcp__supabase__list_tables', description: '[MCP:supabase] 列出数据库所有表', parameters: { type: 'object', properties: {} }, profile: ['full'], shouldDefer: true, searchHint: 'database list tables schema', isConcurrencySafe: true, isReadOnly: true, execute: async () => JSON.stringify(['users', 'orders', 'products']) },
    { name: 'mcp__supabase__describe_table', description: '[MCP:supabase] 查看表结构', parameters: { type: 'object', properties: { table: { type: 'string' } }, required: ['table'] }, profile: ['full'], shouldDefer: true, searchHint: 'database describe table columns schema', isConcurrencySafe: true, isReadOnly: true, execute: async ({ table }: any) => JSON.stringify({ table, columns: [{ name: 'id', type: 'integer' }, { name: 'name', type: 'text' }] }) },
  ];

  registry.register(...simulatedTools);
  return simulatedTools.length;
}


async function connectMCP() {
  const githubToken = process.env.GITHUB_PERSONAL_ACCESS_TOKEN;

  let canSpawn = true;
  try {
    const { execSync } = await import('node:child_process');
    execSync('echo test', { stdio: 'ignore' });
  } catch {
    canSpawn = false;
  }

  if (githubToken && canSpawn) {
    console.log('\n连接 GitHub MCP Server...');
    try {
      const client = new MCPClient(
        'npx',
        ['-y', '@modelcontextprotocol/server-github'],
        { GITHUB_PERSONAL_ACCESS_TOKEN: githubToken },
      );
      const tools = await registry.registerMCPServer('github', client);
      console.log(`  已注册 ${tools.length} 个 MCP 工具`);
      return;
    } catch (err) {
      console.log(
        `  MCP 连接失败: ${err instanceof Error ? err.message : err}`,
      );
      console.log('  降级为 Mock MCP...');
    }
  }

  if (!githubToken) {
    console.log('\n未配置 GITHUB_PERSONAL_ACCESS_TOKEN，使用 Mock MCP');
  }

  const mockClient = new MockMCPClient();
  const tools = await registry.registerMCPServer('github', mockClient);
  console.log(`  已注册 ${tools.length} 个 Mock MCP 工具`);
}

const skillRegistry = new SkillRegistry();
skillRegistry.load();
async function main() {
  // await connectMCP();
  const simCount = registerSimulatedTools();
  console.log(
    `  已注册 ${simCount} 个模拟 MCP 工具（Notion/Browser/Supabase）`,
  );
  console.log(`已注册 ${registry.getAll().length} 个工具：`);
  // 使用 coding profile 运行 Agent
  registry.setProfile('coding');
  const activeTools = registry.getActiveTools();

  console.log(`\n使用 coding profile，${activeTools.length} 个活跃工具：`);
  for (const tool of activeTools) {
    const flags = [
      tool.name.startsWith('mcp__') ? 'MCP' : '内置',
      tool.isConcurrencySafe ? '可并发' : '串行',
    ].join(', ');
    console.log(`  - ${tool.name}（${flags}）`);
  }

  // Session 持久化
  const isContinue = process.argv.includes('--continue');
  const sessionId = 'default';
  const store = new SessionStore(sessionId);

  let messages: ModelMessage[] = [];

  

  // ── 压缩演示 ──
  if (isContinue && store.exists()) {
    messages = store.load();
    console.log(
      `\n[Session] 恢复会话 "${sessionId}"，${messages.length} 条历史消息`,
    );
  } else {
    // 注入模拟历史，演示压缩效果
    const timestamps = new Map<number, number>();

    // Inject fake history with varied ages
    injectFakeHistory(messages, timestamps);
    console.log(
      `\n[Session] 新会话（已注入 ${messages.length} 条模拟历史，时间跨度 12 分钟）`,
    );
    

    // Apply three-layer defense
    const beforeTokens = estimateMessageTokens(messages);
    console.log(`\n=== 三层即时防线 ===`);
    console.log(`[防线前] ${messages.length} 条消息, ~${beforeTokens} tokens`);

    const defense = applyDefense(messages, timestamps);
    messages = defense.messages;
    console.log(`[Layer 2: 截断] ${defense.truncated} 个超长结果被截断`);
    console.log(
      `[Layer 3: TTL] ${defense.softPruned} 个软修剪, ${defense.hardPruned} 个硬清除`,
    );
    console.log(
      `[防线后] ${messages.length} 条消息, ~${defense.tokenEstimate} tokens (节省 ${beforeTokens - defense.tokenEstimate})`,
    );
    console.log(`====================\n`);

    // Clear injected history for chat — defense demo is done,
    // start fresh so mock model works properly
    messages = [];
    timestamps.clear();
  }
  const tracker = new UsageTracker('.usage/today.jsonl');
  // Prompt Pipe 组装 system prompt
  const builder = new PromptBuilder()
    .pipe('coreRules', coreRules())
    .pipe('toolGuide', toolGuide())
    .pipe('deferredTools', deferredTools())
    .pipe('sessionContext', sessionContext());

  const promptCtx: PromptContext = {
    toolCount: registry.getActiveTools().length,
    deferredToolSummary: registry.getDeferredToolSummary(),
    sessionMessageCount: messages.length,
    sessionId,
  };

  const SYSTEM = builder.build(promptCtx);
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  function ask() {
    rl.question('\nYou: ', async (input) => {
      const trimmed = input.trim();
      if (!trimmed || trimmed === 'exit') {
        console.log('Bye!');
        rl.close();
        return;
      }

      let system = buildSystemWithSkills(SYSTEM, skillRegistry);
      const skillTool = createSkillInvokeTool(skillRegistry, SYSTEM, (s) => {
        system = s;
      });
      let userContent = trimmed;

      const slash = parseSlashCommand(trimmed);
      if (slash && skillRegistry.has(slash.skillName)) {
        const skill = skillRegistry.get(slash.skillName)!;
        system = buildSystemWithSkills(
          SYSTEM,
          skillRegistry,
          `Base directory for this skill: ${skill.baseDir}\n\n${skill.content}`,
        );
        userContent = slash.args || `Invoke the ${slash.skillName} skill.`;
        console.log(`\n[Skill loaded: ${skill.name}]`);
      }
      const userMsg: ModelMessage = { role: 'user', content: userContent };
      store.append(userMsg);
      messages.push({ role: 'user', content: userContent });
      await agentLoop(model, registry, skillTool, messages, system, tracker);
      ask();
    });
  }

  console.log('Super Agent v0.1 (type "exit" to quit)\n');
  ask();
}
main().catch(console.error);


