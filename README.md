# herdr-gitlab

[Herdr.app](https://herdr.dev) 的 GitLab 面板 mod：在右侧面板（与 Files / Changes 并列）显示当前终端所在仓库的 GitLab 信息。

- **当前分支 Pipeline**：状态、耗时、各 stage；点 stage 展开 job，点 job 打开日志页
- **合并请求**：「我的 / 待我审 / 全部」过滤，当前分支的 MR 置顶高亮；点击用浏览器打开
- 跟随焦点：切换 space、pane 或 `cd` 后自动换项目；60 秒刷新一次，有运行中 pipeline 时 15 秒
- 远程 space（`hc machine`）在那台机器上执行 `git` / `glab`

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
| `mods/gitlab/gitlab.js` | 解析 git remote，一条 `glab api graphql` 取 MR 与 pipeline |
| `mods/gitlab/main.js` | 面板界面（gpui-kit） |
| `mods/gitlab/mod.json` | mod 声明 |

mod API 参考 `~/.config/herdr-app/AGENTS.md`、`herdr.d.ts`、`gpui-kit.d.ts`。
