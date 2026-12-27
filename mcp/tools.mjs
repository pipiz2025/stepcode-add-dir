// 定义 adddir MCP 暴露的工具：注册目录、查询注册表、跨目录搜索与列目录。
import fs from "node:fs";
import path from "node:path";
import {
  RegistryError,
  canonicalDir,
  findEntry,
  getWorkspaceEntry,
  isInside,
  pathKey,
  readRegistry,
  resolveWorkspace,
  setWorkspaceEntry,
  writeRegistry,
} from "./registry.mjs";
import { buildContentMatcher, buildNameFilter, clampInt, searchFile, walkFiles } from "./search.mjs";

const DEFAULT_MAX_RESULTS = 100;
const MAX_RESULTS_LIMIT = 500;
const DEFAULT_SEARCH_DEPTH = 6;

export function textResult(payload) {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

export function errorResult(error) {
  return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] };
}

// 统一包装：把 RegistryError 转成结构化错误，避免 MCP 层丢失原因。
function run(handler) {
  return async (args) => {
    try {
      return textResult(await handler(args ?? {}));
    } catch (error) {
      return errorResult(error);
    }
  };
}

export function listDirectoryTree(entry) {
  return entry.dirs.map((dir, index) => ({
    index: index + 1,
    label: dir.label,
    path: dir.path,
    exists: fs.existsSync(dir.path),
    addedAt: dir.addedAt,
  }));
}

export const TOOL_DEFINITIONS = [
  {
    name: "add_dir",
    description:
      "Register an extra directory for the current workspace so files outside the workspace root (for example a second module of a monorepo) become a first-class part of this session. " +
      "Call it when the user names a folder outside the current working directory, says 'add-dir', 'add this folder', or asks to edit another module. " +
      "The directory must already exist. After registering, read the returned absolute paths with read_file / list_directory / edit_file / write_file, or use search_add_dirs and list_add_dir.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute (or ~-prefixed) path of the directory to add. Relative paths resolve against the workspace only when 'relative_to_workspace' is true." },
        relative_to_workspace: { type: "boolean", description: "Treat 'path' as relative to the current workspace root. Default false." },
        label: { type: "string", description: "Short alias for the directory (defaults to its basename). Used by remove_add_dir and search_add_dirs." },
        workspace: { type: "string", description: "Current workspace root (the session's working directory). Optional when the registry has exactly one workspace or ADD_DIR_WORKSPACE is set." },
      },
      required: ["path"],
    },
  },
  {
    name: "list_add_dirs",
    description:
      "List every extra directory registered for the current workspace, including whether it still exists on disk. Call this first when you are unsure which external folders are available in this session.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string", description: "Current workspace root. Optional when unambiguous." },
      },
    },
  },
  {
    name: "remove_add_dir",
    description:
      "Remove an extra directory from the current workspace's registry. This only forgets the registration; it never deletes files on disk. " +
      "Identify the directory by absolute path, label, or basename.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path, label, or basename of the registered directory to remove." },
        workspace: { type: "string", description: "Current workspace root. Optional when unambiguous." },
      },
      required: ["path"],
    },
  },
  {
    name: "search_add_dirs",
    description:
      "Search file names and text content across all registered extra directories (and optionally the workspace root) without needing absolute paths. " +
      "Returns per-file matches with line numbers. Skips .git, node_modules and binary files.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Substring or regular expression to look for. If omitted, only file names are matched against 'glob'." },
        glob: { type: "string", description: "Optional file-name filter, e.g. '*.java' or 'pom.xml'. Case-insensitive substring or simple * globs." },
        include_workspace: { type: "boolean", description: "Also search the workspace root itself. Default false (only registered extra directories)." },
        max_results: { type: "integer", description: "Maximum matches to return (1-500, default 100)." },
        max_depth: { type: "integer", description: "Directory recursion depth below each root (default 6)." },
        context_lines: { type: "integer", description: "Lines of context around each content match (0-5, default 0)." },
        workspace: { type: "string", description: "Current workspace root. Optional when unambiguous." },
      },
    },
  },
  {
    name: "list_add_dir",
    description:
      "List the contents of one registered extra directory (or a subfolder inside it). Use a workspace-relative path or an absolute path under a registered directory.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Registered directory path, label, or a subfolder inside one. Defaults to the first registered directory." },
        workspace: { type: "string", description: "Current workspace root. Optional when unambiguous." },
      },
    },
  },
];

export function createHandlers() {
  return {
    add_dir: run(async (args) => {
      const { doc, error } = readRegistry();
      if (error) throw new RegistryError(error);
      let target = String(args.path ?? "").trim();
      if (target === "") throw new RegistryError("path must be a non-empty string");
      if (args.relative_to_workspace === true) {
        const ws = resolveWorkspace(doc, args);
        target = path.resolve(ws.workspace, target);
      } else if (!path.isAbsolute(target) && !target.startsWith("~")) {
        throw new RegistryError(
          "path must be absolute (or ~-prefixed); set relative_to_workspace=true to resolve it against the workspace",
        );
      }
      const dir = canonicalDir(target);
      if (osHomedir() && pathKey(dir) === pathKey(osHomedir())) {
        throw new RegistryError("refusing to add the home directory; pick a specific project folder instead");
      }
      const ws = resolveWorkspace(doc, args);
      const entry = getWorkspaceEntry(doc, ws);
      if (entry.dirs.some((item) => pathKey(item.path) === pathKey(dir))) {
        return {
          workspace: ws.workspace,
          added: false,
          alreadyRegistered: true,
          directories: listDirectoryTree(entry),
        };
      }
      const label = typeof args.label === "string" && args.label.trim() ? args.label.trim() : path.basename(dir);
      entry.dirs.push({ path: dir, label, addedAt: new Date().toISOString() });
      setWorkspaceEntry(doc, ws, entry);
      const file = writeRegistry(doc);
      return {
        workspace: ws.workspace,
        added: true,
        directory: { path: dir, label },
        registryFile: file,
        directories: listDirectoryTree(entry),
        next_step: `Use absolute paths under ${dir} with read_file / list_directory / edit_file / write_file, or call search_add_dirs.`,
      };
    }),

    list_add_dirs: run(async (args) => {
      const { doc, error } = readRegistry();
      if (error) throw new RegistryError(error);
      const ws = resolveWorkspace(doc, args);
      const entry = getWorkspaceEntry(doc, ws);
      return {
        workspace: ws.workspace,
        registryFile: readRegistry().file,
        count: entry.dirs.length,
        directories: listDirectoryTree(entry),
      };
    }),

    remove_add_dir: run(async (args) => {
      const { doc, error } = readRegistry();
      if (error) throw new RegistryError(error);
      const ws = resolveWorkspace(doc, args);
      const entry = getWorkspaceEntry(doc, ws);
      const { matches } = findEntry(entry, String(args.path ?? ""));
      if (matches.length === 0) {
        return { workspace: ws.workspace, removed: false, reason: "not found", directories: listDirectoryTree(entry) };
      }
      if (matches.length > 1) {
        return {
          workspace: ws.workspace,
          removed: false,
          reason: "ambiguous",
          candidates: matches.map((m) => m.path),
        };
      }
      const target = matches[0];
      entry.dirs = entry.dirs.filter((item) => item !== target);
      setWorkspaceEntry(doc, ws, entry);
      writeRegistry(doc);
      return {
        workspace: ws.workspace,
        removed: true,
        directory: { path: target.path, label: target.label },
        directories: listDirectoryTree(entry),
      };
    }),

    search_add_dirs: run(async (args) => {
      const { doc, error } = readRegistry();
      if (error) throw new RegistryError(error);
      const ws = resolveWorkspace(doc, args);
      const entry = getWorkspaceEntry(doc, ws);
      const roots = entry.dirs.map((dir) => ({ path: dir.path, label: dir.label }));
      if (args.include_workspace === true) roots.push({ path: ws.workspace, label: "(workspace)" });
      if (roots.length === 0) {
        return { workspace: ws.workspace, matches: [], note: "no extra directories registered; call add_dir first" };
      }
      const maxResults = clampInt(args.max_results, 1, MAX_RESULTS_LIMIT, DEFAULT_MAX_RESULTS);
      const maxDepth = clampInt(args.max_depth, 1, 16, DEFAULT_SEARCH_DEPTH);
      const contextLines = clampInt(args.context_lines, 0, 5, 0);
      const matcher = buildContentMatcher(args.query);
      const nameFilter = buildNameFilter(args.glob);
      const matches = [];
      let truncated = false;
      for (const root of roots) {
        if (!fs.existsSync(root.path)) continue;
        walkFiles(root.path, root.path, maxDepth, (file, rel) => {
          if (matches.length >= maxResults) {
            truncated = true;
            return false;
          }
          if (nameFilter && !nameFilter.test(rel)) return true;
          if (matcher) {
            for (const row of searchFile(file, matcher, contextLines)) {
              if (matches.length >= maxResults) {
                truncated = true;
                break;
              }
              matches.push({ root: root.label, file: rel, absolutePath: file, ...row });
            }
          } else {
            matches.push({ root: root.label, file: rel, absolutePath: file });
          }
          return true;
        });
        if (truncated) break;
      }
      return { workspace: ws.workspace, roots: roots.map((r) => r.path), matchCount: matches.length, truncated, matches };
    }),

    list_add_dir: run(async (args) => {
      const { doc, error } = readRegistry();
      if (error) throw new RegistryError(error);
      const ws = resolveWorkspace(doc, args);
      const entry = getWorkspaceEntry(doc, ws);
      if (entry.dirs.length === 0) {
        return { workspace: ws.workspace, entries: [], note: "no extra directories registered; call add_dir first" };
      }
      const target = resolveListTarget(entry, args.path);
      if (!fs.existsSync(target.dir)) throw new RegistryError(`directory no longer exists: ${target.dir}`);
      const dirents = fs.readdirSync(target.dir, { withFileTypes: true });
      const entries = dirents
        .filter((d) => !d.name.startsWith("."))
        .map((d) => ({ name: d.name, kind: d.isDirectory() ? "directory" : "file", path: path.join(target.dir, d.name) }))
        .sort((a, b) => Number(b.kind === "directory") - Number(a.kind === "directory") || a.name.localeCompare(b.name));
      return { workspace: ws.workspace, directory: target.dir, count: entries.length, entries };
    }),
  };
}

function osHomedir() {
  return path.resolve(process.env.USERPROFILE || process.env.HOME || "");
}

function resolveListTarget(entry, input) {
  const raw = typeof input === "string" ? input.trim() : "";
  if (raw === "") return { dir: entry.dirs[0].path };
  const absolute = path.resolve(raw);
  if (path.isAbsolute(raw) && entry.dirs.some((d) => pathKey(absolute) === pathKey(d.path) || isInside(d.path, absolute))) {
    return { dir: absolute };
  }
  const { matches } = findEntry(entry, raw);
  if (matches.length === 1) return { dir: matches[0].path };
  const inside = entry.dirs.find((d) => pathKey(absolute) === pathKey(d.path) || isInside(d.path, absolute));
  if (inside) return { dir: absolute };
  throw new RegistryError(`'${raw}' is not a registered directory or inside one; run list_add_dirs first`);
}

export { canonicalDir };
