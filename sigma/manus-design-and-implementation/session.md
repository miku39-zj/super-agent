# Session: Manus 设计原理与实现
## Learner Profile
- Level: intermediate (solid on LLM/Prompt/Agent basics, weaker on system architecture)
- Language: zh (Chinese)
- Started: 2026-04-24

## Concept Map
| # | Concept | Prerequisites | Status | Score | Last Reviewed | Review Interval |
|---|---------|---------------|--------|-------|---------------|-----------------|
| 1 | Manus 整体架构概览 | - | mastered | 85% | 2026-04-24 | 1d |
| 2 | Agent Loop 与上下文工程 | 1 | mastered | 90% | 2026-04-24 | 1d |
| 3 | KV-Cache 优化策略 | 2 | mastered | 85% | 2026-04-24 | 1d |
| 4 | 工具/动作空间管理 | 2, 3 | mastered | 90% | 2026-04-24 | 1d |
| 5 | 文件系统作为外部记忆 | 2 | mastered | 85% | 2026-04-24 | 1d |
| 6 | todo.md 注意力操控 | 5 | mastered | 90% | 2026-04-25 | 1d |
| 7 | 错误处理与上下文保留 | 2 | mastered | 90% | 2026-04-25 | 1d |
| 8 | Few-Shot 模式陷阱与破解 | 2 | mastered | 85% | 2026-04-25 | 1d |
| 9 | 沙箱环境设计 | 1 | mastered | 85% | 2026-04-25 | 1d |
| 10 | 多智能体协作 (Wide Research) | 9 | mastered | 85% | 2026-04-25 | 1d |
| 11 | 动手实现：构建一个 Mini-Manus | 1-10 | mastered | 85% | 2026-04-25 | 1d |

## Misconceptions
| # | Concept | Misconception | Root Cause | Status | Counter-Example Used |
|---|---------|---------------|------------|--------|---------------------|

## Session Log
- [2026-04-24] Diagnosed level: intermediate
- [2026-04-24] Learner has solid understanding of LLM, Prompt Engineering, Agent Loop, Tool Use
- [2026-04-24] Weaker on system architecture (sandbox, containerization, microservices)
- [2026-04-24] Starting from Concept 1: Manus 整体架构概览
- [2026-04-24] Concept 1: mastered (85%) — 清晰理解三层架构和上下文工程的核心地位
- [2026-04-24] Misconception noted: 初始倾向用白名单/黑名单解决安全问题，后理解沙箱隔离的优势
- [2026-04-24] Starting Concept 2: Agent Loop 与上下文工程
- [2026-04-24] Concept 2: mastered (90%) — 清晰理解 append-only 结构和 KV-Cache 失效原理
- [2026-04-24] Starting Concept 3: KV-Cache 优化策略
- [2026-04-24] Concept 3: mastered (85%) — 理解四大实践 + 自部署场景的 session affinity
- [2026-04-24] Learner 不了解 vLLM，已补充说明
- [2026-04-24] Starting Concept 4: 工具/动作空间管理
- [2026-04-24] Concept 4: mastered (90%) — 理解 logit masking 替代动态增删、前缀命名、三种调用模式
- [2026-04-24] Starting Concept 5: 文件系统作为外部记忆
- [2026-04-24] Concept 5: mastered (85%) — 理解文件系统作为索引、可恢复压缩、按需追加读取
- [2026-04-24] Learner 主动提出好问题：读取时内容还是会进上下文——理解了"按需追加"的关键区别
- [2026-04-25] Starting Concept 6: todo.md 注意力操控
- [2026-04-25] Concept 6: mastered (90%) — 清晰区分文件系统外部记忆 vs todo.md 注意力操控
- [2026-04-25] Starting Concept 7: 错误处理与上下文保留
- [2026-04-25] Concept 7: mastered (90%) — 理解错误作为反馈信号 + append-only 双重原因
- [2026-04-25] Starting Concept 8: Few-Shot 模式陷阱与破解
- [2026-04-25] Concept 8: mastered (85%) — 理解模式锁定问题和结构化变异解法
- [2026-04-25] Starting Concept 9: 沙箱环境设计
- [2026-04-25] Concept 9: mastered (85%) — 理解生命周期管理、双重角色、零信任架构
- [2026-04-25] Starting Concept 10: 多智能体协作 (Wide Research)
- [2026-04-25] Concept 10: mastered (85%) — 理解通用子 Agent 优于角色分工
- [2026-04-25] Starting Concept 11: 动手实现 Mini-Manus
- [2026-04-25] Concept 11: mastered (85%) — 完成 4 文件实现，能识别代码中的设计原则
- [2026-04-25] 🎉 ALL CONCEPTS MASTERED
