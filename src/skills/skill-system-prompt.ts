import type { SkillRegistry } from './skill-registry.js';

/** 在基础 system 上追加技能目录说明，以及可选的「当前激活技能」正文 */
export function buildSystemWithSkills(
  baseSystem: string,
  registry: SkillRegistry,
  activeSkillContent?: string,
): string {
  const reminder = registry.getDescriptions();
  const merged = baseSystem + reminder;
  return activeSkillContent
    ? `${merged}\n\n# Active Skill\n${activeSkillContent}`
    : merged;
}
