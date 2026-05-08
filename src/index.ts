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

const qwen = createOpenAI({
  baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  apiKey: process.env.DASHSCOPE_API_KEY,
});

const model: any = process.env.DASHSCOPE_API_KEY
  ? qwen.chat('qwen-plus-latest')
  : createMockModel();

const registry = new ToolRegistry();
registry.register(...allTools);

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
  console.log(`已注册 ${registry.getAll().length} 个工具：`);
  for (const tool of registry.getAll()) {
    const flags = [
      tool.isConcurrencySafe ? '可并发' : '串行',
      tool.isReadOnly ? '只读' : '读写',
    ].join(', ');
    console.log(`  - ${tool.name}（${flags}）`);
  }
  const messages: ModelMessage[] = [];
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const BASE_SYSTEM = `你是 Super Agent，一个能读代码、抓网页、生成项目的 AI 助手。
你有这些工具可用：read_file, write_file, list_directory, edit_file, glob, grep, bash, fetch_url, start_preview, get_weather, calculator。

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


