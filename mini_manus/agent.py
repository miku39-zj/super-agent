"""
Mini-Manus Agent 核心循环
实现 Manus 的 Agent Loop：接收输入 → 选择动作 → 执行 → 追加结果 → 重复

设计原则：
- 上下文 append-only
- 错误保留在上下文中（反馈信号）
- 文件系统作为外部记忆
- todo.md 注意力操控
- 循环检测：连续相同调用时注入提示
"""

from __future__ import annotations

import json
import re
import time
import random
from openai import OpenAI

from context import ContextManager, TodoManager
from tools import get_all_definitions, execute_tool, set_todo_manager


# ========== 重试机制（参考 src/retry.ts） ==========

MAX_RETRIES = 3


def is_retryable(error: Exception) -> bool:
    """错误分类：判断是否值得重试

    可重试：429(限流) / 5xx(服务端) / 408(超时) / 529(过载) / 网络错误
    不可重试：4xx(客户端错误，如 401 认证失败、400 参数错误)
    """
    message = str(error)

    # HTTP 状态码判断
    status_match = re.search(r'(\d{3})', message)
    if status_match:
        status = int(status_match.group(1))
        if status in (429, 529, 408):
            return True
        if 500 <= status < 600:
            return True
        if 400 <= status < 500:
            return False

    # 网络错误关键词
    retryable_keywords = [
        'timeout', 'timed out', 'connection',
        'ECONNRESET', 'EPIPE', 'ETIMEDOUT',
        'network', 'fetch failed',
        'RemoteDisconnected', 'ConnectionError',
        'SSLError', 'ProxyError',
    ]
    msg_lower = message.lower()
    for keyword in retryable_keywords:
        if keyword.lower() in msg_lower:
            return True

    return False


def calculate_delay(attempt: int, base_ms: int = 500, max_ms: int = 30000) -> float:
    """指数退避 + 随机抖动（±25%）"""
    exponential = base_ms * (2 ** (attempt - 1))
    capped = min(exponential, max_ms)
    jitter_range = capped * 0.25
    jittered = capped + (random.random() * 2 - 1) * jitter_range
    return max(0, round(jittered)) / 1000  # 转为秒


SYSTEM_PROMPT = """你是 Mini-Manus，一个通用 AI Agent。你可以通过工具来完成用户的任务。

## 工作原则
1. 收到任务后，先用 todo_init 创建子任务计划
2. 按步骤逐一执行，每完成一步就用 todo_update 更新进度
3. 遇到错误时，分析原因并尝试不同方案，不要重复同样的失败操作
4. 所有中间结果保存到文件中，避免上下文过载
5. 任务完成后，给出最终总结

## 工具使用规范
- shell_* 工具用于执行系统命令
- file_* 工具用于文件读写操作
- todo_* 工具用于任务进度管理"""


class Agent:
    def __init__(self, api_key: str, base_url: str, model: str):
        self.client = OpenAI(api_key=api_key, base_url=base_url)
        self.model = model

        self.context = ContextManager(
            system_prompt=SYSTEM_PROMPT,
            tools=get_all_definitions(),
        )

        self.todo = TodoManager(self.context.workspace)
        set_todo_manager(self.todo)

        self.max_iterations = 30
        # 循环检测：记录最近的工具调用
        self._recent_calls: list[str] = []

    def run(self, user_task: str) -> str:
        """执行用户任务 —— Agent Loop 的入口

        支持多次调用：上下文跨轮累积（append-only），
        每次调用共享同一个 workspace 和 todo。
        """
        print(f"\n--- 📋 任务: {user_task}")
        print(f"--- 📊 当前上下文: {self.context.get_message_count()} 条消息\n")

        # 将用户任务追加到上下文（append-only，不清空历史）
        self.context.append_user(user_task)

        # 本轮迭代计数（每次 run 独立计数，但上下文持续累积）
        for iteration in range(1, self.max_iterations + 1):
            print(f"--- 🔄 迭代 {iteration} ---")

            response = self._call_llm()
            if response is None:
                print("❌ LLM 调用失败")
                break

            message = response.choices[0].message
            self.context.append_assistant(message.model_dump())

            if not message.tool_calls:
                print(f"\n✅ 任务完成！本轮 {iteration} 次迭代，累计消息: {self.context.get_message_count()}")
                return message.content or "(无回复)"

            for tool_call in message.tool_calls:
                func_name = tool_call.function.name
                try:
                    func_args = json.loads(tool_call.function.arguments)
                except json.JSONDecodeError:
                    func_args = {}

                print(f"  🔧 {func_name}({json.dumps(func_args, ensure_ascii=False)[:80]})")

                # 循环检测
                call_sig = f"{func_name}:{json.dumps(func_args, sort_keys=True)}"
                self._recent_calls.append(call_sig)
                if self._detect_loop():
                    self.context.append_system_hint(
                        "检测到重复操作！请换一种方式解决问题，不要重复相同的工具调用。"
                    )

                result = execute_tool(func_name, func_args)
                self.context.append_tool_result(tool_call.id, func_name, result)

                preview = result[:100] + "..." if len(result) > 100 else result
                print(f"  📄 {preview}")

            # todo 注意力操控：每轮结束后将进度追加到上下文末尾
            if self.todo.has_tasks():
                self.context.append_system_hint(self.todo.get_status())

        print(f"\n⚠️ 达到最大迭代次数 ({self.max_iterations})，强制停止")
        return "任务未能在最大迭代次数内完成"

    def _detect_loop(self) -> bool:
        """检测最近 3 次调用是否完全相同"""
        if len(self._recent_calls) < 3:
            return False
        return self._recent_calls[-1] == self._recent_calls[-2] == self._recent_calls[-3]

    def _call_llm(self):
        """调用 LLM API，带指数退避重试

        重试策略（参考 src/retry.ts）：
        - 最多重试 MAX_RETRIES 次
        - 仅对可重试错误（网络/限流/服务端）重试
        - 客户端错误（401/400）直接失败，不浪费重试
        - 每次重试间隔指数增长 + 随机抖动，避免雪崩
        """
        for attempt in range(1, MAX_RETRIES + 2):  # 1 次正常 + MAX_RETRIES 次重试
            try:
                return self.client.chat.completions.create(
                    model=self.model,
                    messages=self.context.get_messages(),
                    tools=self.context.get_tools(),
                    tool_choice="auto",
                )
            except Exception as e:
                if attempt > MAX_RETRIES or not is_retryable(e):
                    print(f"  LLM 调用失败（不可重试）: {e}")
                    return None
                delay = calculate_delay(attempt)
                print(f"  [重试] 第 {attempt}/{MAX_RETRIES} 次失败，{delay:.1f}s 后重试... ({e})")
                time.sleep(delay)
