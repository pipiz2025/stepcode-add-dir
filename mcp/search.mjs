// 搜索与目录遍历辅助：被 tools.mjs 的 search_add_dirs 使用。
import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set([".git", "node_modules", ".hg", ".svn", "__pycache__", ".idea", ".vscode"]);
const BINARY_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".pdf", ".zip", ".gz", ".7z", ".rar",
  ".exe", ".dll", ".so", ".dylib", ".class", ".jar", ".woff", ".woff2", ".ttf", ".mp3", ".mp4", ".mov",
]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CHARS = 240;

export function clampInt(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function buildContentMatcher(query) {
  if (typeof query !== "string" || query === "") return null;
  try {
    return { regex: new RegExp(query, "u"), source: query };
  } catch {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    return { regex: new RegExp(escaped, "u"), source: query };
  }
}

export function buildNameFilter(glob) {
  if (typeof glob !== "string" || glob.trim() === "") return null;
  const regexSource = glob
    .trim()
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
    .join(".*");
  return new RegExp(`^(?:.*/)?${regexSource}$`, "iu");
}

// 递归遍历普通文件；visit 返回 false 时提前停止。
export function walkFiles(root, dir, maxDepth, visit, depth = 0) {
  if (depth > maxDepth) return;
  let dirents;
  try {
    dirents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const dirent of dirents) {
    if (dirent.isSymbolicLink()) continue;
    const full = path.join(dir, dirent.name);
    if (dirent.isDirectory()) {
      if (SKIP_DIRS.has(dirent.name)) continue;
      walkFiles(root, full, maxDepth, visit, depth + 1);
      continue;
    }
    if (!dirent.isFile()) continue;
    const rel = path.relative(root, full).split(path.sep).join("/");
    if (visit(full, rel) === false) return;
  }
}

export function searchFile(file, matcher, contextLines) {
  if (BINARY_EXT.has(path.extname(file).toLowerCase())) return [];
  let content;
  try {
    if (fs.statSync(file).size > MAX_FILE_BYTES) return [];
    content = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  if (content.includes("\u0000")) return [];
  const lines = content.split(/\r\n|\n|\r/u);
  const rows = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!matcher.regex.test(lines[i])) continue;
    const row = { line: i + 1, text: lines[i].trim().slice(0, MAX_TEXT_CHARS) };
    if (contextLines > 0) {
      const start = Math.max(0, i - contextLines);
      row.context = lines
        .slice(start, Math.min(lines.length, i + contextLines + 1))
        .map((text, offset) => ({ line: start + offset + 1, text: text.slice(0, MAX_TEXT_CHARS) }));
    }
    rows.push(row);
  }
  return rows;
}
