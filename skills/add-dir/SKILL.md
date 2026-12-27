---
name: add-dir
description: 给当前会话「添加文件夹」作为附加目录（类似 Claude Code 的 /add-dir，或 VSCode 的「添加文件夹到工作区」），让一个工作区能同时读写、搜索两个及以上模块。当用户提到 add-dir、添加文件夹、附加目录、额外目录、第二个模块、另一个项目/仓库、monorepo 跨包、或者要修改当前工作区之外的目录时使用。工具前缀是 add-dir__adddir__，核心工具是 add_dir / list_add_dirs / search_add_dirs / list_add_dir / remove_add_dir。
---

# add-dir：跨目录工作区

## 这个 skill 解决的问题

Step Code 的会话只认一个**当前工作目录**（系统提示里的 `Current working directory`，下文叫 *工作区*）。
内置 `read_file` / `list_directory` / `search_files` 用**相对路径**时只允许落在工作区内（越界会报 `Path is outside the workspace`）；
而 `read_file`、`write_file`、`edit_file`、`apply_patch`、`list_directory`、`find_files`、`search_files` 的**绝对路径**都能直接生效。

所以「一个项目改两个模块」的正确做法是：

1. 用本插件把工作区之外的目录**登记**下来（写进 `~/.stepcode/add-dir/registry.json`，按工作区分组）；
2. 之后对该目录一律使用**绝对路径**调用内置工具，不要再试相对路径（相对路径只按工作区解析）；
3. 不知道有哪些目录、或要跨目录找文件时，用插件提供的 `search_add_dirs` / `list_add_dir`。

## 工具一览

工具名由宿主按 `插件id__服务器名__工具名` 拼接，本插件是 `add-dir__adddir__<tool>`（即 `add-dir__adddir__add_dir`、`add-dir__adddir__list_add_dirs`、`add-dir__adddir__search_add_dirs`、`add-dir__adddir__list_add_dir`、`add-dir__adddir__remove_add_dir`）；工具列表里按后缀匹配即可。

| 工具 | 作用 |
| --- | --- |
| `add_dir` | 登记一个已存在的目录：`{ path, label?, workspace?, relative_to_workspace? }`。`workspace` 传系统提示里的 `Current working directory`。 |
| `list_add_dirs` | 列出当前工作区已登记的目录（含 `exists`），返回绝对路径与 label。 |
| `search_add_dirs` | 在所有附加目录（可选加上工作区）里按文件名/内容搜，返回带行号的结果。 |
| `list_add_dir` | 列某个附加目录（或其子目录）的内容。 |
| `remove_add_dir` | 取消登记（只从注册表移除，**不会删磁盘文件**）。 |

## 标准流程

### 1. 用户说「把 D:\xx\module-b 也加进来」或「改一下另一个模块」

1. 先从系统提示读出当前工作区（`Current working directory`）。
2. 调 `list_add_dirs({ workspace: "<工作区>" })`，看是否已经登记过。
3. 调 `add_dir({ path: "<绝对路径>", workspace: "<工作区>", label: "<可选别名>" })`。
   - 路径必须是已存在的目录；支持 `~` 前缀。
   - 若目录是相对路径，先自己拼成绝对路径，或传 `relative_to_workspace: true`（相对工作区解析）。
   - 不允许把用户主目录整个登记进来。
4. 拿到返回的 `directories[].path`（规范化的绝对路径）后，**用绝对路径**调用内置工具：
   - 读：`read_file({ path: "D:/xx/module-b/src/A.java" })`
   - 改：`edit_file` / `write_file` / `apply_patch`，同样写绝对路径
   - 列目录：`list_directory({ path: "D:/xx/module-b/src" })`
   - 找文件：`find_files({ pattern: "*.java", path: "D:/xx/module-b" })`
   - 跑命令：`run_command({ command: "...", cwd: "D:/xx/module-b" })`
5. 如果内置工具仍报 `Path is outside the workspace`，说明你用了相对路径——改成绝对路径即可，不需要重新登记。

### 2. 用户没点名目录，只说「帮我看看另一个模块里有什么」

1. `list_add_dirs({ workspace })` 看是否已经登记；已登记就直接 `list_add_dir`。
2. 没登记就先问用户要目录，或从上下文推断，再用 `add_dir`。

### 3. 跨目录搜索

```
search_add_dirs({
  workspace: "<工作区>",
  query: "OrderService",   // 省略则只按文件名
  glob: "*.java",          // 可选
  include_workspace: false // 默认只搜附加目录
})
```

结果里的 `file` 是相对该附加目录根的路径，`absolutePath` 可直接喂给 `read_file` / `edit_file`。

### 4. 取消登记

`remove_add_dir({ workspace, path })`，`path` 可以是绝对路径、label 或目录名。
只移除登记，绝不删除磁盘内容；如需删文件必须先得到用户明确确认。

## 注意点

- **相对路径永远只按工作区解析**：对附加目录，一律用绝对路径。
- `workspace` 参数：注册表按工作区隔离；当注册表里只有一个工作区、或设置了 `ADD_DIR_WORKSPACE` 时可省略，否则必须显式传，避免登记到别的工作区。
- 注册表文件位置：`~/.stepcode/add-dir/registry.json`（可用 `ADD_DIR_REGISTRY` 覆盖）。
- 目录必须已存在；`add_dir` 不会创建目录。
- 权限策略仍会生效：标记为「完全访问」时无需确认；其他模式下对工作区外写入可能触发确认，这属于宿主行为，不是插件故障。

## 示例（一次完整回合）

用户：「把 D:\work\project\api-server 加进来，并找出里面的 OrderController」

1. `add_dir({ path: "D:\\work\\project\\api-server", workspace: "<工作区>" })`
2. `search_add_dirs({ workspace: "<工作区>", query: "OrderController", glob: "*.java" })`
3. 用匹配到的 `absolutePath` 调 `read_file` 展示文件。
