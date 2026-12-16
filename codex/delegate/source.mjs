import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { roleNames } from '../../delegate/models.mjs';

export { roleNames as roles };

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '../..');
const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim();

// 只接受随仓库维护的 Pi 内置模板格式。模型、工具与共享守则由 Codex 端决定。
export function readRoles(dir = join(root, 'agents')) {
  return roleNames.map(name => {
    const path = join(dir, name + '.md');
    const [, header, body] = read(path).match(/^---\n([\s\S]*?)\n---\n+([\s\S]+)$/) ?? [];
    const description = header?.match(/^description: (.+)$/m)?.[1]?.trim();
    if (!description || !header.split('\n').includes('name: ' + name) ||
        !header.split('\n').includes('include: [subagent-conduct]') || !body?.trim()) {
      throw new Error('无法识别 Pi 内置角色格式，请核对 ' + path);
    }
    return { name, description, body };
  });
}

export function loadBundle() {
  return {
    license: read(join(root, 'LICENSE')),
    roles: readRoles(),
    conduct: read(join(root, 'agents/_shared/subagent-conduct.md')) + '\n\n' + read(join(here, 'conduct.md')),
    models: read(join(root, 'delegate/models.mjs')),
    submodel: read(join(here, 'skills/submodel/SKILL.md')),
    skill: read(join(here, 'skills/acp-delegate/SKILL.md')),
  };
}
