"use strict";

// <define:NONLLIS_LINE_KEYS>
var define_NONLLIS_LINE_KEYS_default = ["NONLLIS_LINE"];

// codex/hook-entry.ts
var import_node_fs12 = require("node:fs");

// extensions/nonllis/runtime.ts
var import_node_fs10 = require("node:fs");
var import_node_path9 = require("node:path");

// extensions/nonllis/context.ts
var import_node_fs8 = require("node:fs");
var import_node_path7 = require("node:path");

// extensions/nonllis/provision.ts
var import_node_fs2 = require("node:fs");
var import_node_path = require("node:path");

// extensions/nonllis/atomic.ts
var import_node_fs = require("node:fs");
function writeFileAtomic(file, content) {
  const tmp = `${file}.tmp-${process.pid}`;
  (0, import_node_fs.writeFileSync)(tmp, content, "utf8");
  (0, import_node_fs.renameSync)(tmp, file);
}

// extensions/nonllis/provision.ts
var WORKTREES_SUBDIR = "worktrees";
function worktreeStateFile(repoRoot, task) {
  return (0, import_node_path.join)(repoRoot, ".nonllis", "RUNTIME", WORKTREES_SUBDIR, `${task}.json`);
}
function readWorktreeState(repoRoot, task) {
  const file = worktreeStateFile(repoRoot, task);
  let raw;
  try {
    raw = (0, import_node_fs2.readFileSync)(file, "utf8");
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const obj = parsed;
  if (typeof obj.task !== "string" || typeof obj.path !== "string" || typeof obj.branch !== "string") {
    return null;
  }
  const state = {
    task: obj.task,
    slug: typeof obj.slug === "string" ? obj.slug : "",
    path: obj.path,
    branch: obj.branch
  };
  if (typeof obj.slot === "number" && Number.isInteger(obj.slot)) {
    state.slot = obj.slot;
  }
  if (typeof obj.ports === "object" && obj.ports !== null && !Array.isArray(obj.ports)) {
    const ports = {};
    for (const [name, value] of Object.entries(obj.ports)) {
      if (typeof value === "number") {
        ports[name] = value;
      }
    }
    if (Object.keys(ports).length > 0) {
      state.ports = ports;
    }
  }
  if (typeof obj.project === "string" && obj.project !== "") {
    state.project = obj.project;
  }
  if (Array.isArray(obj.env)) {
    state.env = obj.env.filter((item) => typeof item === "string");
  }
  return state;
}
function safeRelativePath(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "" || (0, import_node_path.isAbsolute)(trimmed) || trimmed.includes("\\")) {
    return null;
  }
  if (/[\u0000-\u001f]/.test(trimmed)) {
    return null;
  }
  if (trimmed.split("/").some((part) => part === "..")) {
    return null;
  }
  return trimmed;
}

// extensions/nonllis/spec-routing.ts
var import_node_fs3 = require("node:fs");
var import_node_path2 = require("node:path");
var GIT_TIMEOUT_MS = 3e3;
var SPEC_LIST_LIMIT = 6;
function parseFrontMatter(text) {
  if (!text.startsWith("---\n")) {
    return null;
  }
  const end = text.indexOf("\n---\n", 4);
  if (end === -1) {
    return null;
  }
  const result = {};
  let currentList = null;
  for (const line of text.slice(4, end).split("\n")) {
    const listItem = /^\s+-\s+(.*)$/.exec(line);
    if (listItem !== null && currentList !== null) {
      currentList.push(listItem[1].trim());
      continue;
    }
    const scalar = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (scalar !== null) {
      const [, key, value] = scalar;
      if (value === "") {
        currentList = [];
        result[key] = currentList;
      } else {
        currentList = null;
        result[key] = value.trim();
      }
    }
  }
  return result;
}
function listMarkdownFiles(dir, prefix = "") {
  let entries;
  try {
    entries = (0, import_node_fs3.readdirSync)(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...listMarkdownFiles((0, import_node_path2.join)(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      out.push(rel);
    }
  }
  return out;
}
function inSpecLayer(file, line) {
  if (line === void 0) {
    return true;
  }
  if (file.startsWith("lines/")) {
    return typeof line === "string" && (file === `lines/${line}` || file.startsWith(`lines/${line}/`));
  }
  return true;
}
function loadSpecMetas(specRoot, line) {
  const metas = [];
  for (const file of listMarkdownFiles(specRoot)) {
    if (file === "index.md" || !inSpecLayer(file, line)) {
      continue;
    }
    let text;
    try {
      text = (0, import_node_fs3.readFileSync)((0, import_node_path2.join)(specRoot, file), "utf8");
    } catch {
      continue;
    }
    const meta = parseFrontMatter(text);
    const appliesTo = meta?.["applies-to"];
    const readWhen = meta?.["read-when"];
    if (!Array.isArray(appliesTo) || appliesTo.length === 0 || typeof readWhen !== "string") {
      continue;
    }
    metas.push({ file, appliesTo: appliesTo.map(String), readWhen });
  }
  return metas;
}
function globToRegExp(entry) {
  if (!entry.includes("*")) {
    return null;
  }
  let pattern = "";
  for (let i = 0; i < entry.length; i += 1) {
    if (entry[i] === "*") {
      if (entry[i + 1] === "*") {
        if (entry[i + 2] === "/") {
          pattern += "(?:[^/]+/)*";
          i += 2;
        } else {
          pattern += ".*";
          i += 1;
        }
      } else {
        pattern += "[^/]*";
      }
    } else {
      pattern += entry[i].replace(/[^A-Za-z0-9/_-]/g, (ch) => `\\${ch}`);
    }
  }
  return new RegExp(`^${pattern}$`);
}
function appliesToMatches(entry, changedPath) {
  if (entry === changedPath || changedPath.startsWith(`${entry}/`)) {
    return true;
  }
  const glob = globToRegExp(entry);
  return glob !== null && glob.test(changedPath);
}
function parsePorcelainPaths(stdout) {
  const out = [];
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") {
      continue;
    }
    const raw = line.slice(3);
    let path = raw.includes(" -> ") ? raw.split(" -> ").pop() : raw;
    path = path.replace(/^"|"$/g, "");
    path = path.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    out.push(path);
  }
  return out;
}
async function query(exec, cwd, args) {
  try {
    const result = await exec("git", args, { cwd, timeout: GIT_TIMEOUT_MS });
    return result.code === 0 ? result.stdout : null;
  } catch {
    return null;
  }
}
async function resolveBase(exec, codeRoot, candidates) {
  const wanted = [...new Set(candidates.filter((c) => c !== ""))];
  if (wanted.length === 0) {
    return null;
  }
  const patterns = wanted.flatMap((c) => [`refs/heads/${c}`, `refs/remotes/${c}`]);
  const out = await query(exec, codeRoot, ["for-each-ref", "--format=%(refname)", "--", ...patterns]);
  if (out === null) {
    return null;
  }
  const present = new Set(out.split("\n").map((l) => l.trim()).filter((l) => l !== ""));
  for (const candidate of wanted) {
    if (present.has(`refs/heads/${candidate}`) || present.has(`refs/remotes/${candidate}`)) {
      return candidate;
    }
  }
  return null;
}
async function collectChangedFiles(exec, inputs) {
  const paths = /* @__PURE__ */ new Set();
  const roots = [];
  for (const input of inputs) {
    const prefix = input.prefix ?? "";
    const push = (rel) => {
      const clean = rel.replace(/^\.\//, "");
      if (clean === "") {
        return;
      }
      paths.add(clean);
      if (prefix !== "") {
        paths.add(`${prefix}/${clean}`);
      }
    };
    const status = await query(exec, input.root, ["status", "--porcelain", "--untracked-files=all"]);
    const statusPaths = status === null ? [] : parsePorcelainPaths(status);
    for (const path of statusPaths) {
      push(path);
    }
    const base = await resolveBase(exec, input.root, input.bases);
    let diffPaths = [];
    if (base !== null) {
      const diff = await query(exec, input.root, ["diff", "--name-only", `${base}...HEAD`]);
      diffPaths = diff === null ? [] : diff.split("\n").map((line) => line.trim()).filter((line) => line !== "");
      for (const path of diffPaths) {
        push(path);
      }
    }
    roots.push({ root: input.root, base, status: statusPaths.length, diff: diffPaths.length });
  }
  return { paths: [...paths].sort(), roots };
}
function routeSpecs(metas, changed) {
  const hit = /* @__PURE__ */ new Set();
  for (const meta of metas) {
    if (changed.some((path) => meta.appliesTo.some((entry) => appliesToMatches(entry, path)))) {
      hit.add(meta.file.split("\\").join("/"));
    }
  }
  return [...hit].sort();
}
function formatSpecList(files, limit = SPEC_LIST_LIMIT) {
  if (files.length === 0) {
    return null;
  }
  const shown = files.slice(0, limit);
  const more = files.length - shown.length;
  return more > 0 ? `${shown.join(", ")}, +${more} more` : shown.join(", ");
}

// extensions/nonllis/pointers.ts
var import_node_fs6 = require("node:fs");
var import_node_path5 = require("node:path");

// extensions/nonllis/task-name.ts
function isValidTaskName(name) {
  return name.trim() !== "" && !/[/\\\0]/.test(name) && name !== "." && name !== "..";
}

// extensions/nonllis/workspace.ts
var import_node_fs5 = require("node:fs");
var import_node_path4 = require("node:path");

// extensions/nonllis/git.ts
var GIT_TIMEOUT_MS2 = 3e3;
async function query2(exec, dir, args) {
  try {
    const result = await exec("git", args, { cwd: dir, timeout: GIT_TIMEOUT_MS2 });
    if (result.code !== 0) {
      return null;
    }
    return result.stdout;
  } catch {
    return null;
  }
}
async function branch(exec, dir) {
  const out = await query2(exec, dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (out === null) {
    return null;
  }
  const name = out.trim();
  return name === "" ? null : name;
}
async function dirtyCount(exec, dir) {
  const out = await query2(exec, dir, ["status", "--porcelain"]);
  if (out === null) {
    return null;
  }
  return out.split("\n").filter((line) => line.trim() !== "").length;
}

// extensions/nonllis/repos-config.ts
var import_node_fs4 = require("node:fs");
var import_node_path3 = require("node:path");
var REPOS_CONFIG_FILE = ".nonllis/repos.json";
function isInside(parent, child) {
  const rel = (0, import_node_path3.relative)(parent, child);
  return rel === "" || !rel.startsWith("..") && !(0, import_node_path3.isAbsolute)(rel);
}
function canonicalRoot(disciplineRoot) {
  try {
    return (0, import_node_fs4.realpathSync)(disciplineRoot);
  } catch {
    return (0, import_node_path3.resolve)(disciplineRoot);
  }
}
function isNonEmptyRelative(value) {
  return typeof value === "string" && value.trim() !== "" && !(0, import_node_path3.isAbsolute)(value) && !value.includes("\\");
}
function validateReposConfig(raw, disciplineRoot) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "repos.json must be a JSON object" };
  }
  const obj = raw;
  if (!Array.isArray(obj.repos) || obj.repos.length === 0) {
    return { ok: false, error: 'repos.json: "repos" must be a non-empty array' };
  }
  const rootValue = obj.root === void 0 ? "." : obj.root;
  if (!isNonEmptyRelative(rootValue)) {
    return { ok: false, error: 'repos.json: "root" must be a non-empty relative path' };
  }
  const root = rootValue;
  const base = canonicalRoot(disciplineRoot);
  if (!isInside(base, (0, import_node_path3.resolve)(base, root))) {
    return { ok: false, error: 'repos.json: "root" must resolve inside the discipline root' };
  }
  const declaredIds = /* @__PURE__ */ new Set();
  const repos = [];
  for (let i = 0; i < obj.repos.length; i++) {
    const item = obj.repos[i];
    const row = typeof item === "object" && item !== null && !Array.isArray(item) ? item : {};
    const id = row.id;
    if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) {
      return { ok: false, error: `repos.json: repos[${i}].id must match ^[a-z0-9-]+$` };
    }
    if (declaredIds.has(id)) {
      return { ok: false, error: `repos.json: duplicate repo id "${id}"` };
    }
    declaredIds.add(id);
    const path = row.path;
    if (!isNonEmptyRelative(path) || !isInside(base, (0, import_node_path3.resolve)(base, root, path))) {
      return { ok: false, error: `repos.json: repos[${i}].path must resolve inside the discipline root` };
    }
    const label = typeof row.label === "string" ? row.label : id;
    repos.push({ id, path, label });
  }
  let lines;
  if (obj.lines !== void 0) {
    if (typeof obj.lines !== "object" || obj.lines === null || Array.isArray(obj.lines)) {
      return { ok: false, error: 'repos.json: "lines" must be an object' };
    }
    const linesObj = obj.lines;
    if (!isNonEmptyRelative(linesObj.dir)) {
      return { ok: false, error: 'repos.json: "lines.dir" must be a non-empty relative path' };
    }
    if (!isInside(base, (0, import_node_path3.resolve)(base, linesObj.dir))) {
      return { ok: false, error: 'repos.json: "lines.dir" must resolve inside the discipline root' };
    }
    const dir = (0, import_node_path3.relative)(base, (0, import_node_path3.resolve)(base, linesObj.dir)).split("\\").join("/");
    const env = typeof linesObj.env === "string" ? linesObj.env : void 0;
    if (!Array.isArray(linesObj.repos) || linesObj.repos.length === 0) {
      return { ok: false, error: 'repos.json: "lines.repos" must be a non-empty array' };
    }
    const linesRepos = [];
    for (let i = 0; i < linesObj.repos.length; i++) {
      const item = linesObj.repos[i];
      const row = typeof item === "object" && item !== null && !Array.isArray(item) ? item : {};
      const id = row.id;
      if (typeof id !== "string" || !declaredIds.has(id)) {
        return { ok: false, error: `repos.json: lines.repos[${i}].id "${String(id)}" is not declared in repos` };
      }
      const path = row.path;
      if (!isNonEmptyRelative(path)) {
        return { ok: false, error: `repos.json: lines.repos[${i}].path must be a non-empty relative path` };
      }
      const linesBase = (0, import_node_path3.resolve)(base, linesObj.dir, "x");
      if (!isInside(linesBase, (0, import_node_path3.resolve)(base, linesObj.dir, "x", path))) {
        return { ok: false, error: `repos.json: lines.repos[${i}].path must resolve inside the line directory` };
      }
      linesRepos.push({ id, path });
    }
    lines = { dir, ...env !== void 0 ? { env } : {}, repos: linesRepos };
  }
  return { ok: true, config: { root, repos, ...lines !== void 0 ? { lines } : {} } };
}
function loadReposConfig(disciplineRoot) {
  const file = (0, import_node_path3.join)(disciplineRoot, REPOS_CONFIG_FILE);
  let text;
  try {
    text = (0, import_node_fs4.readFileSync)(file, "utf8");
  } catch {
    return {
      ok: false,
      missing: true,
      error: `no .nonllis/repos.json in ${disciplineRoot} (single-repo mode)`
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      missing: false,
      error: `repos.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    };
  }
  try {
    const validated = validateReposConfig(parsed, disciplineRoot);
    if (!validated.ok) {
      return { ok: false, missing: false, error: validated.error };
    }
    return { ok: true, config: validated.config, file };
  } catch (error) {
    return {
      ok: false,
      missing: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

// extensions/nonllis/workspace.ts
var GIT_TIMEOUT_MS3 = 3e3;
function parseWorktreeList(stdout) {
  const entries = [];
  let current = null;
  const flush = () => {
    if (current !== null && current.path !== "") {
      entries.push(current);
    }
    current = null;
  };
  for (const raw of stdout.split("\n")) {
    const line = raw.trim();
    if (line === "") {
      flush();
      continue;
    }
    const space = line.indexOf(" ");
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? "" : line.slice(space + 1);
    if (key === "worktree") {
      flush();
      current = { path: value, head: null, branch: null, detached: false, bare: false };
      continue;
    }
    if (current === null) {
      continue;
    }
    if (key === "HEAD") {
      current.head = value;
    } else if (key === "branch") {
      current.branch = value.replace(/^refs\/heads\//, "");
    } else if (key === "detached") {
      current.detached = true;
    } else if (key === "bare") {
      current.bare = true;
    }
  }
  flush();
  return { main: entries.length > 0 ? entries[0].path : null, entries };
}
function sanitizeSessionKey(id) {
  if (id === null || id === void 0) {
    return "default";
  }
  const cleaned = id.trim().replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
  return cleaned === "" || cleaned === "." || cleaned === ".." ? "default" : cleaned;
}
function canonicalPath(path) {
  try {
    return (0, import_node_fs5.realpathSync)(path);
  } catch {
    return (0, import_node_path4.resolve)(path);
  }
}
function fallbackWorkspace(checkoutRoot, sessionKey2 = "default") {
  const root = canonicalPath(checkoutRoot);
  return { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: sanitizeSessionKey(sessionKey2) };
}
function isDirectory(path) {
  try {
    return (0, import_node_fs5.statSync)(path).isDirectory();
  } catch {
    return false;
  }
}
var LINE_NAME_RE = /^[A-Za-z0-9._-]+$/;
function isValidLineName(name) {
  return LINE_NAME_RE.test(name) && name !== "." && name !== ".." && name !== ".git";
}
function resolveLine(disciplineRoot, cwd, lines, env) {
  if (lines === void 0) {
    return { line: null, source: "none" };
  }
  const rootCanonical = canonicalPath(disciplineRoot);
  const linesRoot = (0, import_node_path4.resolve)(rootCanonical, lines.dir);
  const envName = lines.env;
  if (envName !== void 0) {
    const value = env[envName];
    if (typeof value === "string" && value.trim() !== "") {
      const name2 = value.trim();
      if (isValidLineName(name2) && isDirectory((0, import_node_path4.resolve)(linesRoot, name2))) {
        return { line: name2, source: "env" };
      }
      return {
        line: null,
        source: "none",
        warning: `${envName}=${value} is not a line directory under ${lines.dir}/`
      };
    }
  }
  const cwdCanonical = canonicalPath(cwd);
  const rel = (0, import_node_path4.relative)(rootCanonical, cwdCanonical);
  if (rel === "" || rel === ".." || rel.startsWith("../")) {
    return { line: null, source: "none" };
  }
  const parts = rel.split(/[\\/]/);
  const dirParts = lines.dir.split(/[\\/]/).filter((p) => p !== "" && p !== ".");
  if (parts.length < dirParts.length + 1) {
    return { line: null, source: "none" };
  }
  const matchesDir = dirParts.every((part, i) => parts[i] === part);
  if (!matchesDir) {
    return { line: null, source: "none" };
  }
  const name = parts[dirParts.length];
  if (!isValidLineName(name)) {
    return { line: null, source: "none" };
  }
  const lineDir = (0, import_node_path4.resolve)(linesRoot, name);
  if (!isDirectory(lineDir)) {
    return { line: null, source: "none" };
  }
  return { line: name, source: "cwd" };
}
function repoViewsFor(disciplineRoot, config, line) {
  const rootCanonical = canonicalPath(disciplineRoot);
  return config.repos.map((repo) => {
    const mainRoot = canonicalPath((0, import_node_path4.resolve)(rootCanonical, config.root, repo.path));
    const rel = relativeCheckout(rootCanonical, mainRoot);
    const manifestPath = relativeCheckout(rootCanonical, mainRoot);
    if (line === null || config.lines === void 0) {
      return { id: repo.id, label: repo.label, path: manifestPath, root: mainRoot, rel, fallback: false };
    }
    const lineRepo = config.lines.repos.find((item) => item.id === repo.id);
    if (lineRepo === void 0) {
      return { id: repo.id, label: repo.label, path: manifestPath, root: mainRoot, rel, fallback: false };
    }
    const lineRootRaw = (0, import_node_path4.resolve)(rootCanonical, config.lines.dir, line, lineRepo.path);
    if (!isDirectory(lineRootRaw)) {
      return { id: repo.id, label: repo.label, path: manifestPath, root: mainRoot, rel, fallback: true };
    }
    const lineRoot = canonicalPath(lineRootRaw);
    return {
      id: repo.id,
      label: repo.label,
      path: manifestPath,
      root: lineRoot,
      rel: relativeCheckout(rootCanonical, lineRoot),
      fallback: false
    };
  });
}
async function resolvePolyWorkspace(exec, disciplineRoot, cwd, sessionKey2, env) {
  const base = await resolveWorkspace(exec, disciplineRoot, sessionKey2);
  const cwdCanonical = canonicalPath(cwd);
  try {
    const result = loadReposConfig(disciplineRoot);
    if (!result.ok) {
      if (result.missing) {
        return { ...base, cwd: cwdCanonical };
      }
      return { ...base, cwd: cwdCanonical, configError: result.error };
    }
    const { line, source, warning } = resolveLine(
      disciplineRoot,
      cwdCanonical,
      result.config.lines,
      env
    );
    const repos = repoViewsFor(disciplineRoot, result.config, line);
    return {
      ...base,
      cwd: cwdCanonical,
      line,
      lineSource: source,
      repos,
      // env 指错线不是 manifest 坏了：告警单独放 lineWarning，注入层只在 state 段首行出提示。
      ...warning !== void 0 ? { lineWarning: warning } : {}
    };
  } catch {
    return { ...base, cwd: cwdCanonical };
  }
}
async function resolveWorkspace(exec, checkoutRoot, sessionKey2) {
  const key = sanitizeSessionKey(sessionKey2);
  const checkout = canonicalPath(checkoutRoot);
  let stdout = null;
  try {
    const result = await exec("git", ["worktree", "list", "--porcelain"], {
      cwd: checkout,
      timeout: GIT_TIMEOUT_MS3
    });
    if (result.code === 0) {
      stdout = result.stdout;
    }
  } catch {
    stdout = null;
  }
  if (stdout === null) {
    return fallbackWorkspace(checkout, key);
  }
  const parsed = parseWorktreeList(stdout);
  if (parsed.main === null || !isDirectory(parsed.main)) {
    return fallbackWorkspace(checkout, key);
  }
  if (parsed.entries[0].bare) {
    return fallbackWorkspace(checkout, key);
  }
  const main2 = canonicalPath(parsed.main);
  if (main2 === checkout) {
    return { checkoutRoot: checkout, repoRoot: checkout, isWorktree: false, sessionKey: key };
  }
  const isLinked = parsed.entries.slice(1).some((entry) => canonicalPath(entry.path) === checkout);
  if (!isLinked) {
    return fallbackWorkspace(checkout, key);
  }
  return { checkoutRoot: checkout, repoRoot: main2, isWorktree: true, sessionKey: key };
}
function relativeCheckout(repoRoot, checkoutRoot) {
  const rel = (0, import_node_path4.relative)(repoRoot, checkoutRoot);
  return rel === "" ? "." : rel.split("\\").join("/");
}
function checkoutRelPath(ws) {
  return relativeCheckout(ws.repoRoot, ws.checkoutRoot);
}
function repoName(ws) {
  return (0, import_node_path4.basename)(ws.repoRoot);
}

// extensions/nonllis/pointers.ts
var RUNTIME_DIR = ".nonllis/RUNTIME";
var SESSIONS_SUBDIR = "sessions";
var ACTIVE_FILE = "active-task";
var CODEX_SESSION_KEY_RE = /^cx-[0-9a-f]{64}$/;
function isCodexSessionKey(key) {
  return CODEX_SESSION_KEY_RE.test(key);
}
function sessionFile(repoRoot, sessionKey2) {
  return (0, import_node_path5.join)(repoRoot, RUNTIME_DIR, SESSIONS_SUBDIR, `${sessionKey2}.json`);
}
function legacyFile(root) {
  return (0, import_node_path5.join)(root, RUNTIME_DIR, ACTIVE_FILE);
}
function readLegacyPointer(root) {
  try {
    const raw = (0, import_node_fs6.readFileSync)(legacyFile(root), "utf8").trim();
    return raw === "" ? null : raw;
  } catch {
    return null;
  }
}
function writeLegacyPointer(root, task) {
  const file = legacyFile(root);
  if (task === null) {
    (0, import_node_fs6.rmSync)(file, { force: true });
    return;
  }
  (0, import_node_fs6.mkdirSync)((0, import_node_path5.join)(root, RUNTIME_DIR), { recursive: true });
  writeFileAtomic(file, task);
}
function safeCheckout(value) {
  if (typeof value !== "string" || value === "" || value === ".") {
    return ".";
  }
  if ((0, import_node_path5.isAbsolute)(value) || value.includes("\\")) {
    return ".";
  }
  return value;
}
function readSessionPointer(repoRoot, sessionKey2) {
  let raw;
  try {
    raw = (0, import_node_fs6.readFileSync)(sessionFile(repoRoot, sessionKey2), "utf8");
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const obj = parsed;
  const tombstone = obj.task === null;
  if (!tombstone && (typeof obj.task !== "string" || !isValidTaskName(obj.task))) {
    return null;
  }
  const line = typeof obj.line === "string" || obj.line === null ? obj.line : null;
  const cwd = typeof obj.cwd === "string" && obj.cwd !== "" && !(0, import_node_path5.isAbsolute)(obj.cwd) && !obj.cwd.includes("\\") ? obj.cwd : null;
  return {
    task: tombstone ? null : obj.task,
    checkout: safeCheckout(obj.checkout),
    branch: typeof obj.branch === "string" ? obj.branch : null,
    updated_at: typeof obj.updated_at === "string" ? obj.updated_at : "",
    line,
    cwd
  };
}
function mirrorInheritable(ws, task) {
  const holders = readAllPointers(ws.repoRoot).filter(
    (entry) => entry.key !== ws.sessionKey && entry.pointer.task === task
  );
  if (holders.length === 0) {
    return true;
  }
  return !isCodexSessionKey(ws.sessionKey) && !holders.some((entry) => isCodexSessionKey(entry.key));
}
function readOwnPointer(ws) {
  const session = readSessionPointer(ws.repoRoot, ws.sessionKey);
  if (session !== null) {
    return { task: session.task, source: "session", checkout: session.checkout, line: session.line ?? null };
  }
  const mirror = readLegacyPointer(ws.repoRoot);
  if (mirror !== null) {
    if (!mirrorInheritable(ws, mirror)) {
      return null;
    }
    return { task: mirror, source: "legacy", checkout: null, line: null };
  }
  if (ws.isWorktree) {
    const local = readLegacyPointer(ws.checkoutRoot);
    if (local !== null) {
      if (!mirrorInheritable(ws, local)) {
        return null;
      }
      return { task: local, source: "legacy-checkout", checkout: ".", line: null };
    }
  }
  return null;
}
function clearOwnPointer(ws, expectTask) {
  const tombstone = {
    task: null,
    checkout: checkoutRelPath(ws),
    branch: null,
    updated_at: (/* @__PURE__ */ new Date()).toISOString(),
    // 墓碑带线（polyrepo）：即使 task 清空，会话仍记得自己属于哪条线。
    ...ws.line !== void 0 ? { line: ws.line ?? null } : {}
  };
  (0, import_node_fs6.mkdirSync)((0, import_node_path5.join)(ws.repoRoot, RUNTIME_DIR, SESSIONS_SUBDIR), { recursive: true });
  writeFileAtomic(sessionFile(ws.repoRoot, ws.sessionKey), `${JSON.stringify(tombstone, null, 2)}
`);
  const roots = ws.isWorktree ? [ws.repoRoot, ws.checkoutRoot] : [ws.repoRoot];
  for (const root of roots) {
    const current = readLegacyPointer(root);
    if (current === null) {
      continue;
    }
    if (expectTask === null || current === expectTask) {
      writeLegacyPointer(root, null);
    }
  }
}
function readAllPointers(repoRoot) {
  const dir = (0, import_node_path5.join)(repoRoot, RUNTIME_DIR, SESSIONS_SUBDIR);
  let names;
  try {
    names = (0, import_node_fs6.readdirSync)(dir).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const out = [];
  for (const name of names.sort()) {
    const key = name.slice(0, -".json".length);
    const pointer = readSessionPointer(repoRoot, key);
    if (pointer !== null && pointer.task !== null) {
      out.push({ key, pointer });
    }
  }
  return out;
}

// extensions/nonllis/tasks.ts
var import_node_fs7 = require("node:fs");
var import_node_path6 = require("node:path");

// extensions/nonllis/commit-plan.ts
var MAX_PLANNED_COMMITS = 10;
function isValidCommitCount(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_PLANNED_COMMITS;
}
function shapeFor(commits) {
  return ["work", ...Array.from({ length: Math.max(0, commits - 1) }, () => "extra")];
}
function parseCommitPlan(value) {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const commits = value.commits;
  if (!isValidCommitCount(commits)) {
    return null;
  }
  const rawShape = value.shape;
  const shape = Array.isArray(rawShape) && rawShape.every((item) => typeof item === "string") ? rawShape : shapeFor(commits);
  return { commits, shape };
}

// extensions/nonllis/tier.ts
function isTier(value) {
  return value === "trivial" || value === "normal" || value === "large";
}

// extensions/nonllis/tasks.ts
var NONLLIS_DIR = ".nonllis";
var TASKS_DIR = `${NONLLIS_DIR}/tasks`;
var KNOWN_TASK_KEYS = /* @__PURE__ */ new Set([
  "name",
  "title",
  "status",
  "created_at",
  "completed_at",
  "branch",
  "parent",
  "notes",
  "line",
  "tier",
  "tier_base",
  "commit_plan"
]);
function readTaskJson(file) {
  let raw;
  try {
    raw = (0, import_node_fs7.readFileSync)(file, "utf8");
  } catch {
    return { ok: false, problem: `cannot read ${file}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, problem: `invalid JSON in ${file}` };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, problem: `${file} is not a JSON object` };
  }
  const obj = parsed;
  const status = obj.status;
  if (status !== "planning" && status !== "in_progress" && status !== "completed") {
    return { ok: false, problem: `${file}: unknown status ${JSON.stringify(status)}` };
  }
  const extra = {};
  let hasExtra = false;
  for (const key of Object.keys(obj)) {
    if (KNOWN_TASK_KEYS.has(key)) {
      continue;
    }
    Object.defineProperty(extra, key, { value: obj[key], enumerable: true, writable: true, configurable: true });
    hasExtra = true;
  }
  return {
    ok: true,
    task: {
      name: typeof obj.name === "string" ? obj.name : "",
      title: typeof obj.title === "string" ? obj.title : "",
      status,
      created_at: typeof obj.created_at === "string" ? obj.created_at : "",
      completed_at: typeof obj.completed_at === "string" ? obj.completed_at : null,
      branch: typeof obj.branch === "string" ? obj.branch : null,
      parent: typeof obj.parent === "string" ? obj.parent : null,
      notes: typeof obj.notes === "string" ? obj.notes : "",
      // 只有字符串才算有效线名；旧 task.json 没这个字段 → undefined。
      line: typeof obj.line === "string" ? obj.line : void 0,
      // 档位字段：非法值（手改错字 / 未来枚举变更）一律视为缺失 → 读取方等价 normal，
      // 不把看不懂的字符串当档位用。
      tier: isTier(obj.tier) ? obj.tier : void 0,
      tier_base: isTier(obj.tier_base) ? obj.tier_base : void 0,
      // 提交计划：非法值（笔数不是 1..10 的整数）视为缺失 → 归档不做核对，不报错。
      commit_plan: parseCommitPlan(obj.commit_plan) ?? void 0,
      ...hasExtra ? { extra } : {}
    }
  };
}
function readActiveTask(ws, { readOnly = false } = {}) {
  const own = readOwnPointer(ws);
  if (own === null || own.task === null) {
    return null;
  }
  if (!isValidTaskName(own.task)) {
    if (!readOnly) clearOwnPointer(ws, own.task);
    return { name: own.task, stale: true, source: own.source, dir: null, checkout: own.checkout, line: null };
  }
  if (ws.line !== void 0 && own.source === "session") {
    const fallback = ws.line && own.line && isValidLineName(own.line) && ws.line !== own.line && !taskDirsFor(ws, own.task).some((dir) => (0, import_node_fs7.existsSync)(dir)) && (0, import_node_fs7.existsSync)((0, import_node_path6.join)(ws.checkoutRoot, TASKS_DIR, "lines", own.line, own.task));
    const target = resolveTaskTarget(fallback ? { ...ws, line: own.line } : ws, own.task);
    if (!target.ok) {
      return { name: own.task, stale: true, conflict: target.error, source: own.source, dir: null, checkout: own.checkout, line: own.line };
    }
  }
  const candidates = taskRootsFor(ws).map((candidate) => ({
    dir: (0, import_node_path6.join)(candidate.root, own.task),
    line: candidate.line
  }));
  if (typeof own.line === "string" && isValidLineName(own.line) && own.line !== ws.line) {
    candidates.push({
      dir: (0, import_node_path6.join)(ws.checkoutRoot, TASKS_DIR, "lines", own.line, own.task),
      line: own.line
    });
  }
  if (own.checkout !== null && own.checkout !== "." && own.checkout !== checkoutRelPath(ws)) {
    candidates.push({ dir: taskDir((0, import_node_path6.join)(ws.repoRoot, own.checkout), own.task), line: null });
  }
  const mainDir = taskDir(ws.repoRoot, own.task);
  if (!candidates.some((item) => item.dir === mainDir)) {
    candidates.push({ dir: mainDir, line: null });
  }
  const hit = candidates.find((item) => (0, import_node_fs7.existsSync)(item.dir)) ?? null;
  if (hit === null) {
    const sharedElsewhere = own.source !== "session" && readAllPointers(ws.repoRoot).some((entry) => entry.pointer.task === own.task);
    if (!readOnly && !sharedElsewhere) {
      clearOwnPointer(ws, own.task);
    }
    return { name: own.task, stale: true, sharedElsewhere, source: own.source, dir: null, checkout: own.checkout, line: null };
  }
  return { name: own.task, stale: false, source: own.source, dir: hit.dir, checkout: own.checkout, line: hit.line };
}
function taskDir(root, name) {
  return (0, import_node_path6.join)(root, TASKS_DIR, name);
}
function taskRootsFor(ws) {
  const tasksRel = "tasks";
  const tasksRoot = (0, import_node_path6.join)(ws.checkoutRoot, TASKS_DIR);
  if (typeof ws.line === "string") {
    return [
      { root: (0, import_node_path6.join)(tasksRoot, "lines", ws.line), rel: `${tasksRel}/lines/${ws.line}`, line: ws.line },
      { root: tasksRoot, rel: tasksRel, line: null }
    ];
  }
  if (ws.line === null) {
    return [{ root: tasksRoot, rel: tasksRel, line: null }, ...unboundLineRoots(tasksRoot, tasksRel)];
  }
  return [{ root: tasksRoot, rel: tasksRel, line: null }];
}
function unboundLineRoots(tasksRoot, tasksRel) {
  let entries;
  try {
    entries = (0, import_node_fs7.readdirSync)((0, import_node_path6.join)(tasksRoot, "lines"), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((entry) => entry.isDirectory() && isValidLineName(entry.name)).map((entry) => entry.name).sort().map((name) => ({ root: (0, import_node_path6.join)(tasksRoot, "lines", name), rel: `${tasksRel}/lines/${name}`, line: name }));
}
function taskDirsFor(ws, name) {
  return taskRootsFor(ws).map((candidate) => (0, import_node_path6.join)(candidate.root, name));
}
function stripUnreadableTag(rel) {
  return rel.replace(/ \(task\.json unreadable\)$/, "");
}
function findTaskDir(ws, name) {
  const found = [];
  for (const candidate of taskRootsFor(ws)) {
    const dir = (0, import_node_path6.join)(candidate.root, name);
    if (!(0, import_node_fs7.existsSync)(dir)) {
      continue;
    }
    const read = readTaskJson((0, import_node_path6.join)(dir, "task.json"));
    found.push({
      dir,
      rel: `${candidate.rel}/${name}${read.ok ? "" : " (task.json unreadable)"}`,
      unreadable: !read.ok
    });
  }
  if (found.length === 0) {
    return null;
  }
  if (found.length > 1) {
    return { conflict: found.map((item) => item.rel) };
  }
  const hit = found[0];
  return hit.unreadable ? { dir: hit.dir, rel: hit.rel, unreadable: true } : { dir: hit.dir, rel: hit.rel };
}
function resolveTaskTarget(ws, name, includeArchive = false) {
  if (!isValidTaskName(name)) return { ok: false, error: "invalid task name" };
  const found = findTaskDir(ws, name);
  if (found && "conflict" in found) {
    return { ok: false, error: duplicateTaskError(name, found.conflict.map(stripUnreadableTag)) };
  }
  let dir = found?.dir ?? null;
  if (dir === null && includeArchive) {
    const archive = (0, import_node_path6.join)(ws.checkoutRoot, TASKS_DIR, "archive");
    if ((0, import_node_fs7.existsSync)(archive)) {
      try {
        for (const month of (0, import_node_fs7.readdirSync)(archive).sort().reverse()) {
          const candidate = (0, import_node_path6.join)(archive, month, name);
          if ((0, import_node_fs7.existsSync)(candidate)) {
            dir = candidate;
            break;
          }
        }
      } catch {
        return { ok: false, error: `Cannot read task archive: ${archive}` };
      }
    }
  }
  const archived = dir !== null && !found;
  if (ws.line === void 0) return { ok: true, dir, archived, line: null };
  const pointer = readSessionPointer(ws.repoRoot, ws.sessionKey);
  const owned = pointer?.task === name ? pointer : null;
  const read = dir ? readTaskJson((0, import_node_path6.join)(dir, "task.json")) : null;
  const recorded = read?.ok ? read.task.line : void 0;
  const directoryLine = dir ? taskDirectoryLine(ws, dir) : null;
  const line = directoryLine ?? recorded ?? null;
  const lines = [ws.line, owned?.line, directoryLine, recorded].filter((value) => value != null);
  if (lines.some((value) => !isValidLineName(value)) || new Set(lines).size > 1) {
    return { ok: false, error: `Customer line mismatch for ${name}. Check the session, pointer, task directory and task.json.` };
  }
  if (owned && !owned.line && ws.line && hasOtherTaskDirectory(ws, name, dir)) {
    return { ok: false, error: `Ambiguous legacy pointer for ${name}. Resolve its line before proceeding.` };
  }
  return { ok: true, dir, archived, line };
}
function hasOtherTaskDirectory(ws, name, dir) {
  return taskRootsFor({ ...ws, line: null }).some(({ root }) => {
    const candidate = (0, import_node_path6.join)(root, name);
    return candidate !== dir && (0, import_node_fs7.existsSync)(candidate);
  });
}
function taskDirectoryLine(ws, dir) {
  const parts = (0, import_node_path6.relative)((0, import_node_path6.join)(ws.checkoutRoot, TASKS_DIR, "lines"), dir).split(import_node_path6.sep);
  return parts.length === 2 && isValidLineName(parts[0]) ? parts[0] : null;
}
function duplicateTaskError(name, conflict) {
  return `task ${name} exists in both ${conflict[0]} and ${conflict[1]}; remove or rename one`;
}

// extensions/nonllis/context.ts
var ARTIFACT_NAMES = ["prd.md", "design.md", "research"];
var SPEC_INDEX = ".nonllis/spec/index.md";
var WORKSPACE_DIR = ".nonllis/workspace/non";
var NO_JOURNAL = "(no journal yet)";
var N_A = "n/a";
function isDirectory2(path) {
  try {
    return (0, import_node_fs8.statSync)(path).isDirectory();
  } catch {
    return false;
  }
}
function buildWarning(lines) {
  return ["[nonllis-warning]", ...lines].join("\n");
}
function safeWorktreePath(value) {
  return safeRelativePath(value);
}
function buildCodeRootLine(ws, taskDirPath, taskCheckoutRel, worktreePath) {
  if (taskDirPath === null) {
    return null;
  }
  if (ws.repos !== void 0) {
    if (worktreePath === null) {
      return null;
    }
    const roots = ws.repos.map((repo) => `${repo.id}=${(0, import_node_path7.resolve)(ws.checkoutRoot, worktreePath, repo.path)}`);
    return `Code root: ${roots.join(", ")}`;
  }
  if (taskCheckoutRel === null) {
    return null;
  }
  return `Code root: ${(0, import_node_path7.join)(ws.repoRoot, taskCheckoutRel)}`;
}
function buildWorktreeEnvLine(env) {
  const parts = [];
  if (env.slot !== void 0) {
    parts.push(`slot=${env.slot}`);
  }
  if (env.ports !== void 0 && Object.keys(env.ports).length > 0) {
    parts.push(`ports=${Object.entries(env.ports).map(([name, port]) => `${name}:${port}`).join(",")}`);
  }
  if (env.project !== void 0 && env.project !== "") {
    parts.push(`project=${env.project}`);
  }
  if (env.env !== void 0 && env.env.length > 0) {
    parts.push(`env=${env.env.join(",")}`);
  }
  return parts.length === 0 ? null : `Worktree env: ${parts.join(" ")}`;
}
function buildStateSection(input) {
  const { ws, workflow } = input;
  if (ws.configError !== void 0) {
    return buildWarning([
      `repos.json is invalid: ${ws.configError}`,
      "Fix or remove .nonllis/repos.json \u2014 until then nonllis runs in single-repo mode."
    ]);
  }
  const active = readActiveTask(ws, { readOnly: input.readOnly });
  if (active?.conflict) return buildWarning([active.conflict]);
  const staleCleared = active !== null && active.stale ? active.name : null;
  const staleShared = active !== null && active.stale && active.sharedElsewhere === true;
  let status;
  let taskName = null;
  let taskTitle = null;
  let taskDirPath = null;
  let taskTier;
  let taskWorktreePath = null;
  if (active === null || active.stale || active.dir === null) {
    status = "no_task";
  } else {
    const read = readTaskJson((0, import_node_path7.join)(active.dir, "task.json"));
    if (!read.ok) {
      return buildWarning([
        `Active task ${active.name} is broken: ${read.problem}`,
        `Fix or remove .nonllis/tasks/${active.name}/task.json`
      ]);
    }
    status = read.task.status;
    taskName = read.task.name;
    taskTitle = read.task.title;
    taskDirPath = active.dir;
    taskTier = read.task.tier;
    taskWorktreePath = safeWorktreePath(read.task.extra?.worktree_path);
  }
  const artifacts = [];
  if (taskName !== null && taskDirPath !== null) {
    for (const artifactName of ARTIFACT_NAMES) {
      if ((0, import_node_fs8.existsSync)((0, import_node_path7.join)(taskDirPath, artifactName))) {
        artifacts.push(artifactName);
      }
    }
  }
  const taskCheckoutRel = taskDirPath === null || taskDirPath.startsWith(ws.checkoutRoot + import_node_path7.sep) ? null : relativeCheckout(ws.repoRoot, (0, import_node_path7.dirname)((0, import_node_path7.dirname)((0, import_node_path7.dirname)(taskDirPath))));
  let taskWhere;
  if (ws.repos !== void 0) {
    const inRepo = taskDirPath === null ? void 0 : ws.repos.find(
      (repo) => taskDirPath === repo.root || taskDirPath.startsWith(repo.root + import_node_path7.sep)
    );
    taskWhere = inRepo === void 0 ? null : ` (in ${inRepo.id})`;
  } else {
    taskWhere = taskCheckoutRel === null ? null : taskCheckoutRel === "." ? " (in the main checkout)" : ` (in worktree ${taskCheckoutRel})`;
  }
  const block = workflow.blocks.get(status);
  const nextLine = block === void 0 ? `[missing workflow-state:${status} block in ${workflow.file}]` : firstNonEmptyLine(block) ?? "(empty workflow-state block)";
  const lines = [];
  if (ws.lineWarning !== void 0) {
    lines.push(`Line ignored: ${ws.lineWarning}`);
  }
  if (staleCleared !== null) {
    lines.push(
      input.readOnly ? `Stale pointer ignored: ${staleCleared} (read-only snapshot)` : staleShared ? `Stale pointer ignored: ${staleCleared} (its task directory lives in another checkout)` : `Stale pointer cleared: ${staleCleared}`
    );
  }
  lines.push(`Status: ${status}`);
  if (ws.line === null && taskName !== null && active !== null && typeof active.line === "string") {
    lines.push(`Line: ${active.line} (from active task)`);
  }
  if (taskName !== null && taskTitle !== null) {
    lines.push(`Task: ${taskName} (${taskTitle})${taskWhere ?? ""}`);
  }
  const codeRootLine = buildCodeRootLine(ws, taskDirPath, taskCheckoutRel, taskWorktreePath);
  if (codeRootLine !== null) {
    lines.push(codeRootLine);
  }
  if (input.worktreeEnv !== void 0) {
    const envLine = buildWorktreeEnvLine(input.worktreeEnv);
    if (envLine !== null) {
      lines.push(envLine);
    }
  }
  if (taskTier !== void 0) {
    lines.push(`Tier: ${taskTier}`);
  }
  if (input.specsToRead !== void 0 && input.specsToRead.length > 0) {
    lines.push(`Specs to read: ${formatSpecList(input.specsToRead)}`);
  }
  const others = buildOthersLine(ws, taskName);
  if (others !== null) {
    lines.push(others);
  }
  if (artifacts.length > 0) {
    lines.push(`Artifacts: ${artifacts.join(", ")}`);
  }
  lines.push(`Next: ${nextLine}`);
  lines.push("");
  if (block !== void 0) {
    lines.push(block.trim());
    lines.push("");
  }
  if (workflow.local !== null) {
    lines.push(workflow.local.trim());
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}
function buildOthersLine(ws, ownTask) {
  const rows = [];
  const seen = /* @__PURE__ */ new Set();
  for (const entry of readAllPointers(ws.repoRoot)) {
    if (entry.key === ws.sessionKey || entry.pointer.task === ownTask || seen.has(entry.pointer.task)) {
      continue;
    }
    const dir = taskDir((0, import_node_path7.join)(ws.repoRoot, entry.pointer.checkout), entry.pointer.task);
    const read = readTaskJson((0, import_node_path7.join)(dir, "task.json"));
    if (!read.ok) {
      continue;
    }
    seen.add(entry.pointer.task);
    rows.push({
      task: entry.pointer.task,
      status: read.task.status,
      checkout: entry.pointer.checkout,
      line: typeof read.task.line === "string" ? read.task.line : null
    });
  }
  if (rows.length === 0) {
    return null;
  }
  rows.sort((a, b) => a.task.localeCompare(b.task));
  const shown = rows.slice(0, 3).map((row) => {
    const checkout = row.checkout === "." ? "main" : row.checkout;
    const lineTag = row.line !== null ? `, ${row.line}` : "";
    return `${row.task} (${row.status}, ${checkout}${lineTag})`;
  });
  if (rows.length > 3) {
    shown.push(`+${rows.length - 3} more`);
  }
  return `Others: ${shown.join(", ")}`;
}
function firstNonEmptyLine(text) {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed !== "") {
      return trimmed;
    }
  }
  return null;
}
function formatJournalLine(info) {
  if (info === null) return NO_JOURNAL;
  return `${info.file} (${info.lines} lines, ${info.sessions} sessions)`;
}
function formatLine(ws, opts) {
  if (ws.line !== void 0 && ws.line !== null) {
    const source = ws.lineSource === "env" && opts?.linesEnv !== void 0 ? `from ${opts.linesEnv}` : "from cwd";
    return `Line: ${ws.line} (${source})`;
  }
  const tail = opts?.linesEnv !== void 0 ? `; set ${opts.linesEnv} to pin one` : "";
  return `Line: (none \u2014 all lines' tasks are operable; starting one adopts its line${tail})`;
}
function formatRepoLine(repo, info) {
  const detached = info.detached === true || info.branch === "HEAD";
  const branch2 = detached ? "detached" : info.branch ?? N_A;
  const dirty = info.dirty ?? N_A;
  const fallback = repo.fallback ? " (main checkout fallback)" : "";
  return `Repo ${repo.id}: ${branch2} | dirty: ${dirty} paths${fallback}`;
}
function specLayersLine(ws) {
  if (ws.line === void 0 || ws.line === null) return null;
  const specRoot = (0, import_node_path7.join)(ws.checkoutRoot, ".nonllis", "spec");
  const lineDir = (0, import_node_path7.join)(specRoot, "lines", ws.line);
  if (!isDirectory2(lineDir)) return null;
  const shared = (0, import_node_path7.join)(specRoot, "shared");
  const layers = isDirectory2(shared) ? [".nonllis/spec/shared/**", `.nonllis/spec/lines/${ws.line}/**`] : [`.nonllis/spec/lines/${ws.line}/**`];
  return `Spec layers: ${layers.join(" \u2192 ")}`;
}
function buildStartupSection(ws, gitInfo, journalInfo, workflow, opts) {
  const source = workflow.source === "project" ? ".nonllis/workflow.md" : "package default";
  const checkout = ws.isWorktree ? `${checkoutRelPath(ws)} (worktree of ${repoName(ws)})` : "main";
  const poly = ws.repos !== void 0 && gitInfo !== null && "repos" in gitInfo;
  const lines = [`Checkout: ${checkout}`];
  if (ws.repos !== void 0 && gitInfo !== null && "repos" in gitInfo) {
    lines.push(formatLine(ws, opts));
    const infoById = new Map(gitInfo.repos.map((r) => [r.id, r]));
    for (const repo of ws.repos) {
      const info = infoById.get(repo.id) ?? { branch: null, dirty: null };
      lines.push(formatRepoLine(repo, info));
    }
  } else {
    const single = gitInfo !== null && "repos" in gitInfo ? null : gitInfo;
    lines.push(`Branch: ${single?.branch ?? N_A} | dirty: ${single?.dirty ?? N_A} paths`);
  }
  lines.push(`Journal: ${formatJournalLine(journalInfo)}`);
  lines.push(`Spec index: ${SPEC_INDEX}`);
  if (poly) {
    const specLayers = specLayersLine(ws);
    if (specLayers !== null) lines.push(specLayers);
  }
  lines.push(`Workflow: ${source}`);
  return lines.join("\n");
}
function readJournalInfo(root) {
  const dir = (0, import_node_path7.join)(root, WORKSPACE_DIR);
  let entries;
  try {
    entries = (0, import_node_fs8.readdirSync)(dir);
  } catch {
    return null;
  }
  let best = null;
  for (const name of entries) {
    const m = /^journal-(\d+)\.md$/.exec(name);
    if (m === null) continue;
    const n = Number(m[1]);
    if (best === null || n > best.n) best = { file: name, n };
  }
  if (best === null) return null;
  try {
    const text = (0, import_node_fs8.readFileSync)((0, import_node_path7.join)(dir, best.file), "utf8");
    return {
      file: `${WORKSPACE_DIR}/${best.file}`,
      // 行数与 wc -l 语义一致：以换行符个数计（尾随换行不额外算一行）
      lines: text.split("\n").length - (text.endsWith("\n") ? 1 : 0),
      sessions: (text.match(/^## Session \d+/gm) ?? []).length
    };
  } catch {
    return null;
  }
}

// extensions/nonllis/workflow.ts
var import_node_fs9 = require("node:fs");
var import_node_path8 = require("node:path");
var STATUS_NAME = "[A-Za-z0-9_-]+";
function parseWorkflowBlocks(text) {
  const blocks = /* @__PURE__ */ new Map();
  const pattern = new RegExp(
    `\\[workflow-state:(${STATUS_NAME})\\]([\\s\\S]*?)\\[/workflow-state:\\1\\]`,
    "g"
  );
  for (const match of text.matchAll(pattern)) {
    const status = match[1];
    if (!blocks.has(status)) {
      blocks.set(status, match[2]);
    }
  }
  return blocks;
}
function resolveWorkflow(root, packageRoot, statuses) {
  const projectFile = (0, import_node_path8.join)(root, ".nonllis", "workflow.md");
  const packageFile = (0, import_node_path8.join)(packageRoot, "workflow.md");
  let source;
  let file;
  let text;
  if ((0, import_node_fs9.existsSync)(projectFile)) {
    source = "project";
    file = projectFile;
    text = (0, import_node_fs9.readFileSync)(projectFile, "utf8");
  } else {
    source = "package";
    file = packageFile;
    text = (0, import_node_fs9.existsSync)(packageFile) ? (0, import_node_fs9.readFileSync)(packageFile, "utf8") : "";
  }
  const localFile = (0, import_node_path8.join)(root, ".nonllis", "workflow.local.md");
  const local = (0, import_node_fs9.existsSync)(localFile) ? (0, import_node_fs9.readFileSync)(localFile, "utf8") : null;
  const blocks = parseWorkflowBlocks(text);
  const missing = statuses.filter((status) => !blocks.has(status));
  return { source, file, blocks, local, missing };
}

// extensions/nonllis/runtime.ts
var WORKFLOW_STATUSES = ["no_task", "planning", "in_progress"];
function findRoot(dir) {
  let current = (0, import_node_path9.resolve)(dir);
  for (; ; ) {
    if (isDirectory3((0, import_node_path9.join)(current, ".nonllis"))) {
      return current;
    }
    const parent = (0, import_node_path9.dirname)(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}
function isDirectory3(path) {
  try {
    return (0, import_node_fs10.statSync)(path).isDirectory();
  } catch {
    return false;
  }
}
async function collectInjectionExtras(ws, exec, options = {}) {
  const active = readActiveTask(ws, options);
  if (active === null || active.stale || active.dir === null) {
    return {};
  }
  const out = {};
  const state = readWorktreeState(ws.repoRoot, active.name);
  const read = readTaskJson((0, import_node_path9.join)(active.dir, "task.json"));
  const task = read.ok ? read.task : null;
  if (state !== null && state.task === active.name && (ws.repos === void 0 || state.path === safeRelativePath(task?.extra?.worktree_path))) {
    out.worktreeEnv = {
      ...state.slot !== void 0 ? { slot: state.slot } : {},
      ...state.ports !== void 0 ? { ports: state.ports } : {},
      ...state.project !== void 0 ? { project: state.project } : {},
      ...state.env !== void 0 ? { env: state.env } : {}
    };
  }
  const inputs = [];
  const bases = (id) => {
    const extras = task?.extra ?? {};
    const perRepo = extras.worktree_bases;
    const base = perRepo !== null && typeof perRepo === "object" && id !== void 0 ? perRepo[id] : void 0;
    return [typeof base === "string" ? base : "", typeof extras.base_branch === "string" ? extras.base_branch : "", "main", "master"];
  };
  if (ws.repos !== void 0) {
    const worktreePath = safeRelativePath(task?.extra?.worktree_path);
    for (const repo of ws.repos) {
      const root = worktreePath !== null ? (0, import_node_path9.resolve)(ws.checkoutRoot, worktreePath, repo.path) : repo.root;
      if ((0, import_node_fs10.existsSync)(root)) {
        inputs.push({ root, prefix: repo.path, bases: bases(repo.id) });
      }
    }
    inputs.push({ root: ws.checkoutRoot, bases: bases() });
  } else {
    const taskCheckout = active.checkout !== null ? (0, import_node_path9.resolve)(ws.repoRoot, active.checkout) : ws.checkoutRoot;
    inputs.push({ root: (0, import_node_fs10.existsSync)(taskCheckout) ? taskCheckout : ws.checkoutRoot, bases: bases() });
  }
  const specRoot = (0, import_node_path9.join)(ws.repos !== void 0 ? ws.checkoutRoot : inputs[0].root, ".nonllis", "spec");
  const metas = loadSpecMetas(specRoot, ws.repos !== void 0 ? ws.line : void 0);
  if (metas.length === 0) {
    return out;
  }
  const changes = await collectChangedFiles(exec, inputs);
  const routed = routeSpecs(metas, changes.paths);
  if (routed.length > 0) {
    out.specsToRead = routed.map((file) => `.nonllis/spec/${file}`);
  }
  return out;
}
async function renderState(ws, exec, packageRoot, options = {}) {
  const workflow = resolveWorkflow(ws.checkoutRoot, packageRoot, WORKFLOW_STATUSES);
  const extras = await collectInjectionExtras(ws, exec, options);
  return buildStateSection({ ws, workflow, ...extras, ...options });
}
async function renderStartup(ws, exec, packageRoot) {
  const root = ws.checkoutRoot;
  const workflow = resolveWorkflow(root, packageRoot, WORKFLOW_STATUSES);
  const journalInfo = readJournalInfo(ws.repoRoot);
  const configResult = ws.repos !== void 0 ? loadReposConfig(root) : null;
  if (ws.repos !== void 0 && configResult !== null && configResult.ok) {
    const repos = await Promise.all(
      ws.repos.map(async (r) => {
        const [b, d] = await Promise.all([branch(exec, r.root), dirtyCount(exec, r.root)]);
        return { id: r.id, branch: b, dirty: d, ...b === "HEAD" ? { detached: true } : {} };
      })
    );
    const lines = configResult.config.lines;
    const opts = lines === void 0 ? void 0 : { linesDir: lines.dir, ...lines.env !== void 0 ? { linesEnv: lines.env } : {} };
    return buildStartupSection(ws, { repos }, journalInfo, workflow, opts);
  }
  const [branchName, dirty] = await Promise.all([branch(exec, root), dirtyCount(exec, root)]);
  return buildStartupSection(ws, { branch: branchName, dirty }, journalInfo, workflow);
}

// codex/session.ts
var import_node_child_process = require("node:child_process");
var import_node_crypto = require("node:crypto");
var import_node_fs11 = require("node:fs");
var import_node_os = require("node:os");
var import_node_path10 = require("node:path");

// extensions/nonllis/init.ts
var BLOCK_START = "<!-- NONLLIS:START -->";
var BLOCK_END = "<!-- NONLLIS:END -->";
var BLOCK_CONTENT = [
  BLOCK_START,
  "## nonllis",
  "- Workflow: `.nonllis/workflow.md` if present, else package default; see /nonllis-status.",
  "- Specs: `.nonllis/spec/index.md` \u2014 read before coding.",
  "- Tasks: `.nonllis/tasks/<name>/` \u2014 create via nonllis_task before modifying files.",
  "- Journal: `.nonllis/workspace/non/journal-*.md`.",
  BLOCK_END
].join("\n");

// codex/session.ts
var lineKeys = typeof define_NONLLIS_LINE_KEYS_default === "undefined" ? ["NONLLIS_LINE"] : define_NONLLIS_LINE_KEYS_default;
function requireLineKey(name) {
  if (name && !lineKeys.includes(name)) {
    throw new Error("Custom lines.env is not configured. Rebuild the plugin with that variable name and reinstall.");
  }
}
function checkPointer(ws) {
  const pointer = readOwnPointer(ws);
  if (!pointer?.task) return;
  const target = resolveTaskTarget(ws, pointer.task);
  if (!target.ok) throw new Error(`Ambiguous task: ${target.error}`);
}
function host(packageRoot) {
  const home = process.env.CODEX_HOME || (0, import_node_path10.join)((0, import_node_os.homedir)(), ".codex");
  const dataDir = (0, import_node_path10.join)(home, "plugins", "data", "nonllis-nonllis-local", "turns");
  return { cwd: process.cwd(), packageRoot, dataDir, env: process.env };
}
function sessionKey(id) {
  if (typeof id !== "string" || !id.trim()) throw new Error("Missing Codex session_id");
  return `cx-${(0, import_node_crypto.createHash)("sha256").update(id).digest("hex")}`;
}
function turnId(id) {
  if (typeof id !== "string" || !id.trim()) throw new Error("Missing Codex turn_id");
  return id;
}
function makeExec(cwd) {
  return (command, args, options) => new Promise((done) => {
    (0, import_node_child_process.execFile)(command, args, {
      ...options,
      cwd: options?.cwd ?? cwd,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024
    }, (error, stdout, stderr) => done({
      code: error ? typeof error.code === "number" ? error.code : 1 : 0,
      stdout,
      stderr: stderr || error?.message || "",
      killed: error?.killed || options?.signal?.aborted
    }));
  });
}
async function bind(cwd, key, env) {
  if (typeof cwd !== "string" || !(0, import_node_path10.isAbsolute)(cwd)) throw new Error("Missing absolute Codex cwd");
  const dir = (0, import_node_fs11.realpathSync)(cwd);
  const exec = makeExec(dir);
  const root = findRoot(dir);
  const lineEnv = Object.fromEntries(lineKeys.map((name) => [name, env[name]]));
  const lineFingerprint = (0, import_node_crypto.createHash)("sha256").update(JSON.stringify(lineEnv)).digest("hex");
  const ws = root ? await resolvePolyWorkspace(exec, root, dir, key, lineEnv) : null;
  if (ws?.configError) throw new Error(`Invalid repos.json: ${ws.configError}`);
  if (ws?.lineWarning) throw new Error(ws.lineWarning);
  if (ws?.repos) {
    const config = loadReposConfig(ws.checkoutRoot);
    if (!config.ok) throw new Error(config.error);
    requireLineKey(config.config.lines?.env);
    checkPointer(ws);
  }
  return { cwd: dir, exec, ws, lineFingerprint };
}
function snapshot({ turn }, { cwd, ws, lineFingerprint }) {
  return JSON.stringify({ turn, cwd, root: ws?.checkoutRoot, repo: ws?.repoRoot, line: ws?.line, lineFingerprint });
}
function recordTurn(dir, turn, binding) {
  (0, import_node_fs11.mkdirSync)(dir, { recursive: true, mode: 448 });
  writeFileAtomic((0, import_node_path10.join)(dir, `${turn.key}.json`), snapshot(turn, binding));
}

// codex/hooks.ts
var latest = "Current nonllis snapshot. Supersedes all earlier task state, including inherited or resumed history.";
var mapping = "Map /nonllis-* references to $nonllis:nonllis-* skills. Use Codex agents for host-specific delegation. Keep lifecycle tools in the main thread. If required independent review is unavailable, report it as pending.";
function bounded(text) {
  const trimmed = text.replace(/^Others: .{600,}$/gm, (line) => `${line.slice(0, 580)}\u2026 (see nonllis_task list)`);
  if (trimmed.length <= 1e4) return trimmed;
  return `${trimmed.slice(0, 8500)}
[nonllis-warning] Long snapshot. Read the full workflow and project overrides before acting.
${trimmed.slice(-1200)}`;
}
async function runHook(event, host2) {
  try {
    const name = event.hook_event_name;
    if (name !== "SessionStart" && name !== "UserPromptSubmit") return {};
    const key = sessionKey(event.session_id);
    const bound = await bind(event.cwd, key, host2.env);
    const { ws, exec } = bound;
    if (name === "UserPromptSubmit") {
      recordTurn(host2.dataDir, { key, turn: turnId(event.turn_id) }, bound);
    }
    if (!ws) return {};
    const parts = [];
    if (name === "SessionStart") parts.push(await renderStartup(ws, exec, host2.packageRoot));
    if (name === "UserPromptSubmit" || event.source === "compact") {
      parts.push(latest, await renderState(ws, exec, host2.packageRoot, { readOnly: true }), mapping);
    }
    return { hookSpecificOutput: { hookEventName: name, additionalContext: bounded(parts.join("\n")) } };
  } catch (error) {
    const systemMessage = `nonllis: ${error instanceof Error ? error.message : String(error)}`;
    return { systemMessage, hookSpecificOutput: {
      hookEventName: event.hook_event_name,
      additionalContext: `${latest} [nonllis-warning] Cannot verify this workspace. Resolve the warning before editing.`
    } };
  }
}

// codex/hook-entry.ts
async function main() {
  return runHook(JSON.parse((0, import_node_fs12.readFileSync)(0, "utf8")), host(__dirname));
}
main().catch((error) => ({ systemMessage: `nonllis: ${error.message}` })).then((output) => process.stdout.write(JSON.stringify(output)));
