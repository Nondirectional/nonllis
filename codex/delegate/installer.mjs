// 迁自 codex-acp-delegate v0.2 (c470c41)，MIT，Copyright (c) 2026 Nondirectional。
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const usage = `node <安装脚本> install|update|check|uninstall|submodel [--dry-run] [--project 目录]
  install     安装或更新五个原生角色与两个 Skill
  update      仅更新已安装的 nonllis 托管文件，旧版需显式 install 迁移
  submodel    查看或修改角色模型及思考等级，使用 submodel --help 查看用法
  check       比较本机文件与当前版本，存在差异返回 1
  uninstall   仅移除未经手改的托管文件
  --project   限定为已有项目目录，默认安装到当前用户
  --dry-run   预览变更，不写入磁盘`;

// 不跟随项目或安装子目录里的链接，避免覆盖另一个作用域的文件。
function checkDirectories(root, paths) {
  for (const relative of paths) {
    const path = join(root, relative);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error('目标目录是链接或非目录 ' + path);
  }
}

// CODEX_HOME 可能还不存在，先解析已有父目录，避免别名把两个范围指向同一路径。
function canonical(path) {
  const absolute = resolve(path);
  if (lstatSync(absolute, { throwIfNoEntry: false })) return realpathSync(absolute);
  return join(canonical(dirname(absolute)), absolute.slice(dirname(absolute).length));
}

function readFile(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('拒绝读写链接或非普通文件 ' + path);
  return readFileSync(path, 'utf8');
}

const efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'];

function preferences(path, raw, roles) {
  try {
    const options = JSON.parse(raw ?? '{}');
    validate(options, roles);
    return options;
  } catch (error) {
    throw new Error(path + ' ' + (error instanceof SyntaxError ? 'JSON 格式无效' : error.message));
  }
}

function validate(options, roles) {
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!record(options)) throw new Error('偏好文件需要 JSON 对象');
  for (const [name, settings] of Object.entries(options)) {
    if (!roles.some(r => r.name === name) || !record(settings)) {
      throw new Error('未知角色或格式无效 ' + name);
    }
    for (const [key, value] of Object.entries(settings)) {
      if (key === 'model' && typeof value === 'string' && value.trim() && !/[\s\x00-\x1f\x7f]/.test(value)) continue;
      if (key === 'auto' && record(value) && Object.entries(value).every(([k, v]) =>
        k === 'strategy' ? ['economy', 'balanced', 'quality'].includes(v) : k === 'maxThinking' && efforts.includes(v))) continue;
      if (key === 'model_reasoning_effort' && (value === 'auto' || efforts.includes(value))) continue;
      throw new Error('不支持的设置或取值 ' + name + '.' + key);
    }
  }
}

function policyText(settings) {
  const { model, model_reasoning_effort: effort, auto } = settings ?? {};
  if (model !== 'auto' && effort !== 'auto') return '';
  const cap = auto?.maxThinking;
  if (cap && effort && effort !== 'auto' && efforts.indexOf(effort) > efforts.indexOf(cap)) {
    throw new Error('固定思考等级超过自动策略上限');
  }
  return ' 主会话派发前按 $acp-delegate 的自动规则选择，须有明确授权并查 list_agent_models，不传 auto，无法满足上限时停止。model=' + (model ?? '继承') +
    ' thinking=' + (effort ?? '继承') + ' strategy=' + (auto?.strategy ?? 'balanced') +
    ' maxThinking=' + (cap ?? '未设');
}

function render(role, conduct, settings) {
  const fields = {
    name: 'acp_' + role.name,
    description: role.description + policyText(settings),
    model: settings?.model === 'auto' ? undefined : settings?.model,
    model_reasoning_effort: settings?.model_reasoning_effort === 'auto' ? undefined : settings?.model_reasoning_effort,
  };
  const lines = Object.entries(fields).filter(([, value]) => value !== undefined)
    .map(([key, value]) => key + ' = ' + JSON.stringify(value));
  const prompt = conduct + '\n\n' + role.body;
  // TOML 多行基本字符串保留换行，并转义提示词里的引号、反斜线等。
  const escaped = prompt.split('\n').map(line => JSON.stringify(line).slice(1, -1)).join('\n');
  return lines.join('\n') + '\ndeveloper_instructions = """\n' + escaped + '\n"""';
}

// 校验标记放在文件末尾，保持 SKILL.md 的 frontmatter 位于首行。
// 校验旧文件自身即可升级，无需中心清单或上次安装时的源码。
function stamped(path, body, owner = 'nonllis-delegate') {
  const hash = createHash('sha256').update(body).digest('hex');
  const mark = owner + ' sha256=' + hash;
  const comment = path.endsWith('.toml') ? '# ' + mark :
    path.endsWith('.mjs') ? '// ' + mark : '<!-- ' + mark + ' -->';
  return body + '\n\n' + comment + '\n';
}

function managedBy(path, content, owner) {
  return stamped(path, content.slice(0, content.lastIndexOf('\n\n')), owner) === content;
}

// 归属判断与写入使用同一份快照，防止预检后换入旧版文件被 update 接管。
function target(path) {
  const before = readFile(path);
  const owner = before === null ? null : managedBy(path, before) ? 'nonllis'
    : managedBy(path, before, 'codex-acp-delegate') ? 'legacy' : 'other';
  return { path, before, owner };
}

function plan({ path, before, owner }, body, remove, reuse = false) {
  const after = remove || reuse ? null : stamped(path, body);
  let action = reuse ? '复用用户级 Skill' : '一致';
  if (before !== after) {
    if (before === null) action = '新增';
    else {
      if (owner === 'nonllis') action = reuse ? '移除项目重复入口' : remove ? '移除' : '更新';
      else if (owner === 'legacy') {
        if (remove) return { path, before, after: before, action: '保留旧版' };
        action = reuse ? '迁移并移除项目重复入口' : '迁移';
      } else action = '冲突';
    }
  }
  return { path, before, after, action };
}

// 同名 Skill 同时出现在两个层级时，Codex 会列出两份却无法通过短名加载正文。
// 项目仍保留独立的脚本和五个角色，用户级卸载后可对项目重跑 install 恢复入口。
function reuseUserSkill(name) {
  const path = join(homedir(), '.agents/skills', name, 'SKILL.md');
  const content = readFile(path);
  if (content === null) return false;
  if (!managedBy(path, content)) {
    throw new Error('用户级同名 Skill 会阻止短名加载，请先迁移旧版或移走冲突文件 ' + path);
  }
  console.log('复用用户级 Skill', path, '。若日后移除，请重新运行项目 install。');
  return true;
}

function apply({ path, before, after }) {
  if (readFile(path) !== before) throw new Error('文件已被其他程序修改 ' + path);
  if (after === null) return unlinkSync(path);
  mkdirSync(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  const fd = openSync(temp, 'wx');
  let renamed = false;
  try {
    try {
      writeFileSync(fd, after);
    } finally {
      closeSync(fd);
    }
    // 首次发布用硬链接原子地保留 wx 语义，不能覆盖预检后出现的文件。
    if (before === null) linkSync(temp, path);
    else {
      renameSync(temp, path);
      renamed = true;
    }
  } finally {
    if (!renamed) {
      try {
        unlinkSync(temp);
      } catch (error) {
        console.error('未能清理临时文件', temp, error.message);
      }
    }
  }
}

const modelUsage = `submodel [list]
submodel set <角色|all> <模型 ID|auto> [思考等级|auto] [--strategy economy|balanced|quality] [--max-thinking 等级|inherit]
submodel thinking <角色|all> <思考等级>
submodel reset <角色|all> [model|thinking]
角色：oracle、planner、researcher、reviewer、worker。可加 acp_ 前缀。
源码入口用 --project <路径> 指定项目，默认本机。已装脚本固定作用域，不能传 --project。
思考等级：${efforts.join('、')}。具体支持情况取决于模型。
可加 --dry-run 预览。未指定的设置保持原值。`;

// 项目脚本内嵌仅依赖 Node 内置模块的共享解析器。只携带源码，不打包生成时的模型偏好。
function standalone({ license, roles, conduct, models }, scope) {
  const source = readFileSync(new URL(import.meta.url), 'utf8').replaceAll('\r\n', '\n').trimEnd();
  const parser = scope === 'project'
    ? 'import { readProjectModels } from "data:text/javascript;base64,' + Buffer.from(models).toString('base64') + '";\n'
    : '';
  return '/*\n' + license + '\n*/\n' + parser + source + '\nrun({ ...' +
    JSON.stringify({ roles, conduct }) + (parser ? ', readProjectModels' : '') + ' }, ' + JSON.stringify(scope) + ');';
}

function changeOptions(roles, options, overrides, args) {
  const policy = {};
  args = [...args];
  for (const [flag, key] of [['--strategy', 'strategy'], ['--max-thinking', 'maxThinking']]) {
    const i = args.indexOf(flag);
    if (i < 0) continue;
    if (!['set', 'thinking'].includes(args[0]) || i < 3 || !args[i+1]) throw new Error(modelUsage);
    policy[key] = args.splice(i, 2)[1];
  }
  const [action, target, value, level] = args;
  const name = target?.replace(/^acp_/, '');
  const selected = roles.filter(role => name === 'all' || role.name === name);
  if (!selected.length) throw new Error('请指定有效角色。\n' + modelUsage);
  const setting = 'model_reasoning_effort';
  const changes = {};
  if (action === 'set' && [3, 4].includes(args.length)) {
    if (efforts.includes(value)) throw new Error('只改思考等级请用 submodel thinking <角色> <等级>');
    changes.model = value;
    if (level !== undefined) changes[setting] = level;
  } else if (action === 'thinking' && args.length === 3) {
    changes[setting] = value;
  } else if (action === 'reset' && args.length <= 3 && [undefined, 'model', 'thinking'].includes(value)) {
    if (value !== 'thinking') changes.model = null;
    if (value !== 'model') changes[setting] = null;
  } else {
    throw new Error(modelUsage);
  }
  for (const role of selected) {
    const config = options[role.name] ?? {};
    for (const [key, next] of Object.entries(changes)) {
      if (next === null) delete config[key];
      else if (overrides[role.name]?.[key] !== undefined) {
        throw new Error(role.name + '.' + key + ' 由 .nonllis/agents.json 指定，未更改偏好');
      } else config[key] = next;
    }
    if (action === 'reset' && !value) delete config.auto;
    for (const [key, v] of Object.entries(policy)) {
      if (overrides[role.name]?.auto?.[key] !== undefined) throw new Error(key + ' 由项目指定');
      config.auto ??= {};
      if (key === 'maxThinking' && v === 'inherit') delete config.auto[key];
      else config.auto[key] = v;
      if (!Object.keys(config.auto).length) delete config.auto;
    }
    if (Object.keys(config).length) options[role.name] = config;
    else delete options[role.name];
  }
  validate(options, roles);
}

// 偏好和角色内容必须一起更新，发生写入错误时逆序恢复已写入的文件。
export function applyChanges(changes) {
  const done = [];
  try {
    for (const file of changes) {
      apply(file);
      done.push(file);
    }
  } catch (error) {
    for (const file of done.reverse()) {
      try {
        apply({ path: file.path, before: file.after, after: file.before });
      } catch (rollbackError) {
        console.error('未能还原', file.path, rollbackError.message);
      }
    }
    throw error;
  }
}

function settings(bundle, codex, project, user) {
  const path = join(codex, 'acp-delegate.json');
  const before = readFile(path);
  const options = preferences(path, before, bundle.roles);
  const local = join(user, 'acp-delegate.json');
  const defaults = project ? preferences(local, readFile(local), bundle.roles) : {};
  const overrides = {};
  if (project) {
    checkDirectories(project, ['.nonllis']);
    for (const [name, { model, thinking, auto }] of Object.entries(bundle.readProjectModels(project, 'codex'))) {
      overrides[name] = auto ? { auto } : {};
      if (model !== undefined) overrides[name].model = model;
      if (thinking !== undefined) overrides[name].model_reasoning_effort = thinking;
    }
    validate(overrides, bundle.roles);
  }
  const layers = [
    ['本机', defaults],
    [project ? '项目偏好' : '本机', options],
    ['.nonllis/agents.json', overrides],
  ];
  function effective(report = false, files) {
    const result = {};
    if (report) {
      console.log(project ? '项目偏好' : '本机偏好', path);
      if (project) console.log('项目配置', join(project, '.nonllis/agents.json'), '本机回退', local);
      console.log('角色\t模型\t思考等级\t模型来源 / 等级来源');
    }
    for (const [index, { name }] of bundle.roles.entries()) {
      const config = result[name] = {};
      const origin = {};
      for (const [source, layer] of layers) {
        for (const [key, value] of Object.entries(layer[name] ?? {})) {
          if (key === 'auto') {
            config.auto = { ...config.auto, ...value };
            for (const field of Object.keys(value)) origin[field] = source;
            continue;
          }
          config[key] = value;
          origin[key] = source;
        }
      }
      if (report) {
        const warn = files && files[index].action !== '一致' ? '\t[与安装文件不一致]' : '';
        console.log([name, config.model ?? '继承', config.model_reasoning_effort ?? '继承',
          (origin.model ?? '宿主') + ' / ' + (origin.model_reasoning_effort ?? '宿主')].join('\t') + policyText(config) +
          (config.auto ? ' 策略来源=' + (origin.strategy ?? '默认') + ' 上限来源=' + (origin.maxThinking ?? '未设') : '') + warn);
      }
    }
    if (report) console.log('仅校验配置格式，未验证在线模型和思考等级的可用性。');
    return result;
  }
  return { path, before, options, overrides, effective };
}

function submodel(bundle, roles, state, args, dryRun) {
  const { path, before, options, overrides, effective } = state;
  const files = roleFiles(bundle, roles, effective(), false);
  if (!args.length || (args.length === 1 && args[0] === 'list')) return effective(true, files);
  const drift = files.find(file => file.before !== file.after);
  if (drift) throw new Error('角色缺失、手改或偏好尚未同步，请先检查并运行 install：' + drift.path);
  const original = JSON.stringify(options);
  changeOptions(bundle.roles, options, overrides, args);
  const resolved = effective(true);
  for (const role of bundle.roles) policyText(resolved[role.name]);
  if (dryRun) return console.log('预览完成，未写入文件。');
  if (JSON.stringify(options) === original) return console.log('无需变更。');
  const changes = files.map(({ path, before }, index) => {
    const role = bundle.roles[index];
    const after = stamped(path, render(role, bundle.conduct, resolved[role.name]));
    return { path, before, after };
  }).filter(file => file.before !== file.after);
  // 重置后即使下层值相同，也必须持久化偏好删除。
  changes.push({ path, before, after: JSON.stringify(options, null, 2) + '\n' });
  applyChanges(changes);
  console.log('已更新偏好和 ' + (changes.length - 1) + ' 个角色。请新开 Codex 会话。');
}

function roleFiles(bundle, roles, options, remove) {
  return bundle.roles.map((role, index) => {
    if (!remove && options[role.name]?.model === 'auto' && /^model = "auto"$/m.test(roles[index].before ?? '')) {
      throw new Error(role.name + ' 的旧模型 ID auto 与自动选择同名，请先确认并迁移旧偏好');
    }
    return plan(roles[index], render(role, bundle.conduct, options[role.name]), remove);
  });
}

// CLI 固定使用用户层，不能从当前目录推断项目。预览会调整内存中的偏好，
// 所以每次使用新对象，并在确认时比较打开菜单前的文件内容。
export function codexModels(bundle, home) {
  function snapshot() {
    checkDirectories(home, ['.', 'agents']);
    const roles = bundle.roles.map(role => target(join(home, 'agents', 'acp_' + role.name + '.toml')));
    return { roles, state: settings(bundle, home, null, home) };
  }
  const initial = snapshot();
  return {
    levels: efforts,
    current: Object.fromEntries(Object.entries(initial.state.effective()).map(([name, config]) => [name, config.model])),
    list() { submodel(bundle, initial.roles, initial.state, [], false); },
    change(args, dryRun) {
      const { roles, state } = snapshot();
      if (state.before !== initial.state.before || roles.some((role, i) => role.before !== initial.roles[i].before)) {
        throw new Error('全局偏好或角色已改变，请重新运行 nonllis submodel codex');
      }
      submodel(bundle, roles, state, args, dryRun);
    },
  };
}

function main(bundle, scope) {
  const { values, positionals, tokens } = parseArgs({
    tokens: true,
    allowPositionals: true,
    options: { strategy: { type: 'string' }, 'max-thinking': { type: 'string' }, project: { type: 'string' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  const command = scope ? 'submodel' : positionals.shift();
  for (const key of ['strategy', 'max-thinking']) {
    if (values[key] !== undefined) {
      if (tokens.filter(t => t.kind === 'option' && t.name === key).length > 1) throw new Error(modelUsage);
      if (command !== 'submodel' || !['set', 'thinking'].includes(positionals[0])) throw new Error(modelUsage);
      positionals.push('--' + key, values[key]);
    }
  }
  if (values.help || (!command && !scope) || (command === 'submodel' && positionals.length === 1 && positionals[0] === 'help')) return console.log(command === 'submodel' ? modelUsage : usage);
  if (command !== 'submodel' && (positionals.length || !['install', 'update', 'check', 'uninstall'].includes(command))) {
    throw new Error(usage);
  }
  if (values.project === '') throw new Error('请指定项目目录');
  if (scope && values.project !== undefined) throw new Error('Skill 脚本的作用域由安装位置决定');
  const project = scope === 'project' ? fileURLToPath(new URL('../../../../', import.meta.url))
    : values.project === undefined ? null : resolve(values.project);
  if (project && !lstatSync(resolve(project), { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('项目目录不存在或为链接 ' + project);
  }
  const user = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'));
  const codex = project ? join(project, '.codex') : user;
  const base = project || homedir();
  const skills = join(base, '.agents', 'skills');
  if (project && (canonical(project) === canonical(homedir()) || canonical(codex) === canonical(user))) {
    throw new Error('项目与用户安装路径重叠，拒绝跨作用域操作 ' + project);
  }
  checkDirectories(codex, ['.', 'agents']);
  const roles = bundle.roles.map(role => target(join(codex, 'agents', 'acp_' + role.name + '.toml')));
  if (command === 'submodel') {
    return submodel(bundle, roles, settings(bundle, codex, project, user), positionals, values['dry-run']);
  }
  checkDirectories(base, ['.agents', '.agents/skills']);
  checkDirectories(skills, ['acp-delegate', 'submodel', 'submodel/scripts']);
  const entries = [['acp-delegate', bundle.skill], ['submodel', bundle.submodel]].map(([name, body]) =>
    ({ name, body, file: target(join(skills, name, 'SKILL.md')) }));
  const helper = target(join(skills, 'submodel', 'scripts', 'submodel.mjs'));
  if (command === 'update') {
    const targets = [...roles, ...entries.map(entry => entry.file), helper];
    const legacy = targets.find(file => file.owner === 'legacy');
    if (legacy) throw new Error('检测到旧版 codex-acp-delegate 文件 ' + legacy.path + '，请在同一作用域显式运行 install 迁移。');
    if (!targets.some(file => file.owner === 'nonllis')) {
      return console.log('当前作用域没有 nonllis 托管文件，跳过更新。');
    }
  }
  const remove = command === 'uninstall';
  const options = remove ? {} : settings(bundle, codex, project, user).effective(true);
  const files = roleFiles(bundle, roles, options, remove);
  for (const { name, body, file } of entries) {
    const other = join(user, 'skills', name, 'SKILL.md');
    if (!remove && lstatSync(other, { throwIfNoEntry: false })) {
      throw new Error('Codex 用户目录存在同名 Skill，请先移走重复入口 ' + other);
    }
    const reuse = !remove && project && reuseUserSkill(name);
    if (command === 'update' && reuse && file.owner === 'nonllis') {
      throw new Error('保留项目重复入口 ' + file.path + '，请显式运行 install --project <目录> 同步短名。');
    }
    files.push(plan(file, body, remove, reuse));
  }
  files.push(plan(helper, standalone(bundle, project ? 'project' : 'user'), remove));
  if (project && !remove) console.log('项目模型命令（直接调用本项目脚本）', 'node', JSON.stringify(helper.path), 'list');
  for (const file of files) console.log(file.action, file.path);
  if (files.some(f => f.action.startsWith('迁移'))) {
    console.log('install 将接管校验通过的 codex-acp-delegate 文件并保留偏好。回退时在同一作用域先运行新版 uninstall，再用旧版 install。');
  }
  if (files.some(f => f.action === '保留旧版')) console.log('旧版文件未接管，请用 codex-acp-delegate uninstall 移除。');
  if (files.some(f => f.action === '冲突')) throw new Error('检测到同名文件或手动修改，未执行任何变更。请先移走冲突文件。');
  const changes = files.filter(f => f.before !== f.after);
  if (command === 'check') {
    if (changes.length) process.exitCode = 1;
    return;
  }
  if (values['dry-run']) return console.log('预览完成，未写入文件。');
  if (!changes.length) return console.log('无需变更。');
  applyChanges(changes);
  console.log('已变更 ' + changes.length + ' 个文件，请新开 Codex 会话。');
  if (!project) console.log('若另有项目级安装，请对相关项目重新执行 install --project <目录> 同步短名入口与模型。');
}

export function run(bundle, scope) {
  try {
    main(bundle, scope);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
