#!/usr/bin/env node
// add-dir MCP 服务器：零依赖的 stdio JSON-RPC 实现（协议版本 2025-06-18 起兼容）。
import readline from "node:readline";
import { TOOL_DEFINITIONS, createHandlers } from "./tools.mjs";

const SERVER_INFO = { name: "add-dir", version: "0.1.0" };
const SUPPORTED_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const LATEST_PROTOCOL = SUPPORTED_PROTOCOLS[0];
const INSTRUCTIONS =
  "add-dir keeps a per-workspace list of extra directories so one session can edit a second module outside its working directory. " +
  "The host's file tools (read_file, list_directory, edit_file, write_file, apply_patch, find_files, search_files, run_command) accept absolute paths, " +
  "but read_file/list_directory/search_files resolve relative paths only under the session's working directory. " +
  "Before changing files in another module: call list_add_dirs, then add_dir with the absolute folder path and the session's current working directory as workspace, then use absolute paths for reads/writes.";

const handlers = createHandlers();
const toolNames = new Set(TOOL_DEFINITIONS.map((tool) => tool.name));

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function fail(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handleRequest(message) {
  const { id, method, params } = message;
  // Notifications have no id; accept and ignore unknown ones per JSON-RPC.
  if (id === undefined || id === null) return;
  try {
    switch (method) {
      case "initialize": {
        const requested = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : LATEST_PROTOCOL;
        reply(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
        return;
      }
      case "ping":
        reply(id, {});
        return;
      case "tools/list":
        reply(id, { tools: TOOL_DEFINITIONS });
        return;
      case "tools/call": {
        const name = params?.name;
        if (typeof name !== "string" || !toolNames.has(name)) {
          fail(id, -32602, `Unknown tool: ${String(name)}`);
          return;
        }
        const result = await handlers[name](params?.arguments ?? {});
        reply(id, result);
        return;
      }
      case "resources/list":
        reply(id, { resources: [] });
        return;
      case "prompts/list":
        reply(id, { prompts: [] });
        return;
      default:
        fail(id, -32601, `Method not found: ${String(method)}`);
    }
  } catch (error) {
    fail(id, -32603, error instanceof Error ? error.message : String(error));
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (trimmed === "") return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    fail(null, -32700, "Parse error");
    return;
  }
  void handleRequest(message);
});
rl.on("close", () => {
  process.exit(0);
});
