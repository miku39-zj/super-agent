# Super Agent

基于 [Vercel AI SDK](https://ai-sdk.dev/) 6.x 的 TypeScript Agent 运行时，演示工具调用、Skills、MCP 集成、会话持久化与上下文防线等能力。

## 功能概览

| 模块 | 说明 |
|------|------|
| **Agent 循环** | 多步 `streamText` + 工具调用，含重试、循环检测与 Token 预算 |
| **工具系统** | `ToolRegistry`：Profile 过滤、延迟加载（`tool_search`）、读写锁与并发控制 |
| **Skills** | 从 `skills/` 加载 `SKILL.md`，支持 `/skill-name` 斜杠命令 |
| **MCP** | 可连接 GitHub MCP（未配置 Token 时使用 Mock + 模拟 Notion/Browser/Supabase） |
| **上下文防线** | 截断超长工具结果 + 基于时间戳的 TTL 软/硬修剪（`applyDefense`） |
| **上下文压缩** | Microcompact + LLM 摘要（`compressor.ts`，可独立接入） |
| **会话持久化** | `.sessions/` JSONL 存储，`--continue` 恢复 |

仓库内还包含 **RAG 演示**、**LangGraph Agent** 与 **Python mini_manus** 等实验性子项目。

## 快速开始

### 环境要求

- Node.js ≥ 18
- [pnpm](https://pnpm.io/)（推荐）

### 安装

```bash
pnpm install
```

### 配置

在项目根目录创建 `.env`：

```env
# 主 Agent（通义千问兼容模式）；未配置时使用 Mock 模型
DASHSCOPE_API_KEY=your_dashscope_key

# 可选：GitHub MCP（未配置则使用 Mock MCP 工具）
GITHUB_PERSONAL_ACCESS_TOKEN=

# 可选：联网搜索（二选一，优先 Tavily）
TAVILY_API_KEY=
SERPER_API_KEY=

# RAG / LangGraph 等子模块可能用到
OPENAI_API_KEY=
QWEN_MODEL=qwen-plus-latest
RAG_EMBED_BATCH_SIZE=8
RAG_EMBED_BATCH_DELAY_MS=800
```

### 运行

```bash
# 交互式 CLI（新会话启动时会演示三层上下文防线）
pnpm start

# 开发模式（文件变更自动重启）
pnpm dev

# 恢复上次会话（跳过防线演示，直接加载历史）
pnpm continue
```

启动后输入问题即可对话，输入 `exit` 退出。

## 项目结构

```
super-agent/
├── src/
│   ├── index.ts              # CLI 入口
│   ├── agent-loop.ts         # Agent 主循环（重试、循环检测）
│   ├── loop-detection.ts     # 重复工具调用检测
│   ├── retry.ts              # 可重试错误与退避
│   ├── context/
│   │   ├── defense.ts        # 三层即时防线（截断 + TTL）
│   │   ├── compressor.ts     # Microcompact + LLM 摘要
│   │   └── prompt-builder.ts # 系统提示管道
│   ├── tools/                # 内置工具、MCP 客户端、tool_search
│   ├── skills/               # Skill 注册与斜杠命令
│   ├── session/              # 会话 JSONL 存储
│   └── rag/                  # RAG 管道演示
├── skills/                   # Skill 定义（SKILL.md）
│   ├── sigma/
│   ├── spec-driven-dev/
│   └── wiki-ingest/
├── langGraph/                # LangGraph + 通义千问 Agent
├── mini_manus/               # Python Manus 风格 Agent
├── pysrc/                    # Python 工具与 Mock 模型
├── app/                      # 简单 React 预览页
└── doc/                      # 设计笔记
```

## 上下文管理

### 三层即时防线（启动演示）

新会话启动时，`index.ts` 会注入带时间戳的模拟历史（跨度约 12 分钟），并调用 `applyDefense()`：

```
┌─────────────────────────────────────────────────────────┐
│ Layer 1  Token 估算   estimateMessageTokens()           │
│ Layer 2  结果截断     truncateToolResults()             │
│          · 单条超限 → Head/Tail 60/40                   │
│          · 总预算超限 → 从旧结果开始压缩                 │
│ Layer 3  TTL 修剪     ttlPrune()                        │
│          · ≥5min 软修剪（保留头尾各 1500 字符）          │
│          · ≥10min 硬清除（替换为占位符）                 │
│          · 含 error/失败 的结果不修剪                    │
└─────────────────────────────────────────────────────────┘
```

演示结束后会清空注入历史，正式对话从空上下文开始。使用 `pnpm continue` 恢复会话时不会重复该演示。

默认 TTL 配置见 `src/context/defense.ts` 中的 `DEFAULT_TTL`（软 5 分钟 / 硬 10 分钟）。

### 压缩管线（可选）

`src/context/compressor.ts` 提供另一套策略，可按需接入 Agent 循环：

1. **Microcompact**：将较早的可清理工具结果替换为 `[tool result cleared]`
2. **Summarize**：对超出阈值的历史消息调用 LLM 生成结构化摘要

## 使用说明

### Skills

Skill 放在 `skills/<name>/SKILL.md`，需包含 YAML frontmatter（`name`、`description`）。对话中可使用：

```
/sigma
/spec-driven-dev
/wiki-ingest
```

会加载对应 Skill 内容并扩展系统提示。

### 工具 Profile

默认 `coding` profile，只暴露匹配场景的工具：

```ts
registry.setProfile('coding'); // 可选: research | full
```

延迟注册的工具（模拟 MCP 等）需先通过 `tool_search` 查询完整 Schema 再调用。

### MCP

在 `src/index.ts` 中取消注释 `await connectMCP()` 可尝试连接 GitHub MCP；失败或未配置 Token 时自动降级为 Mock。`registerSimulatedTools()` 会额外注册 Notion / Browser / Supabase 模拟工具，用于演示工具膨胀与延迟加载。

### 工具结果格式（AI SDK 6）

`ModelMessage` 中 `tool-result` 的 `output` 须为 `ToolResultOutput` 对象，不能是裸字符串：

```ts
output: { type: 'text', value: '工具返回的文本内容' }
// 或
output: { type: 'json', value: { ok: true } }
```

### 其他脚本

```bash
# LangGraph Agent（需 DASHSCOPE_API_KEY）
pnpm langgraph:start

# RAG 演示
pnpm rag:demo
```

## 内置工具（节选）

| 工具 | 说明 |
|------|------|
| `read_file` / `write_file` / `edit_file` | 文件读写与编辑 |
| `list_directory` / `glob` / `grep` | 目录与代码搜索 |
| `bash` | 执行 shell 命令 |
| `fetch_url` | 抓取网页内容 |
| `start_preview` | 本地静态预览服务 |
| `get_weather` / `calculator` | 演示用工具 |
| `tool_search` | 查询延迟工具的完整定义 |

配置 `TAVILY_API_KEY` 或 `SERPER_API_KEY` 后，会自动注册对应联网搜索工具。

## 技术栈

- **运行时**：TypeScript 6 + `tsx`
- **LLM**：AI SDK 6.x，`@ai-sdk/openai`（DashScope 通义兼容模式，默认 `qwen-plus-2025-04-28`）
- **可选**：LangChain / LangGraph、Orama / Vectra / ChromaDB（RAG）

## 相关文档

- `harness-design.md` / `harness-spec.md` — Harness 架构设计
- `doc/skills-design.md` — Skills 设计说明
- `doc/rag-notes.md` — RAG 实现笔记
- `doc/manus-design-notes.md` — Manus 风格 Agent 笔记

## License

ISC
