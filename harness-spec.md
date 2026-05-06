# claw-code Harness 技术规格说明（Spec）

> 项目路径：`/Users/lizejun/claw-code`
> 文档日期：2026-04-20
> 状态：基于源码分析，反映当前移植阶段实现

---

## 1. 概述

### 1.1 目标

`claw-code` 是将 Claude Code CLI（原 TypeScript 实现）移植为 Python 的工程工作区。Harness 是其**运行时编排层**，负责：

- 会话引导（Bootstrap）
- 提示词路由（Routing）
- 工具/命令执行（Execution）
- 轮次循环管理（Turn Loop）
- 权限控制（Permission）
- 会话持久化（Session Persistence）

### 1.2 设计约束

- 所有核心数据结构使用 `@dataclass(frozen=True)`，保证不可变性
- 工具/命令元数据从 JSON 快照加载，通过 `lru_cache` 缓存，避免重复 I/O
- 当前实现为**移植脚手架**：工具执行为 shim，不触发真实副作用
- `trusted: bool` 作为一等公民贯穿整个引导链

---

## 2. 模块职责边界

| 模块 | 文件 | 职责 |
|------|------|------|
| `PortRuntime` | `runtime.py` | 顶层编排：路由、引导、循环 |
| `QueryEnginePort` | `query_engine.py` | 轮次循环、状态管理、流式输出 |
| `BootstrapGraph` | `bootstrap_graph.py` | 7 阶段引导序列定义 |
| `WorkspaceSetup` / `SetupReport` | `setup.py` | 启动预取、延迟初始化 |
| `ToolPermissionContext` | `permissions.py` | 工具黑名单过滤 |
| `ExecutionRegistry` | `execution_registry.py` | 命令/工具查找与 shim 执行 |
| `TranscriptStore` | `transcript.py` | 内存消息日志与压缩 |
| `StoredSession` | `session_store.py` | 会话 JSON 持久化 |
| `PortingModule` / `UsageSummary` / `PermissionDenial` | `models.py` | 核心值对象 |

---

## 3. 数据结构规格

### 3.1 PortingModule

```python
@dataclass(frozen=True)
class PortingModule:
    name: str           # 工具/命令名称
    responsibility: str # 职责描述
    source_hint: str    # 原 TypeScript 源文件路径提示
    status: str         # 'planned' | 'mirrored' | 'ported'
```

### 3.2 PermissionDenial

```python
@dataclass(frozen=True)
class PermissionDenial:
    tool_name: str  # 被拦截的工具名
    reason: str     # 拦截原因
```

### 3.3 UsageSummary

```python
@dataclass(frozen=True)
class UsageSummary:
    input_tokens: int = 0
    output_tokens: int = 0

    def add_turn(self, prompt: str, output: str) -> UsageSummary:
        # 以词数估算 token 数（移植阶段近似值）
```

### 3.4 TurnResult

```python
@dataclass(frozen=True)
class TurnResult:
    prompt: str
    output: str
    matched_commands: tuple[str, ...]
    matched_tools: tuple[str, ...]
    permission_denials: tuple[PermissionDenial, ...]
    usage: UsageSummary
    stop_reason: str  # 'completed' | 'max_turns_reached' | 'max_budget_reached'
```

### 3.5 QueryEngineConfig

```python
@dataclass(frozen=True)
class QueryEngineConfig:
    max_turns: int = 8
    max_budget_tokens: int = 2000
    compact_after_turns: int = 12
    structured_output: bool = False
    structured_retry_limit: int = 2
```

### 3.6 StoredSession

```python
@dataclass(frozen=True)
class StoredSession:
    session_id: str
    messages: tuple[str, ...]
    input_tokens: int
    output_tokens: int
```

---

## 4. 接口规格

### 4.1 PortRuntime

```python
class PortRuntime:
    def route_prompt(self, prompt: str, limit: int = 5) -> list[RoutedMatch]
    def bootstrap_session(self, prompt: str, limit: int = 5) -> RuntimeSession
    def run_turn_loop(self, prompt: str, limit: int = 5, max_turns: int = 3,
                      structured_output: bool = False) -> list[TurnResult]
```

**路由算法**（`route_prompt`）：
1. 将 prompt 分词，对 `/` 和 `-` 做分隔处理
2. 对每个 `PortingModule`（命令 + 工具）计算 score：token 命中 `name` / `source_hint` / `responsibility` 任一字段得 1 分
3. 优先各取命令和工具各 1 个，剩余按 score 降序填充至 `limit`
4. `bash` 类工具自动推断为 `PermissionDenial`（destructive shell execution gated）

### 4.2 QueryEnginePort

```python
class QueryEnginePort:
    @classmethod
    def from_workspace(cls) -> QueryEnginePort
    @classmethod
    def from_saved_session(cls, session_id: str) -> QueryEnginePort

    def submit_message(self, prompt, matched_commands, matched_tools,
                       denied_tools) -> TurnResult
    def stream_submit_message(self, prompt, matched_commands, matched_tools,
                              denied_tools) -> Iterator[dict]
    def compact_messages_if_needed(self) -> None
    def persist_session(self) -> str   # 返回持久化路径
    def flush_transcript(self) -> None
    def replay_user_messages(self) -> tuple[str, ...]
```

**submit_message 流程**：
```
1. len(mutable_messages) >= max_turns → stop_reason='max_turns_reached'
2. 构建 summary_lines（prompt / commands / tools / denials）
3. projected_usage = total_usage.add_turn(prompt, output)
4. projected tokens > max_budget_tokens → stop_reason='max_budget_reached'
5. 追加 prompt 到 mutable_messages 和 transcript_store
6. compact_messages_if_needed()（超过 compact_after_turns 时截断）
7. 返回 TurnResult
```

**stream_submit_message 事件序列**：
```
message_start → [command_match] → [tool_match] → [permission_denial]
→ message_delta → message_stop
```

### 4.3 ToolPermissionContext

```python
class ToolPermissionContext:
    @classmethod
    def from_iterables(cls, deny_names, deny_prefixes) -> ToolPermissionContext
    def blocks(self, tool_name: str) -> bool
    # 精确名称匹配（小写）OR 前缀匹配（小写）
```

### 4.4 ExecutionRegistry

```python
class ExecutionRegistry:
    def command(self, name: str) -> MirroredCommand | None
    def tool(self, name: str) -> MirroredTool | None

# MirroredCommand / MirroredTool 均暴露：
    def execute(self, prompt_or_payload: str) -> str
```

---

## 5. 引导序列规格

### 5.1 7 阶段 Bootstrap（`bootstrap_graph.py`）

```
Stage 1: top-level prefetch side effects
         └─ 并行: mdm_raw_read, keychain_prefetch, project_scan(cwd)

Stage 2: warning handler and environment guards

Stage 3: CLI parser and pre-action trust gate
         └─ 解析 argparse 子命令，设置 trusted: bool

Stage 4: setup() + commands/agents parallel load
         └─ build_workspace_setup()
         └─ load PORTED_COMMANDS (lru_cache)
         └─ load PORTED_TOOLS (lru_cache)

Stage 5: deferred init after trust
         └─ run_deferred_init(trusted=trusted)

Stage 6: mode routing
         └─ local | remote | ssh | teleport | direct-connect | deep-link

Stage 7: query engine submit loop
         └─ QueryEnginePort.from_workspace()
         └─ submit_message() / stream_submit_message()
```

### 5.2 run_setup 规格（`setup.py`）

```python
def run_setup(cwd: Path | None = None, trusted: bool = True) -> SetupReport:
    # 1. 并行触发三个预取
    # 2. build_workspace_setup()（Python 版本、平台信息）
    # 3. run_deferred_init(trusted=trusted)
    # 4. 返回 SetupReport（frozen）
```

`WorkspaceSetup.startup_steps()` 固定返回 6 个步骤名称，用于日志/审计。

---

## 6. 工具系统规格

### 6.1 工具加载

- 数据源：`src/reference_data/tools_snapshot.json`
- 加载函数：`load_tool_snapshot()` — `@lru_cache(maxsize=1)`，进程内单例
- 全局常量：`PORTED_TOOLS: tuple[PortingModule, ...]`

### 6.2 get_tools 过滤逻辑

```
get_tools(simple_mode, include_mcp, permission_context)
  if simple_mode: 仅保留 BashTool, FileReadTool, FileEditTool
  if not include_mcp: 过滤 name/source_hint 含 'mcp' 的工具
  if permission_context: 调用 ToolPermissionContext.blocks() 过滤
```

### 6.3 execute_tool shim

```python
def execute_tool(name: str, payload: str = '') -> ToolExecution:
    # 查找 PortingModule，未找到返回 handled=False
    # 找到则返回描述性消息，handled=True，不执行真实操作
```

---

## 7. 会话持久化规格

### 7.1 存储路径

```
.port_sessions/<session_id>.json
```

默认相对于进程 CWD，可通过 `directory` 参数覆盖。

### 7.2 持久化流程

```
persist_session()
  → flush_transcript()        # 标记 flushed=True
  → save_session(StoredSession(...))
  → 返回文件路径字符串
```

### 7.3 恢复流程

```
QueryEnginePort.from_saved_session(session_id)
  → load_session(session_id)
  → 重建 TranscriptStore(entries=messages, flushed=True)
  → 恢复 total_usage(input_tokens, output_tokens)
```

---

## 8. 消息压缩规格

`TranscriptStore.compact(keep_last)` 与 `QueryEnginePort.compact_messages_if_needed()` 协同工作：

| 条件 | 行为 |
|------|------|
| `len(mutable_messages) > compact_after_turns` | 截断，仅保留最后 `compact_after_turns` 条 |
| `len(transcript_store.entries) > compact_after_turns` | 同步截断 transcript |
| 默认 `compact_after_turns` | 12 |

压缩在每次 `submit_message` 末尾触发，不影响当前轮次返回值。

---

## 9. CLI 子命令规格（`main.py`）

| 子命令 | 入口方法 | 说明 |
|--------|----------|------|
| `bootstrap <prompt>` | `PortRuntime.bootstrap_session()` | 完整引导，返回 `RuntimeSession` |
| `turn-loop <prompt>` | `PortRuntime.run_turn_loop()` | 多轮 REPL，返回 `list[TurnResult]` |
| `route <prompt>` | `PortRuntime.route_prompt()` | 仅路由，返回 `list[RoutedMatch]` |
| `remote-mode` | `run_remote_mode()` | 远程模式 stub |
| `ssh-mode` | `run_ssh_mode()` | SSH 模式 stub |
| `teleport-mode` | `run_teleport_mode()` | Teleport 模式 stub |
| `direct-connect-mode` | `run_direct_connect_mode()` | 直连模式 stub |
| `deep-link-mode` | `run_deep_link_mode()` | 深链模式 stub |
| `exec-command <name> <payload>` | `execute_command()` | 直接执行命令 shim |
| `exec-tool <name> <payload>` | `execute_tool()` | 直接执行工具 shim |
| `flush-transcript` | `engine.flush_transcript()` | 标记 transcript 已刷新 |
| `load-session <id>` | `QueryEnginePort.from_saved_session()` | 从磁盘恢复会话 |

---

## 10. 待实现项（Gap Analysis）

| 功能 | 当前状态 | 说明 |
|------|----------|------|
| Hook 执行 | 占位包 | `hooks/` 仅暴露元数据，无执行逻辑 |
| settings.json 加载 | 未实现 | 无配置文件读取 |
| CLAUDE.md 加载 | 未实现 | 无项目级指令加载 |
| 真实工具执行 | shim | 所有工具返回描述性消息 |
| 子 Agent 协调 | 占位 | `coordinator/`, `buddy/` 均为占位包 |
| 远程/SSH/Teleport 模式 | stub | 仅模拟模式分支，无真实连接 |
| LLM 调用 | 未实现 | `submit_message` 不调用任何模型 API |
| 权限 UI 交互 | 未实现 | 权限拦截仅记录，无用户确认流程 |

---

*文档由 Kiro 基于源码分析自动生成（2026-04-20）。如源码更新，请重新生成。*
