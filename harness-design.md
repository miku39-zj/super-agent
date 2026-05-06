# claw-code Harness 设计分析

> 项目路径：`/Users/lizejun/claw-code`
> 分析日期：2026-04-20

---

## 一、项目概述

`claw-code` 是一个将 Claude Code CLI（原 TypeScript 实现）移植为 Python 的工作空间。它并非生产级 CLI 本身，而是一个**镜像架构的移植脚手架**，完整复刻了原始 TypeScript 运行时的结构与设计意图。

**Harness** 在本项目中指的是**运行时编排层**（Runtime Orchestration Layer）——负责引导会话、路由提示词、执行工具/命令、管理 REPL 循环的核心系统。

---

## 二、目录结构

```
/Users/lizejun/claw-code/
├── src/                    # Python 移植源码（主工作区）
│   ├── main.py             # CLI 入口
│   ├── runtime.py          # 核心 Harness 对象 PortRuntime
│   ├── query_engine.py     # 轮次循环引擎 QueryEnginePort
│   ├── bootstrap_graph.py  # 7 阶段引导序列定义
│   ├── setup.py            # 启动预取 + 延迟初始化
│   ├── system_init.py      # 系统初始化消息构建
│   ├── tools.py            # 工具元数据加载与执行 shim
│   ├── permissions.py      # 工具权限过滤
│   ├── execution_registry.py # 命令/工具注册与分发
│   ├── transcript.py       # 会话消息日志（含压缩）
│   ├── session_store.py    # 会话持久化（JSON）
│   ├── context.py          # 工作区上下文 PortContext
│   ├── models.py           # 核心数据结构定义
│   ├── port_manifest.py    # 工作区模块清单
│   ├── parity_audit.py     # Python vs TypeScript 移植进度对比
│   ├── hooks/              # 占位包（Hook 执行逻辑待实现）
│   ├── reference_data/     # TypeScript 快照 JSON（工具、命令元数据）
│   └── ...（其他占位子系统）
├── rust/                   # Rust crate 工作区（独立）
├── tests/                  # 测试文件
└── assets/                 # 静态资源
```

---

## 三、Harness 核心组件

### 3.1 PortRuntime（`src/runtime.py`）

顶层 Harness 对象，职责：

- `bootstrap_session(prompt)` — 完整会话引导
- `run_turn_loop(prompt)` — 有状态多轮 REPL
- `route_prompt(prompt)` — 提示词路由到命令/工具
- 各种模式入口：`remote_mode`, `ssh_mode`, `teleport_mode`, `direct_connect_mode`, `deep_link_mode`

### 3.2 QueryEnginePort（`src/query_engine.py`）

轮次循环引擎，核心数据流：

```
submit_message(prompt)
  → 检查 max_turns / max_budget
  → 匹配命令 & 工具
  → 检查权限（ToolPermissionContext）
  → 构建 TurnResult
  → 追加到 TranscriptStore
  → compact_messages_if_needed()（每 12 轮触发）
  → 返回 TurnResult
```

`stream_submit_message()` 以 SSE 风格 yield 事件序列：
`message_start` → `command_match` → `tool_match` → `permission_denial` → `message_delta` → `message_stop`

配置项（`QueryEngineConfig`）：

| 字段 | 默认值 | 说明 |
|------|--------|------|
| `max_turns` | — | 最大轮次限制 |
| `compact_after_turns` | 12 | 触发消息压缩的轮次数 |
| `max_budget` | — | Token 预算上限 |

---

## 四、引导序列（Bootstrap Graph）

`src/bootstrap_graph.py` 定义了 7 阶段引导流程：

| 阶段 | 名称 | 说明 |
|------|------|------|
| 1 | 顶层预取副作用 | 并行触发 `mdm_raw_read`、`keychain_prefetch`、`project_scan` |
| 2 | 警告处理 & 环境守卫 | 检查运行环境合法性 |
| 3 | CLI 解析 & 信任门控 | 解析参数，执行 pre-action trust gate |
| 4 | setup() + 命令/Agent 并行加载 | 初始化工作区，加载命令与 Agent 元数据 |
| 5 | 信任后延迟初始化 | `run_deferred_init(trusted=...)` |
| 6 | 模式路由 | 分支到 local / remote / ssh / teleport / direct-connect / deep-link |
| 7 | QueryEngine 提交循环 | 进入 REPL 主循环 |

`trusted: bool` 标志贯穿整个引导链：`setup → deferred_init → system_init_message`，镜像真实 CLI 的信任模型。

---

## 五、CLI 入口（`src/main.py`）

使用 `argparse` 实现，主要子命令：

| 子命令 | 说明 |
|--------|------|
| `bootstrap <prompt>` | 完整会话引导 |
| `turn-loop <prompt>` | 有状态多轮 REPL |
| `route <prompt>` | 提示词路由 |
| `remote-mode / ssh-mode / teleport-mode` | 运行时模式分支 |
| `direct-connect-mode / deep-link-mode` | 连接模式分支 |
| `exec-command / exec-tool` | 直接执行命令/工具 shim |
| `flush-transcript / load-session` | 会话持久化操作 |

---

## 六、工具与权限系统

### 6.1 工具加载（`src/tools.py`）

- 从 `src/reference_data/tools_snapshot.json` 加载工具元数据，缓存为 `PORTED_TOOLS`
- `get_tools(simple_mode, include_mcp, permission_context)` — 按条件过滤工具列表
- `execute_tool(name, payload)` — 返回 `ToolExecution` shim（当前为占位实现）

### 6.2 权限过滤（`src/permissions.py`）

```python
@dataclass(frozen=True)
class ToolPermissionContext:
    deny_names: frozenset[str]      # 精确名称黑名单
    deny_prefixes: tuple[str, ...]  # 前缀黑名单

    def blocks(self, tool_name: str) -> bool: ...
```

### 6.3 执行注册表（`src/execution_registry.py`）

- `ExecutionRegistry` 持有 `MirroredCommand` 和 `MirroredTool` 包装器
- 两者均委托给 `execute_command()` / `execute_tool()` shim

---

## 七、会话与消息管理

### 7.1 TranscriptStore（`src/transcript.py`）

内存消息日志，支持：
- `append(message)` — 追加消息
- `compact()` — 压缩旧消息（每 12 轮触发）
- `replay()` — 重放消息历史
- `flush()` — 清空日志

### 7.2 会话持久化（`src/session_store.py`）

```python
@dataclass(frozen=True)
class StoredSession:
    session_id: str
    messages: list
    input_tokens: int
    output_tokens: int
```

- `save_session()` — 写入 `.port_sessions/<session_id>.json`
- `load_session()` — 从磁盘读取恢复

---

## 八、核心数据结构汇总

| 类型 | 文件 | 用途 |
|------|------|------|
| `PortRuntime` | `runtime.py` | 顶层 Harness，路由/引导/循环 |
| `QueryEnginePort` | `query_engine.py` | 轮次循环引擎，会话状态 |
| `QueryEngineConfig` | `query_engine.py` | 轮次/预算/压缩配置 |
| `TurnResult` | `query_engine.py` | 单轮输出结果 |
| `RuntimeSession` | `runtime.py` | 完整引导会话快照 |
| `PortingModule` | `models.py` | 命令或工具的元数据 |
| `PermissionDenial` | `models.py` | 被拦截的工具 + 原因 |
| `UsageSummary` | `models.py` | Token 用量累计 |
| `ToolPermissionContext` | `permissions.py` | 工具黑名单过滤器 |
| `ExecutionRegistry` | `execution_registry.py` | 命令/工具查找与执行 |
| `TranscriptStore` | `transcript.py` | 内存消息日志（含压缩） |
| `StoredSession` | `session_store.py` | 磁盘持久化会话 |
| `WorkspaceSetup` | `setup.py` | Python/平台信息 + 启动步骤 |
| `PortContext` | `context.py` | 文件计数、归档可用性 |
| `BootstrapGraph` | `bootstrap_graph.py` | 7 阶段引导序列 |

---

## 九、架构模式总结

### 9.1 镜像/脚手架模式

大多数子系统是**占位包**，仅从 `src/reference_data/subsystems/*.json` 暴露元数据。真实逻辑存于归档的 TypeScript 源码中，Python 移植逐步填充。

### 9.2 不可变数据结构

几乎所有结构体使用 `@dataclass(frozen=True)`，保证不可变性，避免状态污染。

### 9.3 快照缓存

工具和命令快照通过 `lru_cache` 一次性加载并缓存，避免重复 I/O。

### 9.4 模拟流式输出

`stream_submit_message()` yield SSE 风格事件，模拟真实网络流，无需实际 I/O。

### 9.5 信任门控

`trusted: bool` 作为一等公民贯穿引导链，决定系统初始化消息内容与权限范围。

### 9.6 移植进度审计

`parity_audit.py` 对比 Python 工作区与 TypeScript 归档，追踪移植完成度。

---

## 十、待实现模块

| 模块 | 状态 | 说明 |
|------|------|------|
| `hooks/` | 占位 | Hook 执行逻辑未实现 |
| `state/` | 占位 | 状态管理未实现 |
| `entrypoints/` | 占位 | 入口点逻辑未实现 |
| `coordinator/` | 占位 | 子 Agent 协调未实现 |
| `buddy/` | 占位 | Buddy Agent 未实现 |
| `remote/` | 占位 | 远程运行时未实现 |
| settings 加载 | 未实现 | `settings.json` / `CLAUDE.md` 加载逻辑缺失 |
| 真实工具执行 | 未实现 | 当前均为 shim，不执行实际操作 |

---

*文档由 Kiro 自动分析生成，基于 `/Users/lizejun/claw-code` 源码快照（2026-04-20）。*
