fetch_url 加上 Agent Loop 的多步推理（前面讲过的 stopWhen: stepCountIs(N)），它就会自动迭代

DeepResearch Agent

Deep Research 类产品的雏形（OpenAI 的 deep research、Perplexity 的 Pro Search 等）。它们的核心不是抓取能力本身，而是多轮迭代的研究链路：抓取然后摘要，摘要后提出新问题，再抓取相关资料，最后综合成报告。本质上就是把一次 fetch + summarize 放进 Agent Loop 多跑几轮，每一轮的产出都喂回给模型作为下一轮的依据。


"app/index.html 是预置脚手架，你不要动它。你只需要生成 App.tsx、Button.tsx、styles.css 这三个文件。"
