---
description: 查看当前工作区已登记的附加目录
---

查看当前工作区已经登记了哪些附加目录：

1. 调用 `list_add_dirs`，`workspace` 用系统提示里的 `Current working directory`。
2. 用列表形式汇报：别名、绝对路径、`exists` 是否仍存在、添加时间。
3. 如果列表为空，说明还没有登记，并提示用户可以给出要添加的目录路径。
