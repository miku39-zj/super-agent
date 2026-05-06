"""
Mini-Manus 工具系统
- 工具通过装饰器注册，自动生成 JSON schema
- 工具名使用统一前缀（shell_*, file_*, todo_*），便于分组管理
- 对应 Manus 设计原则：工具定义稳定不变，通过 logit masking 而非增删来控制
"""

from __future__ import annotations

import os
import json
import subprocess
from typing import Callable

# 全局工具注册表
_TOOL_REGISTRY: dict[str, dict] = {}

# todo 管理器实例（由 Agent 注入）
_todo_manager = None


def set_todo_manager(manager) -> None:
    global _todo_manager
    _todo_manager = manager


def tool(name: str, description: str, parameters: dict):
    """工具注册装饰器 —— 将函数注册为 Agent 可调用的工具"""
    def decorator(func: Callable):
        _TOOL_REGISTRY[name] = {
            "definition": {
                "type": "function",
                "function": {
                    "name": name,
                    "description": description,
                    "parameters": parameters,
                }
            },
            "execute": func,
        }
        return func
    return decorator


def get_all_definitions() -> list[dict]:
    """获取所有工具的 JSON schema 定义（发送给 LLM）

    注意：工具列表始终完整返回，不动态增删。
    这保证了上下文前缀稳定，KV-Cache 不会因工具变化而失效。
    """
    return [t["definition"] for t in _TOOL_REGISTRY.values()]


def get_definitions_by_group(prefix: str) -> list[dict]:
    """按前缀过滤工具定义（模拟 logit masking 的分组约束）"""
    return [
        t["definition"] for name, t in _TOOL_REGISTRY.items()
        if name.startswith(prefix)
    ]


def execute_tool(name: str, arguments: dict) -> str:
    """执行指定工具并返回结果"""
    if name not in _TOOL_REGISTRY:
        return json.dumps({"error": f"工具 '{name}' 不存在"}, ensure_ascii=False)
    try:
        result = _TOOL_REGISTRY[name]["execute"](**arguments)
        return result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, sort_keys=True)
    except Exception as e:
        # 保留错误信息 —— 对应 Manus 设计原则：错误是反馈信号，不能丢弃
        return json.dumps({"error": str(e)}, ensure_ascii=False, sort_keys=True)


# ========== 内置工具 ==========

@tool(
    name="shell_exec",
    description="在本地执行 shell 命令并返回输出",
    parameters={
        "type": "object",
        "properties": {
            "command": {"type": "string", "description": "要执行的 shell 命令"}
        },
        "required": ["command"],
    },
)
def shell_exec(command: str) -> str:
    try:
        result = subprocess.run(
            command, shell=True, capture_output=True, text=True, timeout=30
        )
        output = result.stdout or ""
        if result.stderr:
            output += f"\n[STDERR] {result.stderr}"
        return output.strip() or "(无输出)"
    except subprocess.TimeoutExpired:
        return json.dumps({"error": "命令执行超时（30秒）"}, ensure_ascii=False)


@tool(
    name="file_read",
    description="读取指定文件的内容",
    parameters={
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "文件路径"}
        },
        "required": ["path"],
    },
)
def file_read(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read()
    except Exception as e:
        return json.dumps({"error": str(e)}, ensure_ascii=False)


@tool(
    name="file_write",
    description="将内容写入指定文件（覆盖写入）",
    parameters={
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "文件路径"},
            "content": {"type": "string", "description": "要写入的内容"},
        },
        "required": ["path", "content"],
    },
)
def file_write(path: str, content: str) -> str:
    try:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
        return f"文件已写入: {path} ({len(content)} 字符)"
    except Exception as e:
        return json.dumps({"error": str(e)}, ensure_ascii=False)


@tool(
    name="file_append",
    description="向指定文件追加内容",
    parameters={
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "文件路径"},
            "content": {"type": "string", "description": "要追加的内容"},
        },
        "required": ["path", "content"],
    },
)
def file_append(path: str, content: str) -> str:
    try:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "a", encoding="utf-8") as f:
            f.write(content)
        return f"内容已追加到: {path} (+{len(content)} 字符)"
    except Exception as e:
        return json.dumps({"error": str(e)}, ensure_ascii=False)


# ========== todo 工具 ==========

@tool(
    name="todo_init",
    description="创建任务计划，将复杂任务拆分为子任务列表",
    parameters={
        "type": "object",
        "properties": {
            "subtasks": {
                "type": "array",
                "items": {"type": "string"},
                "description": "子任务列表",
            }
        },
        "required": ["subtasks"],
    },
)
def todo_init(subtasks: list) -> str:
    if _todo_manager is None:
        return json.dumps({"error": "todo 管理器未初始化"}, ensure_ascii=False)
    return _todo_manager.init(subtasks)


@tool(
    name="todo_update",
    description="标记某个子任务为已完成",
    parameters={
        "type": "object",
        "properties": {
            "index": {"type": "integer", "description": "子任务索引（从 0 开始）"}
        },
        "required": ["index"],
    },
)
def todo_update(index: int) -> str:
    if _todo_manager is None:
        return json.dumps({"error": "todo 管理器未初始化"}, ensure_ascii=False)
    return _todo_manager.mark_done(index)


@tool(
    name="todo_status",
    description="获取当前任务计划的进度",
    parameters={"type": "object", "properties": {}},
)
def todo_status() -> str:
    if _todo_manager is None:
        return json.dumps({"error": "todo 管理器未初始化"}, ensure_ascii=False)
    return _todo_manager.get_status()
