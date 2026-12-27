# add-dir

给 Step Code 会话「添加文件夹」的插件。把一个当前工作区之外的目录登记为**附加目录**，同一个会话就能读写、搜索、修改第二个模块的代码。用法类似 Claude Code 的 `/add-dir` 和 VSCode 的「添加文件夹到工作区」。

- 插件 ID：`add-dir`
- 当前版本：`0.1.0`
- 运行环境：Step Code 桌面端 1.1.2 及以上，Node.js 18 及以上（MCP 服务器零依赖）
- 开源协议：MIT

## 为什么需要这个插件

Step Code 的会话只有一个当前工作目录，也就是系统提示里的 `Current working directory`。

内置工具 `read_file`、`write_file`、`edit_file`、`apply_patch`、`list_directory`、`find_files`、`search_files` 都接受绝对路径。相对路径只按工作区解析，越界时会报 `Path is outside the workspace`。

宿主没有多根目录的能力，也没有对应的权限层。本插件补上登记与记账的部分，读写仍然走内置工具。

## 功能

- 按工作区维护一份附加目录注册表，路径是 `~/.stepcode/add-dir/registry.json`。环境变量 `ADD_DIR_REGISTRY` 可以覆盖这个路径。
- 5 个 MCP 工具：`add_dir`、`list_add_dirs`、`remove_add_dir`、`search_add_dirs`、`list_add_dir`。
- 1 个 Skill：`add-dir`，约定对附加目录一律用绝对路径。
- 2 个命令模板：`/add-dir <目录>` 登记目录并汇报内容，`/list-dirs` 查看已登记目录。
- 零依赖。MCP 服务器只用 Node.js 内置模块，不需要 npm install。

## 安装

### 方式一：导入 ZIP（推荐）

1. 下载安装包：<https://github.com/pipiz2025/stepcode-add-dir/releases/download/v0.1.0/add-dir-0.1.0.zip>
2. 打开 Step Code，进入 **Plugins → New → Import plugin**。
3. 选择下载好的 ZIP，确认安装。

如果桌面端显示第三方风险提示，由你决定是否确认并安装。

导入后请**新开一个会话**。Skill 和 MCP 工具在新会话启动时加载。

### 方式二：手动复制目录

把本仓库根目录复制到 Step Code 的用户插件目录：

```text
Windows:  %USERPROFILE%\.stepcode\plugins\add-dir\
macOS/Linux:  ~/.stepcode/plugins/add-dir/
```

目标目录里应当能看到 `step.plugin.json`。复制后重启 Step Code，并在插件管理页确认列表中出现 **Add Dir**。

## 使用

### 直接用自然语言

新会话里说：

```text
把 D:\work\project\api-server 加进来，然后找出里面的 OrderController 读给我
```

Agent 会先调用 `add-dir__adddir__list_add_dirs`，再调用 `add-dir__adddir__add_dir` 登记目录，然后用返回的绝对路径调用 `read_file` 或 `edit_file`。

### 用命令模板

| 命令 | 作用 |
| --- | --- |
| `/add-dir <目录>` | 登记目录并汇报里面有什么 |
| `/list-dirs` | 查看当前工作区已登记的目录 |

### 后续读写

对附加目录的读写一律使用绝对路径。相对路径只会按当前工作区解析。

```text
read_file({ path: "D:/work/project/api-server/src/OrderController.java" })
edit_file({ path: "D:/work/project/api-server/src/OrderController.java", search: "...", replace: "..." })
run_command({ command: "mvn -q test", cwd: "D:/work/project/api-server" })
```

### 跨目录搜索

```text
search_add_dirs({
  workspace: "当前会话的 Current working directory",
  query: "OrderService",
  glob: "*.java",
  include_workspace: false
})
```

结果里的 `file` 是相对附加目录根的路径，`absolutePath` 可以直接交给 `read_file` 或 `edit_file`。

## 工具参考

`workspace` 参数传当前会话的 `Current working directory`。注册表里只有一个工作区，或者设置了 `ADD_DIR_WORKSPACE` 时，可以省略这个参数。

| 工具 | 参数 | 说明 |
| --- | --- | --- |
| `add_dir` | `path`、`label?`、`workspace?`、`relative_to_workspace?` | 登记一个已经存在的目录。`path` 必须是绝对路径或 `~` 开头。`relative_to_workspace: true` 时按工作区解析相对路径。 |
| `list_add_dirs` | `workspace?` | 列出当前工作区已登记的目录，并给出 `exists` 表示目录是否还在。 |
| `remove_add_dir` | `path`、`workspace?` | 取消登记。只从注册表移除，不会删除磁盘文件。`path` 可以是绝对路径、label 或目录名。 |
| `search_add_dirs` | `workspace?`、`query?`、`glob?`、`include_workspace?`、`max_results?`、`max_depth?`、`context_lines?` | 在所有附加目录里按文件名或内容搜索，返回带行号的结果。默认只搜附加目录。 |
| `list_add_dir` | `path?`、`workspace?` | 列出一个附加目录或其子目录的内容。`path` 省略时取第一个附加目录。 |

宿主要求 MCP 工具名前加前缀。实际名称是 `add-dir__adddir__add_dir`、`add-dir__adddir__list_add_dirs` 等。在工具列表里按后缀匹配即可。

## 校验安装

不需要安装，也能确认 MCP 服务器能启动。在仓库根目录运行：

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' \
  | node mcp/server.mjs
```

应当看到一行 JSON，包含 `"serverInfo":{"name":"add-dir","version":"0.1.0"}`。

完整的冒烟测试见 `tests/smoke.mjs`。在仓库根目录运行：

```bash
node tests/smoke.mjs
```

## 目录结构

```text
add-dir/
├── step.plugin.json        插件清单
├── mcp/
│   ├── server.mjs          stdio JSON-RPC 服务器
│   ├── tools.mjs           5 个工具的 schema 与处理函数
│   ├── registry.mjs        按工作区持久化注册表
│   └── search.mjs          文件遍历与内容搜索
├── skills/add-dir/SKILL.md 触发 Skill
├── commands/
│   ├── add-dir.md          /add-dir 命令模板
│   └── list-dirs.md        /list-dirs 命令模板
├── tests/smoke.mjs         MCP 冒烟测试
├── LICENSE
└── README.md
```

## 已知限制

- 附加目录不会出现在 Step Code 侧边栏的文件树里。宿主没有多根目录的界面。
- 相对路径仍然只按当前工作区解析。访问附加目录请用绝对路径。
- 「完全访问」之外的模式下，宿主可能对工作区外的写入要求确认。这是 Step Code 自身的权限策略，不是插件故障。
- 注册表按工作区隔离。同时登记了多个工作区时，必须传 `workspace`，否则工具会报歧义错误。

## 开发

改动后运行 `node tests/smoke.mjs` 检查功能。

Release 包从仓库根目录打包，包含 `step.plugin.json`、`mcp/`、`skills/`、`commands/`，并附上 `README.md`、`LICENSE` 与 `tests/smoke.mjs` 便于查看。解压后得到单个 `add-dir-0.1.0.zip`，路径全部使用 `/` 分隔。

## 开源协议

MIT。见 [LICENSE](LICENSE)。
