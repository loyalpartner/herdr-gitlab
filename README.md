# herdr-gitlab

![GitLab](preview.png)

[Herdr.app](https://herdr.dev) 的 GitLab 面板 mod：在右侧面板（与 Files / Changes 并列）显示当前终端所在仓库的 GitLab 信息。

- **当前分支 Pipeline**：状态、耗时、各 stage；点 stage 展开 job，点 job 看日志末尾 40 行（报错标红，可复制、重试）；
  pipeline 失败时自动展开失败 job 的日志
- **合并请求**：「我的 / 待我审 / 全部」过滤，当前分支的 MR 置顶高亮；点击用浏览器打开
- 跟随焦点：切换 space、pane 或 `cd` 后自动换项目，看过的仓库先显示缓存再后台刷新；60 秒刷新一次，有运行中 pipeline 时 15 秒
- **完成通知**：面板里见过正在跑的 pipeline，切走后仍在后台每 15 秒跟踪，结束时弹 Herdr 通知（窗口不在前台时响提示音），点通知打开 pipeline 页；Herdr 重启后继续跟踪，6 小时后放弃
- 远程 space（`hc machine`）在那台机器上执行 `git` / `glab`
- **MR 链接预览**：终端里 Cmd+点击（Linux/Windows 为 Ctrl+点击）GitLab MR 链接，弹窗显示状态、分支、diff 统计、pipeline、审阅与描述；
  点击来源就在该仓库时可「在新 tab 检出」（`glab mr checkout`）。glab 未登录的 host 照常交给浏览器

## 依赖

- Herdr.app 0.1.18+
- [`glab`](https://gitlab.com/gitlab-org/cli) 已登录目标实例：`glab auth login --hostname <host>`
- GitLab 18.x（使用 GraphQL API，CE 即可）

## 安装

```sh
./install.sh
```

脚本会：

1. 把 `mods/gitlab` 同步到 `~/.config/herdr-app/mods/gitlab` 并执行 `herdr-app check`
2. 复制内置 `tabs` 为 `my-tabs`，加 GitLab 按钮
3. 复制内置 `main` 布局为 `my-main`，在右侧面板加 `gitlab` 块，并切换到该布局

`ctrl-shift-l` 可切回原 `main` 布局。`my-tabs` / `my-main` 是内置文件的克隆，不随 Herdr 升级更新。

## 开发

改完 `mods/gitlab/` 后再跑一次 `./install.sh`，Herdr 会热重载。
注意：Herdr 的文件监听不跟随软链，不要把 mod 目录软链进去。

| 文件 | 作用 |
|---|---|
| `mods/gitlab/gitlab.js` | 解析 git remote / MR 链接，`glab api graphql` 取数据 |
| `mods/gitlab/main.js` | 入口：按 `props().mr` 分派面板或 MR 预览 |
| `mods/gitlab/panel.js` | 右侧面板 |
| `mods/gitlab/mr.js` | MR 预览弹窗 |
| `mods/gitlab/link.js` | 终端链接处理（`handleLink`） |
| `mods/gitlab/watch.js` | 跟踪运行中的 pipeline，结束时发通知 |
| `mods/gitlab/ui.js` | 状态图标、时间格式、打开 URL |
| `mods/gitlab/mod.json` | mod 声明与链接规则 |

mod API 参考 `~/.config/herdr-app/AGENTS.md`、`herdr.d.ts`、`gpui-kit.d.ts`。
