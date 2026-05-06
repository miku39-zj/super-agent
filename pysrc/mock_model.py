"""本地模拟模型：无 API Key 时使用，流式输出行为与真实接口相近。"""

from __future__ import annotations

import time
from typing import Any

RESPONSES: dict[str, str] = {
    "default": (
        "你好！我是模拟模型。填了 DASHSCOPE_API_KEY 后会自动切换到真实的 Qwen。"
    ),
    "greeting": "你好！虽然是模拟的，但流式输出的效果和真实 API 一致 :)",
    "name": '你刚才告诉我了呀！我能"记住"是因为代码把对话历史传给了我。',
    "intro": "我是通义千问（模拟版），在本地模拟回复，机制和真实 API 完全一致。",
}


def _last_user_text(prompt: list[dict[str, Any]] | None) -> str:
    if not prompt:
        return ""
    user_msgs = [m for m in prompt if m.get("role") == "user"]
    if not user_msgs:
        return ""
    last = user_msgs[-1]
    content = last.get("content")
    if isinstance(content, str):
        return content.lower()
    if isinstance(content, list):
        parts: list[str] = []
        for c in content:
            if isinstance(c, dict) and c.get("type") == "text":
                parts.append(str(c.get("text", "")))
        return "".join(parts).lower()
    return ""


def pick_response(prompt: list[dict[str, Any]] | None) -> str:
    text = _last_user_text(prompt)
    if "介绍你自己" in text or "你是谁" in text:
        return RESPONSES["intro"]
    if "你好" in text or "hello" in text:
        return RESPONSES["greeting"]
    if "叫什么" in text or "记住" in text:
        return RESPONSES["name"]
    return RESPONSES["default"]


def stream_mock_text(
    prompt: list[dict[str, Any]] | None, delay_ms: float = 30
) -> str:
    """按字符流式打印到 stdout，返回完整文本。"""
    text = pick_response(prompt)
    full = ""
    for char in text:
        print(char, end="", flush=True)
        full += char
        time.sleep(delay_ms / 1000.0)
    return full
