---
description: 把工作区之外的目录登记为附加目录（跨模块读写）
---

把下面这个目录登记为当前工作区的附加目录，并确认它的规范化绝对路径：

```
$ARGUMENTS
```

步骤：

1. 先调用 `list_add_dirs`（`workspace` 用系统提示里的 `Current working directory`）。
2. 若未登记，调用 `add_dir`，`path` 传上面的目录，`workspace` 传当前工作区。
3. 用 `list_add_dir` 或 `find_files`（绝对路径）看一眼目录结构，简要汇报里面有什么。
4. 之后对该目录的读写一律使用绝对路径（`read_file` / `edit_file` / `write_file` / `apply_patch` / `run_command` 的 `cwd`）。
