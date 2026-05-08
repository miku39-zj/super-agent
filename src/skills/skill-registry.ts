import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_SKILLS_DIR = join(PROJECT_ROOT, 'skills');

export interface Skill {
  name: string;
  description: string;
  content: string;
  baseDir: string;
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    meta[key] = val;
  }
  return { meta, body: match[2] };
}

function expandReferences(content: string, baseDir: string): string {
  return content.replace(/\[([^\]]*)\]\((references\/[^)]+)\)/g, (_, _text, refPath) => {
    const absPath = join(baseDir, refPath);
    if (!existsSync(absPath)) return _;
    return readFileSync(absPath, 'utf8').trim();
  });
}

export class SkillRegistry {
  private skills = new Map<string, Skill>();

  load(skillsDir = DEFAULT_SKILLS_DIR) {
    if (!existsSync(skillsDir)) return;
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillFile = join(skillsDir, entry.name, 'SKILL.md');
      if (!existsSync(skillFile)) continue;
      const raw = readFileSync(skillFile, 'utf8');
      const { meta, body } = parseFrontmatter(raw);
      if (!meta.name) continue;
      const baseDir = join(skillsDir, entry.name);
      this.skills.set(meta.name, {
        name: meta.name,
        description: meta.description ?? '',
        content: body.trim(),
        baseDir,
      });
    }
  }

  get(name: string): Skill | undefined {
    const skill = this.skills.get(name);
    if (!skill) return undefined;
    return { ...skill, content: expandReferences(skill.content, skill.baseDir) };
  }

  getDescriptions(): string {
    if (this.skills.size === 0) return '';
    const lines = [...this.skills.values()].map(s => `- ${s.name}: ${s.description}`);
    return `\n\n# Available Skills\n${lines.join('\n')}\nInvoke with /skill-name`;
  }

  has(name: string): boolean {
    return this.skills.has(name);
  }
}
