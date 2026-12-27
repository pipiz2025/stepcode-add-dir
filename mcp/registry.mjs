// 按工作区保存「附加目录」注册表的零依赖持久化模块。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REGISTRY_VERSION = 1;
const REGISTRY_DIR = path.join(".stepcode", "add-dir");
const REGISTRY_NAME = "registry.json";

export class RegistryError extends Error {}

export function registryFilePath() {
  const override = process.env.ADD_DIR_REGISTRY?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), REGISTRY_DIR, REGISTRY_NAME);
}

// 解析并规范化目录：必须存在且是目录，返回真实绝对路径。
export function canonicalDir(input) {
  if (typeof input !== "string" || input.trim() === "") {
    throw new RegistryError("directory path must be a non-empty string");
  }
  const resolved = path.resolve(expandHome(input.trim()));
  let real;
  try {
    real = fs.realpathSync.native(resolved);
  } catch {
    throw new RegistryError(`directory does not exist: ${resolved}`);
  }
  if (!fs.statSync(real).isDirectory()) {
    throw new RegistryError(`path is not a directory: ${real}`);
  }
  return real;
}

function expandHome(value) {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

export function pathKey(value) {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

// 读取注册表。文件损坏时返回 error 而非覆盖，避免静默丢数据。
export function readRegistry() {
  const file = registryFilePath();
  if (!fs.existsSync(file)) {
    return { file, doc: emptyDoc(), error: null };
  }
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    return { file, doc: normalizeDoc(parsed), error: null };
  } catch (error) {
    return {
      file,
      doc: emptyDoc(),
      error: `registry file is unreadable or invalid JSON (${file}): ${error.message}`,
    };
  }
}

// 原子写入注册表。
export function writeRegistry(doc) {
  const file = registryFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const pending = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(pending, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  fs.renameSync(pending, file);
  return file;
}

function emptyDoc() {
  return { version: REGISTRY_VERSION, workspaces: {} };
}

function normalizeDoc(parsed) {
  const doc = emptyDoc();
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return doc;
  const workspaces = parsed.workspaces;
  if (!workspaces || typeof workspaces !== "object") return doc;
  for (const [key, entry] of Object.entries(workspaces)) {
    if (!entry || typeof entry !== "object") continue;
    const dirs = Array.isArray(entry.dirs) ? entry.dirs : [];
    doc.workspaces[key] = {
      workspace: typeof entry.workspace === "string" ? entry.workspace : key,
      dirs: dirs
        .filter((item) => item && typeof item.path === "string" && item.path.trim() !== "")
        .map((item) => ({
          path: item.path,
          label: typeof item.label === "string" && item.label.trim() ? item.label : path.basename(item.path),
          addedAt: typeof item.addedAt === "string" ? item.addedAt : "",
        })),
    };
  }
  return doc;
}

// 根据参数推断当前工作区：显式参数 > 环境变量 > 唯一已登记工作区。
export function resolveWorkspace(doc, args) {
  const explicit = args?.workspace;
  if (typeof explicit === "string" && explicit.trim() !== "") {
    const dir = canonicalDir(explicit);
    return { key: pathKey(dir), workspace: dir };
  }
  const fromEnv = process.env.ADD_DIR_WORKSPACE?.trim();
  if (fromEnv) {
    const dir = canonicalDir(fromEnv);
    return { key: pathKey(dir), workspace: dir };
  }
  const keys = Object.keys(doc.workspaces);
  if (keys.length === 1) {
    return { key: keys[0], workspace: doc.workspaces[keys[0]].workspace };
  }
  const known = keys.map((key) => doc.workspaces[key].workspace).join("; ");
  throw new RegistryError(
    keys.length === 0
      ? 'workspace is not set; pass "workspace" with the session\'s Current working directory (shown in the system prompt)'
      : `workspace is ambiguous; pass "workspace" (the session's Current working directory). Known workspaces: ${known}`,
  );
}

export function getWorkspaceEntry(doc, ws) {
  return doc.workspaces[ws.key] ?? { workspace: ws.workspace, dirs: [] };
}

export function setWorkspaceEntry(doc, ws, entry) {
  if (entry.dirs.length === 0) delete doc.workspaces[ws.key];
  else doc.workspaces[ws.key] = entry;
}

// 按路径、label 或目录名查找已登记的目录。
export function findEntry(entry, needle) {
  const raw = needle.trim();
  const wantedKey = safeKey(raw);
  const wantedLower = raw.toLowerCase();
  const exactPath = entry.dirs.filter((d) => safeKey(d.path) === wantedKey);
  if (exactPath.length > 0) return { matches: exactPath };
  const byLabel = entry.dirs.filter((d) => d.label.toLowerCase() === wantedLower);
  if (byLabel.length > 0) return { matches: byLabel };
  const byName = entry.dirs.filter(
    (d) => path.basename(d.path).toLowerCase() === wantedLower || path.basename(d.path).toLowerCase() === path.basename(raw).toLowerCase(),
  );
  return { matches: byName };
}

function safeKey(value) {
  try {
    return pathKey(fs.realpathSync.native(path.resolve(expandHome(value))));
  } catch {
    return pathKey(path.resolve(expandHome(value)));
  }
}

export function isInside(parent, child) {
  const rel = path.relative(pathKey(parent), pathKey(child));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}
