import 'dotenv/config';
import { streamText, stepCountIs, type ModelMessage, jsonSchema } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createMockModel } from './mock-model';
import { createInterface } from 'node:readline';
import { agentLoop } from './agent-loop.js';
import { SkillRegistry } from './skills/skill-registry.js';
import { allTools } from './tools/tools.js';
import { ToolRegistry } from './tools/tool-registry.js';
import { MCPClient, MockMCPClient } from './tools/mcp-client.js';
import { ToolDefinition } from './tools/tool-registry.js';
const qwen = createOpenAI({
  baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  apiKey: process.env.DASHSCOPE_API_KEY,
});

const model: any = process.env.DASHSCOPE_API_KEY
  ? qwen.chat('qwen-plus-latest')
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

function parseSlashCommand(
  input: string,
): { skillName: string; args: string } | null {
  const match = input.match(/^\/(\S+)(?:\s+(.*))?$/);
  if (!match) return null;
  return { skillName: match[1], args: match[2]?.trim() ?? '' };
}

const skillRegistry = new SkillRegistry();
skillRegistry.load();
async function main() {
  await connectMCP();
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

  const deferredSummary = registry.getDeferredToolSummary();

  const messages: ModelMessage[] = [];
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const BASE_SYSTEM = `你是 Super Agent，一个能读代码、抓网页、生成项目的 AI 助手。
你有这些工具可用：read_file, write_file, list_directory, edit_file, glob, grep, bash, fetch_url, start_preview, get_weather, calculator。
你有内置工具和 MCP 工具可用。
如果你需要的工具不在当前列表中，使用 tool_search 工具搜索可用工具。
回答要简洁直接。${deferredSummary}
针对常见任务的执行策略：

1. 用户让你"分析项目"或"找代码"时：
   先 list_directory 看结构 → grep 定位关键内容 → 必要时 read_file 看细节 → 最后给出归纳总结。

2. 用户给你 URL 时：
   用 fetch_url 抓取（多 URL 可以并行），再综合总结。

3. 用户让你"做一个网页应用 / 待办应用 / 任意 web demo"时（必须实际调用工具，不要只描述）：

   **重要的项目约定（不要自己重写 bootstrap）**：
   - app/index.html 已经预置在模板里，固定用 import maps 引 React + Babel Standalone 实时编译 TSX
   - app/index.html 固定加载 ./App.tsx 作为入口、固定引用 ./styles.css 作为样式
   - 你**禁止**写入或修改 app/index.html（它已经能正确工作）

   **你需要做的事**：
   - 用 write_file 至少生成这三个文件：
     1. app/styles.css — 应用样式
     2. app/App.tsx — **必须**用 \`import { createRoot } from 'react-dom/client'\` 把组件渲染到 \`document.getElementById('root')\`
     3. app/Button.tsx 或其他组件 .tsx — 可被 App.tsx import
   - .tsx 之间用相对路径 import：\`import { Button } from './Button.tsx'\`（必须带 .tsx 后缀）
   - React 用 \`import React, { useState } from 'react'\`，不要从其他源导入
   - 文件全部写完后**立即**调用 start_preview 启动预览服务器（这一步绝对不能省）
   - 最后用一段简短文本告诉用户：生成了哪些文件 + 预览地址

回答简洁直接，独立的工具调用尽量并行执行。`;
  function buildSystem(extraSkillContent?: string): string {
    const reminder = skillRegistry.getDescriptions();
    const base = BASE_SYSTEM + reminder;
    return extraSkillContent
      ? `${base}\n\n# Active Skill\n${extraSkillContent}`
      : base;
  }
  function buildSkillTool(
    registry: SkillRegistry,
    getSystem: () => string,
    setSystem: (s: string) => void,
  ) {
    return {
      description: `Invoke a skill by name. Available skills:\n${registry.getDescriptions()}`,
      inputSchema: jsonSchema<{ skill: string }>({
        type: 'object',
        properties: {
          skill: { type: 'string', description: 'Skill name to invoke' },
        },
        required: ['skill'],
        additionalProperties: false,
      }),
      execute: async ({ skill }: { skill: string }) => {
        const s = registry.get(skill);
        if (!s) return `Unknown skill: ${skill}`;
        setSystem(
          buildSystem(
            `Base directory for this skill: ${s.baseDir}\n\n${s.content}`,
          ),
        );
        return `Skill "${skill}" loaded.`;
      },
    };
  }
  function ask() {
    rl.question('\nYou: ', async (input) => {
      const trimmed = input.trim();
      if (!trimmed || trimmed === 'exit') {
        console.log('Bye!');
        rl.close();
        return;
      }

      let system = buildSystem();
      const skillTool = buildSkillTool(
        skillRegistry,
        () => system,
        (s) => {
          system = s;
        },
      );
      let userContent = trimmed;

      const slash = parseSlashCommand(trimmed);
      if (slash && skillRegistry.has(slash.skillName)) {
        const skill = skillRegistry.get(slash.skillName)!;
        system = buildSystem(
          `Base directory for this skill: ${skill.baseDir}\n\n${skill.content}`,
        );
        userContent = slash.args || `Invoke the ${slash.skillName} skill.`;
        console.log(`\n[Skill loaded: ${skill.name}]`);
      }

      messages.push({ role: 'user', content: userContent });
      await agentLoop(model, registry, skillTool, messages, () => system);
      ask();
    });
  }

  console.log('Super Agent v0.1 (type "exit" to quit)\n');
  ask();
}
main().catch(console.error);


