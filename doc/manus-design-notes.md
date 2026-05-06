# Manus 设计原理与实现

> 基于 Manus 官方博客（Context Engineering、Sandbox、Wide Research）整理的核心设计原则，以及一个 Mini-Manus 的 Python 实现。

## 一、整体架构

Manus 采用三层架构：

| 层级 | 职责 | 关键技术 |
|------|------|---------|
| **LLM 层** | 理解任务、决策下一步行动 | 大语言模型推理 |
| **Agent 框架层** | 编排 Agent Loop，管理上下文、工具调用、状态 | Context Engineering |
| **沙箱执行层** | 每个任务一个隔离 VM，提供文件系统、浏览器、代码执行环境 | 虚拟化、零信任 |

**为什么上下文工程是最关键的技术？**

- Manus 平均每个任务调用 **~50 次工具**
- 输入输出 token 比为 **100:1**（绝大部分成本在读取上下文）
- 上下文越长 → 模型注意力分散、判断力下降（lost in the middle）→ 成本飙升
- 因此，如何精心管理每一个 token 决定了产品的质量和成本

---

## 二、上下文工程（Context Engineering）

### 2.1 Agent Loop 与上下文结构

标准 Agent Loop：接收输入 → 选择动作 → 执行 → 追加结果 → 重复。

上下文的组织结构：

```
[System Prompt] → [工具定义] → [用户原始任务] → [Action₁ + Observation₁] → [Action₂ + Observation₂] → ... → [Actionₙ + Observationₙ]
 ←————— 稳定前缀（不变）——————→   ←————————— Append-only（只追加）—————————→
```

**核心原则：Append-only**

上下文只追加不修改。绝不回头修改已经写入的 action 或 observation。原因：修改中间内容会导致从修改点开始之后所有的 KV-Cache 全部失效。

### 2.2 KV-Cache 优化策略

Manus 团队称 KV-Cache 命中率为"生产级 Agent 最重要的单一指标"。

**成本对比**（以 Claude Sonnet 为例）：
- 缓存命中：$0.30/MTok
- 未命中：$3.00/MTok
- **10 倍差距**

**四大优化实践：**

| 实践 | 说明 |
|------|------|
| **稳定前缀** | 不在 system prompt 开头放动态内容（如精确到秒的时间戳），否则从第一个 token 开始缓存全部失效 |
| **确定性序列化** | JSON key 顺序必须固定。相同内容但 key 顺序不同 → token 序列不同 → 缓存失效 |
| **缓存断点** | 在 system prompt 末尾和工具定义末尾显式标记缓存位置，告诉 API "到这里为止请缓存" |
| **Append-only** | 不修改已有上下文，保证已缓存部分不失效 |

**自部署场景（vLLM 等）的额外注意：**

KV-Cache 存在每台服务器的 GPU 显存里。如果同一个 Agent 任务的请求被负载均衡分配到不同服务器，缓存无法复用。解决方案：**Session Affinity（会话亲和性）**——用 session ID 路由，确保同一任务的所有请求打到同一台服务器。

### 2.3 工具/动作空间管理

**问题**：Manus 接入大量工具（浏览器、Shell、文件、MCP 集成等），工具数量爆炸 → 模型选错工具的概率上升。

**直觉方案（已被放弃）**：动态加载/移除工具（类似 RAG）。

**放弃原因**：
1. 工具定义在上下文前部，动态增删会**破坏 KV-Cache**
2. 历史记录中引用了已移除的工具，模型看到矛盾会产生**schema 违规或幻觉**

**Manus 的方案：Logit Masking**

- 工具定义始终完整保留在上下文中（KV-Cache 不受影响）
- 在 LLM 解码生成 token 时，将不允许使用的工具名对应的 token 的 logit 设为负无穷
- 效果等同于"移除工具"，但不破坏缓存

**配套设计：统一前缀命名**

```
browser_click, browser_scroll, browser_type
shell_exec, shell_read
file_write, file_read
```

好处：只需约束前缀（如 `browser_`），就能一次性屏蔽/允许整组工具。

**三种 Function Calling 模式**（通过预填充不同长度的 token 前缀实现）：

| 模式 | 行为 | 预填充 |
|------|------|--------|
| Auto | 模型自由选择是否调用工具 | `<\|im_start\|>assistant` |
| Required | 强制调用某个工具 | `<\|im_start\|>assistant<tool_call>` |
| Specified | 只能从某组工具中选 | `<\|im_start\|>assistant<tool_call>{"name": "browser_` |

### 2.4 文件系统作为外部记忆

**问题**：工具返回的内容可能非常大（网页抓取 5 万 token），全部塞进上下文会导致膨胀、注意力分散、成本飙升。

**方案**：把大内容写入沙箱的文件系统，上下文只保留文件路径。

```
[第10轮] Action: browser_fetch(url)
         Observation: "已将网页内容保存到 /sandbox/data/page1.html"
  ... 中间20轮，上下文没有那5万token的负担 ...
[第30轮] Action: file_read("/sandbox/data/page1.html")
         Observation: [文件内容追加在末尾]
```

**关键设计原则：压缩必须是可恢复的（restorable）**
- 网页内容可以从上下文中移除，只要**保留了 URL**（可重新抓取）
- 文档内容可以移除，只要**保留了文件路径**（可重新读取）
- 需要时以 append 方式追加到上下文末尾，不违反 append-only

### 2.5 todo.md 注意力操控

**问题**：长上下文中，用户的原始目标在最前面，中间隔了几万 token 的工具调用结果。模型对中间和早期内容的注意力下降，导致**目标漂移（goal drift）**。

**方案**：Agent 创建并持续更新一个 `todo.md` 文件：

```markdown
# 任务：调研50家竞品并生成对比报告
- [x] 竞品1: 已完成
- [x] 竞品2: 已完成
- [ ] 竞品26: 待调研
- [ ] 生成对比报告
```

每完成一个子任务就更新 todo.md，更新操作的结果作为 observation **追加到上下文末尾**。

**本质**：利用 LLM 对末尾内容关注度高的特性，通过反复复述目标来对抗 goal drift。不需要修改模型架构，纯上下文层面的技巧。

**与文件系统外部记忆的区别**：
- 文件系统外部记忆 → 解决**上下文体积**问题
- todo.md → 解决**注意力分散**问题（lost in the middle）

### 2.6 错误处理与上下文保留

**反直觉原则**：保留失败的 action 和 observation（包括错误信息、stack trace），不要清除。

**原因**：
1. **错误是反馈信号**：模型看到 `pandas==1.5.0` 安装失败的 stack trace，下一步就更可能尝试 `pandas==2.0.0`。如果清除错误，模型会重复犯同样的错误。
2. **Append-only 原则**：删除历史记录会破坏 KV-Cache。

Manus 团队认为：**错误恢复能力是真正的 Agent 行为最清晰的标志之一**。

### 2.7 Few-Shot 模式陷阱与破解

**问题**：LLM 会模仿上下文中的模式。当上下文中出现大量高度重复的 action-observation 对时（如连续处理 20 份简历），模型会被模式"锁住"：
- 即使遇到不同情况也惯性沿用同样操作
- 可能幻觉出不存在的数据来"填充"预期结果
- 出现漂移和过度泛化

**方案：结构化变异**

在 observation 的序列化格式上引入变化，打破重复模式：

```
第1次: "文件已保存到 /data/resume_1.json"
第2次: "写入成功: /data/resume_2.json (2.3KB)"
第3次: "/data/resume_3.json — 已完成"
```

语义相同，格式不同 → 打破模型的模式匹配惯性。

**与错误保留的关系**：不矛盾。保留的是**语义信息**（内容不删），变化的是**表面形式**（格式要变）。

---

## 三、沙箱环境设计

### 设计哲学：沙箱内自由，沙箱间隔离

通用 Agent 需要执行任意操作（写代码、装依赖、起服务器），白名单/黑名单无法穷举所有合法操作。Manus 的方案：**每个任务分配独立 VM，Agent 在 VM 内拥有 root 权限，但 VM 之间完全隔离**。

### 零信任架构

- VM 内部：Agent 拥有 root 权限，可以执行任何操作
- VM 外部：任何操作都无法影响宿主机或其他用户的沙箱
- 如果沙箱进入不可恢复状态，平台自动创建替代品

### 生命周期管理

| 阶段 | 行为 |
|------|------|
| **创建** | 用户提交任务时按需创建 |
| **休眠** | 空闲时自动休眠，释放计算资源 |
| **唤醒** | 用户回来时自动恢复 |
| **回收** | 免费用户 7 天 / Pro 用户 21 天后回收 |
| **重建** | 回收后用户回来，创建新 VM，自动恢复关键文件 |

### 双重角色

沙箱的文件系统同时是：
1. **执行环境**：跑代码、装依赖、起服务
2. **外部记忆**：Agent 的"大脑外挂硬盘"，存储大量中间数据

---

## 四、多智能体协作（Wide Research）

### 核心设计：通用子 Agent

传统多 Agent 系统给不同 Agent 分配不同角色（经理、研究员、写手）。Manus 的 Wide Research 不同：

- **每个子 Agent 都是完整的、通用的 Manus 实例**
- 不预设角色，每个子 Agent 都能调研、写代码、分析数据、生成报告
- 通用性优于专业化：真实任务的边界是模糊的，无法预知每个子任务需要什么能力

### 架构

```
主 Agent（拆分任务）
  ├── 子 Agent 1（独立 VM）→ 子任务 1
  ├── 子 Agent 2（独立 VM）→ 子任务 2
  ├── 子 Agent 3（独立 VM）→ 子任务 3
  └── ...
结果汇总 → 主 Agent → 最终输出
```

- 每个子 Agent 有自己独立的沙箱 VM（天然支持并行）
- 算力可扩展 100 倍

---

## 五、设计原则速查表

| 原则 | 核心思想 | 解决的问题 |
|------|---------|-----------|
| Append-only | 上下文只追加不修改 | 保护 KV-Cache |
| 稳定前缀 | system prompt + 工具定义不变 | KV-Cache 命中率 |
| 确定性序列化 | JSON key 顺序固定 | KV-Cache 命中率 |
| 缓存断点 | 显式标记缓存位置 | KV-Cache 命中率 |
| Logit masking | 屏蔽 token 而非增删工具 | 动作空间管理 + KV-Cache |
| 统一前缀命名 | `browser_*`, `shell_*`, `file_*` | 工具分组约束 |
| 文件系统外部记忆 | 大内容存文件，上下文只保留路径 | 上下文体积 |
| 可恢复压缩 | 保留 URL/路径，按需重新获取 | 信息不丢失 |
| todo.md | 复述目标到上下文末尾 | Goal drift |
| 错误保留 | 保留失败记录作为反馈信号 | 避免重复犯错 |
| 结构化变异 | 变换序列化格式 | Few-shot 模式锁定 |
| 沙箱隔离 | 沙箱内自由，沙箱间隔离 | 安全 + 通用性 |
| 通用子 Agent | 每个子 Agent 都是完整实例 | 任务灵活性 |

---

## 六、Mini-Manus 实现

基于以上原则，用 Python + Qwen API 实现了一个简化版 Agent 系统。代码位于 `mini_manus/` 目录。

### 文件结构

```
mini_manus/
├── tools.py      # 工具系统：装饰器注册、统一前缀命名、错误保留
├── context.py    # 上下文管理：append-only、文件系统外部记忆、todo.md
├── agent.py      # Agent Loop：核心循环、LLM 调用、工具执行
└── main.py       # 入口：Qwen API 配置
```

### 运行方式

```bash
export QWEN_API_KEY='your-api-key'
python mini_manus/main.py "列出当前目录下的文件并统计数量"
```

### 代码中体现的设计原则

| 文件 | 体现的原则 |
|------|-----------|
| `tools.py` | 工具注册装饰器、统一前缀命名（`shell_*`, `file_*`）、`get_all_definitions` 始终返回完整列表（不动态增删）、`execute_tool` 的 except 块保留错误信息 |
| `context.py` | `ContextManager` 的 append-only 设计、`append_tool_result` 自动判断内容大小并存文件（外部记忆）、`TodoManager` 注意力操控 |
| `agent.py` | Agent Loop 核心循环、稳定的 system prompt、完整工具列表传递 |

---

## 参考资料

- [Manus 官方博客 - Context Engineering for AI Agents](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- [Manus 官方博客 - Understanding Manus Sandbox](https://manus.im/blog/manus-sandbox)
- [Manus 官方博客 - Introducing Wide Research](https://manus.im/blog/introducing-wide-research)
- [Manus 官方博客 - Browser Operator](https://manus.im/blog/manus-browser-operator)
