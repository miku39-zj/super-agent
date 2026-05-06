"""CLI 对话入口，等价于 `src/index.ts`。"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from openai import OpenAI

from mock_model import stream_mock_text

# 无论从仓库根目录还是 pysrc 目录启动，都能加载上级目录的 .env
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

SYSTEM = """你是 Super Agent，一个专注于软件开发的 AI 助手。
你说话简洁直接，喜欢用代码示例来解释问题。
如果用户的问题不够清晰，你会反问而不是瞎猜。"""

BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
MODEL_NAME = "qwen-plus-latest"


def _has_api_key() -> bool:
    return bool(os.getenv("DASHSCOPE_API_KEY", "").strip())


def _openai_client() -> OpenAI | None:
    if not _has_api_key():
        return None
    return OpenAI(
        api_key=os.environ["DASHSCOPE_API_KEY"],
        base_url=BASE_URL,
    )


def _stream_real(client: OpenAI, messages: list[dict[str, str]]) -> str:
    api_messages = [{"role": "system", "content": SYSTEM}, *messages]
    stream = client.chat.completions.create(
        model=MODEL_NAME,
        messages=api_messages,
        stream=True,
    )
    full = ""
    for chunk in stream:
        if not chunk.choices:
            continue
        choice = chunk.choices[0]
        delta = choice.delta.content or ""
        if delta:
            print(delta, end="", flush=True)
            full += delta
    return full


def run() -> None:
    client = _openai_client()
    messages: list[dict[str, str]] = []

    print('Super Agent v0.1 (type "exit" to quit)\n')

    while True:
        try:
            raw = input("\nYou: ")
        except (EOFError, KeyboardInterrupt):
            print("\nBye!")
            sys.exit(0)

        trimmed = raw.strip()
        if not trimmed or trimmed == "exit":
            print("Bye!")
            break

        messages.append({"role": "user", "content": trimmed})

        print("Assistant: ", end="", flush=True)

        if client is None:
            full = stream_mock_text(messages)
            print()
        else:
            full = _stream_real(client, messages)
            print()

        messages.append({"role": "assistant", "content": full})


if __name__ == "__main__":
    run()
