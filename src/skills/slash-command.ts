/** 解析 `/skill-name args` 形式的斜杠命令 */
export function parseSlashCommand(
  input: string,
): { skillName: string; args: string } | null {
  const match = input.match(/^\/(\S+)(?:\s+(.*))?$/);
  if (!match) return null;
  return { skillName: match[1], args: match[2]?.trim() ?? '' };
}
