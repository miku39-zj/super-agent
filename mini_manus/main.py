"""
Mini-Manus 入口
用法:
  单次模式: python mini_manus/main.py "你的任务描述"
  交互模式: python mini_manus/main.py
"""

import sys
import os
from pathlib import Path

from dotenv import load_dotenv

from agent import Agent

# 加载项目根目录的 .env 文件
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# 与 pysrc/main.py 保持一致的 API 配置
BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
MODEL_NAME = "qwen-plus-latest"


def main():
    api_key = os.environ.get("DASHSCOPE_API_KEY", "").strip()

    if not api_key:
        print("❌ 请在项目根目录 .env 中设置 DASHSCOPE_API_KEY")
        sys.exit(1)

    # 命令行参数 → 单次模式
    if len(sys.argv) > 1:
        task = " ".join(sys.argv[1:])
        agent = Agent(api_key=api_key, base_url=BASE_URL, model=MODEL_NAME)
        result = agent.run(task)
        print(f"\n{'='*60}")
        print(f"📋 最终结果:")
        print(f"{'='*60}")
        print(result)
        return

    # 无参数 → 交互式 REPL 模式（跨轮共享上下文）
    agent = Agent(api_key=api_key, base_url=BASE_URL, model=MODEL_NAME)

    print(f"{'='*60}")
    print(f"🤖 Mini-Manus 交互模式")
    print(f"   Workspace: {agent.context.workspace}")
    print(f"   输入任务开始对话，输入 /exit 退出")
    print(f"   输入 /status 查看当前上下文状态")
    print(f"   输入 /new 开启新会话（重置上下文）")
    print(f"{'='*60}\n")

    while True:
        try:
            task = input("👤 > ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\n👋 再见！")
            break

        if not task:
            continue

        # 内置命令
        if task == "/exit":
            print("👋 再见！")
            break

        if task == "/status":
            print(f"  📊 上下文消息数: {agent.context.get_message_count()}")
            print(f"  📁 Workspace: {agent.context.workspace}")
            if agent.todo.has_tasks():
                print(f"  📋 Todo:\n{agent.todo.get_status()}")
            else:
                print(f"  📋 Todo: (无任务计划)")
            print()
            continue

        if task == "/new":
            agent = Agent(api_key=api_key, base_url=BASE_URL, model=MODEL_NAME)
            print(f"  🔄 已重置！新 Workspace: {agent.context.workspace}\n")
            continue

        # 执行任务
        result = agent.run(task)
        print(f"\n{'='*60}")
        print(f"📋 结果:")
        print(f"{'='*60}")
        print(result)
        print()


if __name__ == "__main__":
    main()
