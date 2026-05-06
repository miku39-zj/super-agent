import { tool } from '@langchain/core/tools';
import { z } from 'zod';

/** 与 `src/tools.ts` 中 `get_weather` 行为一致 */
export const getWeatherTool = tool(
  async ({ city }: { city: string }) => {
    const mockWeather: Record<string, string> = {
      北京: '晴，15-25°C，东南风 2 级',
      上海: '多云，18-22°C，西南风 3 级',
      深圳: '阵雨，22-28°C，南风 2 级',
    };
    return mockWeather[city] || `${city}：暂无数据`;
  },
  {
    name: 'get_weather',
    description: '查询指定城市的天气信息',
    schema: z.object({
      city: z.string().describe('城市名称，如"北京"、"上海"'),
    }),
  },
);

/** 与 `src/tools.ts` 中 `calculator` 行为一致（演示用） */
export const calculatorTool = tool(
  async ({ expression }: { expression: string }) => {
    try {
      const result = new Function(`return ${expression}`)();
      return `${expression} = ${result}`;
    } catch {
      return `无法计算: ${expression}`;
    }
  },
  {
    name: 'calculator',
    description:
      '计算数学表达式的结果。当用户提问涉及数学运算时使用',
    schema: z.object({
      expression: z
        .string()
        .describe('数学表达式，如 "2 + 3 * 4"'),
    }),
  },
);
