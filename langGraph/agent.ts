import { ChatOpenAI } from '@langchain/openai';
import { MemorySaver } from '@langchain/langgraph-checkpoint';
import { createReactAgent } from '@langchain/langgraph/prebuilt';

import { calculatorTool, getWeatherTool } from './tools.js';

const QWEN_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';

export const SYSTEM = `你是 Super Agent，一个专注于软件开发的 AI 助手。
你说话简洁直接，喜欢用代码示例来解释问题。
如果用户的问题不够清晰，你会反问而不是瞎猜。`;

export function createQwenReactAgent() {
  const apiKey = process.env.DASHSCOPE_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      '未配置 DASHSCOPE_API_KEY。请在项目根目录 .env 中设置后再运行 LangGraph 版本。',
    );
  }

  const model = process.env.QWEN_MODEL?.trim() || 'qwen-plus-latest';

  const llm = new ChatOpenAI({
    model,
    temperature: 0,
    apiKey,
    configuration: { baseURL: QWEN_BASE_URL },
  });

  const checkpointer = new MemorySaver();

  return createReactAgent({
    llm,
    tools: [getWeatherTool, calculatorTool],
    prompt: SYSTEM,
    checkpointer,
  });
}
