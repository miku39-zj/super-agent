# Super Agent

基于 [Vercel AI SDK](https://ai-sdk.dev/) 的 TypeScript Agent 运行时，演示工具调用、Skills、MCP 集成、会话持久化与上下文压缩等能力。

## 功能概览

- **Agent 循环**：多步 `streamText` + 工具调用，含重试、循环检测与 Token 预算
- **工具系统**：统一 `ToolRegistry`，支持 Profile 过滤、延迟加载（`tool_search`）、并发/读写锁
- **Skills**：从 `skills/` 加载 `SKILL.md`，支持 `/skill-name` 斜杠命令注入系统提示
- **MCP**：可连接 GitHub 等 MCP Server（未配置 Token 时使用 Mock）
- **上下文压缩**：Microcompact（清理旧工具结果）+ LLM 摘要（`summarize`）
- **会话持久化**：`.sessions/` 下 JSONL 存储，支持 `--continue` 恢复

仓库内还包含 **RAG 演示**、**LangGraph 版 Agent** 与 **Python mini_manus** 等实验性子项目。

## 快速开始

### 环境要求

- Node.js ≥ 18
- [pnpm](https://pnpm.io/)（推荐，见 `packageManager` 字段）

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
# 交互式 CLI（默认新会话，启动时会演示上下文压缩）
pnpm start

# 开发模式（文件变更自动重启）
pnpm dev

# 恢复上次会话
pnpm continue
```

启动后输入问题即可对话，输入 `exit` 退出。

## 项目结构

```
super-agent/
├── src/
│   ├── index.ts              # CLI 入口
│   ├── agent-loop.ts         # Agent 主循环
│   ├── context/
│   │   ├── compressor.ts     # Microcompact + 摘要压缩
│   │   └── prompt-builder.ts # 系统提示管道
│   ├── tools/                # 内置工具与 MCP 客户端
│   ├── skills/               # Skill 注册与斜杠命令
│   ├── session/              # 会话 JSONL 存储
│   └── rag/                  # RAG 管道演示
├── skills/                   # Skill 定义（SKILL.md）
├── langGraph/                # LangGraph + 通义千问 Agent
├── mini_manus/               # Python 版 Manus 风格 Agent
├── pysrc/                    # Python 工具与 Mock 模型
├── app/                      # 简单 React 预览页
└── doc/                      # 设计笔记
```

## 使用说明

### Skills

Skill 放在 `skills/<name>/SKILL.md`，带 YAML frontmatter（`name`、`description`）。在对话中可使用：

```
/sigma
/spec-driven-dev
```

会加载对应 Skill 内容并扩展系统提示。

### 工具 Profile

默认使用 `coding` profile，只暴露与该场景匹配的工具。可在 `src/index.ts` 中修改：

```ts
registry.setProfile('coding'); // 可选: research | full
```

延迟注册的工具（如模拟 MCP）需通过 `tool_search` 查询完整 Schema 后再调用。

### 上下文压缩

启动时会注入模拟历史并执行两层压缩，便于观察效果：

1. **Microcompact**：将较早的可清理工具结果替换为占位符
2. **Summarize**：对超出阈值的历史消息调用 LLM 生成摘要

正式对话前会清空演示历史，不影响后续交互。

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
| `get_weather` / `calculator` | 演示用工具 |
| `tool_search` | 查询延迟工具的完整定义 |

配置了 `TAVILY_API_KEY` 或 `SERPER_API_KEY` 后，会自动注册对应的联网搜索工具。

## 技术栈

- **运行时**：TypeScript + `tsx`
- **LLM**：AI SDK 6.x，`@ai-sdk/openai`（通义兼容模式）
- **可选**：LangChain / LangGraph、Orama / Vectra / ChromaDB（RAG）

## 相关文档

- `harness-design.md` / `harness-spec.md` — Harness 架构设计
- `doc/skills-design.md` — Skills 设计说明
- `doc/rag-notes.md` — RAG 实现笔记

## License

ISC
