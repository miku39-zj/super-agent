# Skills 系统设计与实现

## 一、什么是 Skills

Skills 是 Claude Code 的可插拔指令模块。每个 skill 是一个 Markdown 文件，定义了 Claude 在特定场景下的行为规则。用户通过 `/skill-name` 触发，或由 Claude 根据语义自动调用。

---

## 二、文件结构

```
~/.claude/skills/
└── sigma/
    ├── SKILL.md          # 必须：skill 定义
    ├── README.md         # 可选：说明文档
    ├── references/       # 可选：辅助文档（可被 SKILL.md 引用）
    │   ├── html-templates.md
    │   └── pedagogy.md
    └── agents/           # 可选：子 agent 定义
        └── agent.yaml
```

每个 skill 是一个独立目录，目录名即 skill 名。

---

## 三、SKILL.md 格式

```markdown
---
name: sigma
description: "触发条件描述，Claude 用这个判断何时自动调用此 skill"
---

# Skill 正文

这里是注入到 system prompt 的指令内容...
```

- `name`：唯一标识，对应 `/name` slash command
- `description`：语义触发依据，Claude 根据它判断是否自动调用
- 正文：完整注入到 system prompt

---

## 四、加载机制

```
扫描 ~/.claude/skills/ 目录
    ↓
每个子目录读取 SKILL.md
    ↓
解析 frontmatter → 提取 name + description
    ↓
注册到 SkillRegistry（Map<name, Skill>）
```

关键代码：`src/skill-registry.ts`

```typescript
load(skillsDir = join(homedir(), '.claude', 'skills')) {
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = join(skillsDir, entry.name, 'SKILL.md');
    const raw = readFileSync(skillFile, 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    this.skills.set(meta.name, {
      name: meta.name,
      description: meta.description ?? '',
      content: body.trim(),
      baseDir: join(skillsDir, entry.name),
    });
  }
}
```

---

## 五、注入机制

触发 skill 后，注入到 system prompt 的内容包含两部分：

```
Base directory for this skill: /Users/xxx/.claude/skills/sigma

# Sigma Tutor
...（SKILL.md 正文）
```

`Base directory` 让 skill 知道自身路径，从而可以引用 `references/` 下的文件。

---

## 六、References 按需展开

SKILL.md 正文里可以用 Markdown 链接引用辅助文档：

```markdown
See [references/html-templates.md](references/html-templates.md)
```

`get()` 时自动将链接替换为文件内容：

```typescript
function expandReferences(content: string, baseDir: string): string {
  return content.replace(/\[([^\]]*)\]\((references\/[^)]+)\)/g, (_, _text, refPath) => {
    const absPath = join(baseDir, refPath);
    if (!existsSync(absPath)) return _;
    return readFileSync(absPath, 'utf8').trim();
  });
}
```

---

## 七、触发方式

### 1. Slash Command（硬触发）

用户输入 `/sigma <args>`，直接加载对应 skill：

```typescript
const slash = parseSlashCommand(trimmed);
if (slash && skillRegistry.has(slash.skillName)) {
  const skill = skillRegistry.get(slash.skillName)!;
  system = buildSystem(`Base directory for this skill: ${skill.baseDir}\n\n${skill.content}`);
}
```

### 2. 语义自动触发

System prompt 里列出所有 skills 的 name + description，Claude 自己判断是否调用 `skill` tool：

```
# Available Skills
- sigma: Personalized 1-on-1 AI tutor...
- karpathy-guidelines: Behavioral guidelines...
Invoke with /skill-name
```

Claude 调用 `skill` tool 时传入 skill 名，tool 执行后更新 system：

```typescript
execute: async ({ skill }) => {
  const s = registry.get(skill);
  setSystem(buildSystem(`Base directory for this skill: ${s.baseDir}\n\n${s.content}`));
  return `Skill "${skill}" loaded.`;
}
```

---

## 八、动态 System Prompt

`agentLoop` 接收 `() => string` getter，skill tool 更新 system 后，**当前轮**下一次 `streamText` 调用立即生效：

```typescript
// agent-loop.ts
const getSystem = typeof system === 'function' ? system : () => system;

// 每步使用最新 system
const result = streamText({ model, system: getSystem(), ... });
```

```typescript
// index.ts
let system = buildSystem();
const skillTool = buildSkillTool(skillRegistry, () => system, (s) => { system = s; });
await agentLoop(model, allTools, messages, () => system);
```

---

## 九、完整数据流

```
用户输入
    ↓
parseSlashCommand() → 硬触发？
    ├── 是：直接加载 skill，更新 system
    └── 否：system 里含 skill 列表，Claude 语义判断
                ↓
            调用 skill tool
                ↓
            setSystem() 更新 system
                ↓
            下一步 streamText 用新 system
```

---

## 十、涉及文件

| 文件 | 职责 |
|------|------|
| `src/skill-registry.ts` | 扫描、解析、存储、展开 references |
| `src/index.ts` | slash 触发、skill tool 构建、system 管理 |
| `src/agent-loop.ts` | 动态 system getter 支持 |
