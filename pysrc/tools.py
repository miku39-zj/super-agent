"""工具定义（与 TypeScript `src/tools.ts` 对齐，供后续 agent 接入）。"""

from __future__ import annotations

from typing import Any

WEATHER_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "city": {"type": "string", "description": '城市名称，如"北京"、"上海"'},
    },
    "required": ["city"],
    "additionalProperties": False,
}

CALCULATOR_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "expression": {
            "type": "string",
            "description": '数学表达式，如 "2 + 3 * 4"',
        },
    },
    "required": ["expression"],
    "additionalProperties": False,
}

MOCK_WEATHER: dict[str, str] = {
    "北京": "晴，15-25°C，东南风 2 级",
    "上海": "多云，18-22°C，西南风 3 级",
    "深圳": "阵雨，22-28°C，南风 2 级",
}


def weather_execute(city: str) -> str:
    """查询指定城市的天气信息（演示用假数据）。"""
    return MOCK_WEATHER.get(city, f"{city}：暂无数据")


def calculator_execute(expression: str) -> str:
    """计算数学表达式（演示用，生产环境勿用 eval）。"""
    try:
        # 演示用途；生产环境应使用 ast.literal_eval 或安全解析器
        result = eval(expression, {"__builtins__": {}}, {})
        return f"{expression} = {result}"
    except Exception:
        return f"无法计算: {expression}"


weather_tool = {
    "description": "查询指定城市的天气信息",
    "input_schema": WEATHER_SCHEMA,
    "execute": weather_execute,
}

calculator_tool = {
    "description": "计算数学表达式的结果。当用户提问涉及数学运算时使用",
    "input_schema": CALCULATOR_SCHEMA,
    "execute": calculator_execute,
}
