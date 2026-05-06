"""
Mini-Manus 上下文管理器
核心设计原则（来自 Manus Context Engineering）：
1. Append-only —— 只追加不修改，保护 KV-Cache
2. 稳定前缀 —— system prompt + 工具定义始终不变
3. 文件系统作为外部记忆 —— 大内容存文件，上下文只保留路径
4. todo.md 注意力操控 —— 通过复述目标对抗 goal drift
5. 结构化变异 —— observation 格式多样化，打破 few-shot 模式锁定
6. Workspace 隔离 —— 每次任务使用独立目录，模拟沙箱
"""

from __future__ import annotations

import os
import random
import uuid

# 超过此字符数的工具返回内容，自动存入文件
CONTENT_THRESHOLD = 2000

# 结构化变异模板 —— 相同语义，不同格式，打破 few-shot 模式锁定
_OBS_TEMPLATES = [
    lambda name, content: content,
    lambda name, content: f"[{name}] {content}",
    lambda name, content: f"Result: {content}",
    lambda name, content: f"{content}\n— {name} completed",
]


class ContextManager:
    def __init__(self, system_prompt: str, tools: list[dict], task_id: str | None = None):
        self.system_prompt = system_prompt
        self.tools = tools
        self._messages: list[dict] = []
        self._file_counter = 0
        self._obs_counter = 0  # 用于轮换变异模板

        # Workspace 隔离：每个任务独立目录
        task_id = task_id or uuid.uuid4().hex[:8]
        self.workspace = os.path.join(os.path.dirname(__file__), "workspace", task_id)
        os.makedirs(self.workspace, exist_ok=True)

    def append_user(self, content: str):
        self._messages.append({"role": "user", "content": content})

    def append_assistant(self, message: dict):
        self._messages.append(message)

    def append_tool_result(self, tool_call_id: str, name: str, content: str):
        """追加工具结果，自动处理大内容和结构化变异"""
        if len(content) > CONTENT_THRESHOLD:
            file_path = self._save_to_file(content, name)
            content = (
                f"[内容过大，已保存到文件] {file_path}\n"
                f"[摘要] 共 {len(content)} 字符。如需查看，请使用 file_read 工具读取。"
            )
        else:
            # 结构化变异：轮换格式模板，打破 few-shot 模式锁定
            template = _OBS_TEMPLATES[self._obs_counter % len(_OBS_TEMPLATES)]
            content = template(name, content)
            self._obs_counter += 1

        self._messages.append({
            "role": "tool",
            "tool_call_id": tool_call_id,
            "content": content,
        })

    def append_system_hint(self, hint: str):
        """追加系统提示（用于循环检测时注入打破循环的指引）"""
        self._messages.append({"role": "user", "content": f"[系统提示] {hint}"})

    def get_messages(self) -> list[dict]:
        return [{"role": "system", "content": self.system_prompt}] + self._messages

    def get_tools(self) -> list[dict]:
        return self.tools

    def get_message_count(self) -> int:
        return len(self._messages)

    def _save_to_file(self, content: str, tool_name: str) -> str:
        self._file_counter += 1
        file_path = os.path.join(self.workspace, f"{tool_name}_{self._file_counter}.txt")
        with open(file_path, "w", encoding="utf-8") as f:
            f.write(content)
        return file_path


class TodoManager:
    """todo.md 注意力操控器"""

    def __init__(self, workspace: str):
        self.todo_path = os.path.join(workspace, "todo.md")
        self.tasks: list[dict] = []

    def init(self, subtasks: list[str]) -> str:
        self.tasks = [{"task": t, "done": False} for t in subtasks]
        self._write()
        return f"任务计划已创建 ({len(subtasks)} 项): {self.todo_path}"

    def mark_done(self, index: int) -> str:
        if 0 <= index < len(self.tasks):
            self.tasks[index]["done"] = True
            self._write()
            return self.get_status()
        return f"无效索引: {index}，共 {len(self.tasks)} 项任务"

    def get_status(self) -> str:
        if not self.tasks:
            return "(暂无任务计划)"
        lines = ["# 任务进度"]
        for i, t in enumerate(self.tasks):
            mark = "x" if t["done"] else " "
            lines.append(f"- [{mark}] ({i}) {t['task']}")
        done = sum(1 for t in self.tasks if t["done"])
        lines.append(f"\n进度: {done}/{len(self.tasks)}")
        return "\n".join(lines)

    def has_tasks(self) -> bool:
        return bool(self.tasks)

    def _write(self):
        with open(self.todo_path, "w", encoding="utf-8") as f:
            f.write(self.get_status())
