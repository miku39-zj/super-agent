# RAG 及其对应方案 — 知识总结

## 1. Naive RAG 核心流程

**完整 pipeline：**
```
文档加载 → 分块(Chunking) → 向量化(Embedding) → 存入向量库
                                                        ↓
用户提问 → 问题向量化 → 相似度检索(Top-K) → 拼接上下文 → LLM 生成答案
```

---

## 2. 向量检索原理

**为什么用余弦相似度而不是欧氏距离？**

- 向量的模（长度）受文本长短影响
- 余弦相似度只看方向（夹角），与向量长度无关
- 同一语义的长文本和短文本，余弦相似度依然高

```
cosine(A, B) = (A · B) / (|A| × |B|)
```

---

## 3. Chunking 策略

| 策略 | 优点 | 缺点 |
|------|------|------|
| 固定字符数 | 简单 | 可能在句子中间截断，语义不完整 |
| 语义分块（按句子/段落） | 保留自然语义单元 | 块大小不均匀 |
| 滑动窗口（overlap） | 避免边界信息丢失 | 引入冗余，存储成本增加 |

**关键权衡：**
- 块太大 → 噪音多，相关内容被稀释
- 块太小 → 语义不完整，上下文丢失

---

## 4. Rerank 重排序

**为什么需要 Rerank？**

向量相似度高 ≠ 能回答问题。例如"很多人问Python的GIL，但其实Go没有这个问题"——向量相似度高，但内容跑题。

**两阶段架构：**
```
向量检索召回 Top-50（快，毫秒级）
        ↓
Rerank 精排取 Top-5（慢，但精准）
        ↓
送给 LLM 生成答案
```

| | 向量检索（Bi-Encoder） | Rerank（Cross-Encoder） |
|---|---|---|
| 时机 | 离线预计算 | 查询时实时计算 |
| 输入 | 问题向量 vs 文档向量（分开） | 问题 + 文档块（拼在一起） |
| 速度 | 快 | 慢 |
| 精度 | 较低 | 更高 |

---

## 5. Advanced RAG — 查询优化

### 5.1 Query Rewriting（查询改写）
用 LLM 把模糊/口语化问题改写成清晰的检索查询。

### 5.2 HyDE（假设文档嵌入）
```
用户问题 → LLM 生成"假设答案" → 用假设答案去检索
```
**原理：** 问题（疑问句）和文档（陈述句）在向量空间处于不同分布。假设答案和真实文档同为陈述句，向量空间更近，检索更准。

### 5.3 Multi-Query
把一个问题拆成多个子问题，分别检索再合并结果。

### 5.4 混合检索（Hybrid Search）
结合向量检索（语义）+ BM25（关键词），用 RRF（倒数排名融合）合并结果。

---

## 6. Graph RAG

**适用场景：** 多跳推理（Multi-hop Reasoning）

**示例：**
- 文档A：张三是产品部门负责人
- 文档B：产品部门负责新功能规划
- 文档C：新功能规划需要与技术部门对齐

问："张三需要和谁对齐？" → 需要 A→B→C 三跳，Naive RAG 无法处理。

**流程：**
```
文档 → LLM 抽取实体和关系 → 构建知识图谱 → 图遍历推理 → 生成答案
```

**代价：**
- 构建图谱成本极高（每个文档都要调用 LLM）
- 图谱维护困难（文档更新需重建）
- 适合知识稳定、关系查询频繁的场景

---

## 7. Agentic RAG

**核心思想：** LLM 自主决定"要不要检索"、"检索什么"、"用什么工具"。

**ReAct 循环：**
```
问题 → 思考(Reason) → 行动(Act: 检索/搜索/查询) → 观察结果 → 思考 → ... → 生成答案
```

**适用场景：**
- 复杂问题需要分解（先检索A，再检索B，再综合）
- 检索结果不足时需要追问
- 需要外部工具（web 搜索、数据库、代码执行）

**风险与防护：**
| 风险 | 防护措施 |
|------|----------|
| 无限循环 | 设置最大迭代次数 |
| 幻觉决策 | 置信度阈值 |
| 延迟不可预测 | 超时限制 |
| 成本失控 | Token 预算上限 |

---

## 8. 方案选型指南

| 场景 | 推荐方案 |
|------|----------|
| 简单问答，文档量小 | Naive RAG |
| 需要提升检索精度 | RAG + Rerank |
| 查询模糊、口语化 | Advanced RAG（Query Rewriting / HyDE） |
| 多文档，精确关键词+语义 | Hybrid RAG |
| 多文档关系推理 | Graph RAG |
| 复杂多步骤任务 | Agentic RAG |
| 生产环境通用 | Hybrid RAG + Rerank |

---

## 9. Hybrid RAG

**问题**：纯向量检索会漏掉精确关键词匹配（如专有名词、版本号）。

**解法**：向量检索（语义）+ BM25（关键词）同时跑，用 **RRF（倒数排名融合）** 合并。

```
向量检索结果: [A(rank1), B(rank2), C(rank3)]
BM25结果:    [C(rank1), D(rank2), A(rank3)]

RRF公式: score(d) = Σ 1/(k + rank_i(d))   k=60（平滑常数）

合并后排名: A, C, B, D
```

**优势**：
- 语义相似但关键词不同 → 向量检索补充
- 精确关键词匹配 → BM25 补充
- 比纯向量检索效果提升 10-30%

**实现要点**：
1. 维护两个索引：向量索引 + BM25 倒排索引
2. 查询时并行跑两路检索
3. RRF 合并，再送 Rerank 精排

---

## 10. Graph RAG 详解

**两种主流实现：**

| | Microsoft GraphRAG | LightRAG |
|---|---|---|
| 方式 | 社区检测+摘要 | 实体+关系+原文混合 |
| 查询类型 | 全局摘要查询 | 局部精确查询 |
| 成本 | 极高 | 较高 |

**索引流程：**
```
文档 → 抽取实体(Entity) → 抽取关系(Relation) → 构建图 → 社区检测 → 生成摘要
```

**查询流程：**
```
问题 → 识别关键实体 → 图遍历（BFS/DFS）→ 收集相关子图 → LLM 推理 → 答案
```

---

## 11. Agentic RAG 详解

**ReAct 循环：**
```
问题
 ↓
[Thought] 需要先查A，再查B
 ↓
[Action] 检索A
 ↓
[Observation] 结果不够，还需要C
 ↓
[Thought] 查C
 ↓
[Action] 检索C
 ↓
[Observation] 信息足够
 ↓
生成答案
```

**与普通 RAG 对比：**

| | 普通 RAG | Agentic RAG |
|---|---|---|
| 检索次数 | 固定1次 | 动态多次 |
| 检索策略 | 固定 | LLM自主决定 |
| 工具 | 向量检索 | 向量+web+SQL+代码执行 |
| 延迟 | 可预测 | 不可预测 |

**必须设置的防护：**
- 最大迭代次数（防无限循环）
- 超时限制
- Token 预算上限

---

## 12. 代码实现（TypeScript）

### 文件结构
```
src/rag/
├── types.ts       — 数据类型
├── chunker.ts     — 语义分块（按句子边界 + overlap）
├── vectorStore.ts — 向量化 + 余弦相似度检索
├── reranker.ts    — Claude 打分精排
├── pipeline.ts    — 完整 RAG pipeline
└── demo.ts        — 示例入口
```

### 核心流程代码
```typescript
// pipeline.ts 核心逻辑
async query(question: string): Promise<string> {
  const queryEmbedding = await embedText(question);        // 1. 向量化问题
  const candidates = search(queryEmbedding, this.chunks, 10); // 2. 召回 Top-10
  const reranked = await rerank(question, candidates, 3);  // 3. 精排 Top-3
  const context = reranked.map(r => r.chunk.content).join("\n\n---\n\n");
  // 4. 生成答案
}
```

### 运行
```bash
# 需要 OPENAI_API_KEY 和 ANTHROPIC_API_KEY
tsx src/rag/demo.ts
```
