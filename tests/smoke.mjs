// add-dir MCP 冒烟测试：走真实 stdio 协议链路。
// 用法: node tests/smoke.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), "add-dir-smoke-"));
const regFile = path.join(workRoot, "registry.json");
const ws = path.join(workRoot, "ws");
const modB = path.join(workRoot, "module-b");

fs.mkdirSync(path.join(ws, "src"), { recursive: true });
fs.mkdirSync(path.join(modB, "src", "api"), { recursive: true });
fs.writeFileSync(path.join(modB, "src", "api", "OrderController.java"), "class OrderController {\n  // findOrder\n}\n");
fs.writeFileSync(path.join(modB, "README.md"), "# module b\n");

const child = spawn(process.execPath, [path.join(pluginDir, "mcp", "server.mjs")], {
  env: { ...process.env, ADD_DIR_REGISTRY: regFile },
  stdio: ["pipe", "pipe", "pipe"],
});
const rl = readline.createInterface({ input: child.stdout });
let nextId = 0;
const waiters = new Map();
const stderr = [];
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  const waiter = waiters.get(msg.id);
  if (waiter) {
    waiters.delete(msg.id);
    waiter(msg);
  }
});
child.stderr.on("data", (chunk) => stderr.push(chunk.toString()));

function call(method, params) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    waiters.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    setTimeout(() => reject(new Error(`timeout: ${method}`)), 15000);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
}

function callTool(name, args) {
  return call("tools/call", { name, arguments: args });
}

const text = (result) => result.content?.[0]?.text ?? "";
const json = (result) => JSON.parse(text(result));

const checks = [];
function check(label, ok, detail) {
  checks.push({ label, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` :: ${detail}` : ""}`);
}

try {
  const init = await call("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke", version: "1" },
  });
  check("initialize protocol", init.protocolVersion === "2025-06-18" && init.serverInfo?.name === "add-dir", init.protocolVersion);
  check("initialize instructions present", typeof init.instructions === "string" && init.instructions.includes("read_file"));

  const listed = await call("tools/list", {});
  const names = listed.tools.map((tool) => tool.name);
  check(
    "tools/list",
    ["add_dir", "list_add_dirs", "list_add_dir", "remove_add_dir", "search_add_dirs"].every((name) => names.includes(name)),
    names.join(","),
  );

  const empty = json(await callTool("search_add_dirs", { workspace: ws }));
  check("search before add", Array.isArray(empty.matches) && Boolean(empty.note), empty.note);

  const added = json(await callTool("add_dir", { path: modB, workspace: ws, label: "module-b" }));
  check("add_dir", added.added === true && added.directory?.label === "module-b", JSON.stringify(added.directory));
  check(
    "add_dir canonical path",
    added.directory?.path.toLowerCase() === fs.realpathSync.native(modB).toLowerCase(),
  );

  const again = json(await callTool("add_dir", { path: modB, workspace: ws }));
  check("add_dir idempotent", again.added === false && again.alreadyRegistered === true);

  const relErr = await callTool("add_dir", { path: "src", workspace: ws });
  check("add_dir rejects bare relative path", relErr.isError === true, text(relErr));

  const relOk = json(await callTool("add_dir", { path: "src", workspace: ws, relative_to_workspace: true }));
  check(
    "add_dir relative_to_workspace",
    relOk.added === true && relOk.directory.path.toLowerCase().endsWith(`ws${path.sep}src`.toLowerCase()),
    relOk.directory?.path,
  );

  const dirs = json(await callTool("list_add_dirs", { workspace: ws }));
  check(
    "list_add_dirs count=2",
    dirs.count === 2 && dirs.directories.every((d) => d.exists === true),
    JSON.stringify(dirs.directories.map((d) => d.label)),
  );
  check("registry persisted", fs.existsSync(regFile) && JSON.parse(fs.readFileSync(regFile, "utf8")).version === 1);

  const found = json(
    await callTool("search_add_dirs", { workspace: ws, query: "OrderController", glob: "*.java", include_workspace: false }),
  );
  const matches = found.matches.filter((m) => m.root === "module-b");
  check(
    "search_add_dirs content",
    matches.length === 1 && matches[0].line === 1 && matches[0].file === "src/api/OrderController.java",
    JSON.stringify(matches[0]),
  );

  const byName = json(await callTool("search_add_dirs", { workspace: ws, glob: "*.md" }));
  check("search_add_dirs name only", byName.matches.some((m) => m.file === "README.md"));

  const ls = json(await callTool("list_add_dir", { workspace: ws, path: "module-b" }));
  check(
    "list_add_dir",
    ls.entries.some((entry) => entry.name === "src" && entry.kind === "directory"),
    JSON.stringify(ls.entries.map((entry) => entry.name)),
  );

  const lsSub = json(await callTool("list_add_dir", { workspace: ws, path: path.join(modB, "src") }));
  check(
    "list_add_dir subdir by absolute",
    lsSub.directory.toLowerCase().endsWith(`module-b${path.sep}src`.toLowerCase()) &&
      lsSub.entries.some((entry) => entry.name === "api"),
  );

  fs.mkdirSync(path.join(workRoot, "ws2"), { recursive: true });
  const second = json(await callTool("add_dir", { path: workRoot, workspace: path.join(workRoot, "ws2") }));
  check("second workspace registered", second.added === true, second.workspace);

  const ambiguous = await callTool("list_add_dirs", {});
  check("ambiguous workspace rejected", ambiguous.isError === true && text(ambiguous).includes("ambiguous"), text(ambiguous));

  const doc = JSON.parse(fs.readFileSync(regFile, "utf8"));
  const ws2Key = Object.keys(doc.workspaces).find((key) => key.toLowerCase().includes("ws2"));
  delete doc.workspaces[ws2Key];
  fs.writeFileSync(regFile, JSON.stringify(doc, null, 2));
  const single = json(await callTool("list_add_dirs", {}));
  check("single workspace inferred", single.workspace.toLowerCase() === ws.toLowerCase() && single.count === 2, single.workspace);

  const removed = json(await callTool("remove_add_dir", { workspace: ws, path: "src" }));
  check("remove_add_dir by label", removed.removed === true && removed.directories.length === 1);

  const removed2 = json(await callTool("remove_add_dir", { workspace: ws, path: "module-b" }));
  check("remove_add_dir empties registry", removed2.removed === true && removed2.directories.length === 0);

  const finalDoc = JSON.parse(fs.readFileSync(regFile, "utf8"));
  check("empty workspace entry deleted", Object.keys(finalDoc.workspaces).length === 0, JSON.stringify(finalDoc.workspaces));

  let unknownRejected = false;
  try {
    await callTool("no_such_tool", {});
  } catch (error) {
    unknownRejected = error.message.includes("Unknown tool");
  }
  check("unknown tool fails", unknownRejected);
} finally {
  child.kill();
  fs.rmSync(workRoot, { recursive: true, force: true });
}

const failed = checks.filter((c) => !c.ok);
if (stderr.length > 0) console.log("stderr:", stderr.join(""));
console.log(`\nSUMMARY: ${checks.length - failed.length}/${checks.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
