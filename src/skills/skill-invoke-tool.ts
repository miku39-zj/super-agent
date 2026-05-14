import { jsonSchema } from 'ai';
import type { SkillRegistry } from './skill-registry.js';
import { buildSystemWithSkills } from './skill-system-prompt.js';

/**
 * 供模型通过工具调用加载某个 skill 的全文到 system（多轮里下一步起生效）。
 * 需由调用方在 agent 循环每一步传入最新的 system 字符串。
 */
export function createSkillInvokeTool(
  registry: SkillRegistry,
  baseSystem: string,
  setSystem: (s: string) => void,
) {
  return {
    description: `Invoke a skill by name. Available skills:\n${registry.getDescriptions()}`,
    inputSchema: jsonSchema<{ skill: string }>({
      type: 'object',
      properties: {
        skill: { type: 'string', description: 'Skill name to invoke' },
      },
      required: ['skill'],
      additionalProperties: false,
    }),
    execute: async ({ skill }: { skill: string }) => {
      const s = registry.get(skill);
      if (!s) return `Unknown skill: ${skill}`;
      setSystem(
        buildSystemWithSkills(
          baseSystem,
          registry,
          `Base directory for this skill: ${s.baseDir}\n\n${s.content}`,
        ),
      );
      return `Skill "${skill}" loaded.`;
    },
  };
}
