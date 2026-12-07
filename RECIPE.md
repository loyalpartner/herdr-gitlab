# GitLab

A GitLab panel in the right-hand panel, next to Files and Changes. It follows the focused terminal: the project of its git remote, the current branch's pipeline with stages, jobs and the tail of a job's log, and the project's open merge requests filtered to mine / to review / all. Cmd-clicking a merge request link in a terminal opens a preview dialog instead of the browser. All data comes from `glab`. The UI text is Chinese.

![GitLab](preview.png)

## What you see

**Panel** (fills the panel body; 10px radius, 1px `border`, `background`, 13px text):

- **Header**, 54px, bottom border: the GitLab tanuki, 18px, `#e24329`; the project path in 13px with the group prefix `dim` and the repo name semibold; under it a branch icon and the branch in 11.5px `muted`. On the right, 26px icon buttons: a spinner while loading, refresh, and open the project in the browser.
- **当前分支 Pipeline**: a 40px section label (11.5px semibold `muted`), then a card (12px side margin, 10px radius, 1px border):
  - top line: a status pill (22px, 11px radius, the status colour at 14% alpha behind its icon and label), `#iid`, and on the right the duration · relative time;
  - a 4px stage bar: one segment per stage with 2px gaps, each in its status colour; running segments pulse in opacity;
  - one 30px row per stage: status icon, name 12.5px, `done/total` 11px `dim`, a chevron. An expanded stage lists its jobs in 26px rows indented 30px: icon, name (red if failed), duration, and a small external-link button.
  - an open job shows a **log box** under its row (30px left margin, 8px radius, `surface`, 1px border): a 30px header with 「日志末尾 N 行」 and 复制 / 重试 buttons, then at most 240px of log in JetBrains Mono 10.5px, one 17px row per line cut with an ellipsis, error lines in `ansi1` on a 10% `ansi1` tint.
- **合并请求**: the section label and, on the right, a segmented control 我的 / 待我审 / 全部 with counts (`raised` track, the chosen segment on `background` with a shadow). Each MR is two lines: a merge-request icon (draft or open), the title 12.5px medium (draft titles `muted`), the pipeline status icon on the right; under it `!iid · source branch · author · time` 11px `dim` and on the right comment and approval counts. The MR whose source branch is the current branch gets a 2px `accent` left border on an `accent` tint. An empty list is a 44px dashed box 「没有打开的合并请求」.
- **Other states** are a centred notice (44px rounded icon tile, title, detail, an optional command hint): no focused terminal, reading the repo, 不是 GitLab 仓库 (with the origin URL), not logged in (with `glab auth login --hostname <host>`), glab missing, project not found, load failed. A refresh that fails over old data shows a red banner above the old data instead.

**MR preview dialog** (720px wide, 80% of the window tall):

- head: a state pill (打开 `ansi2`, 已合并 `ansi5`, 已关闭 `ansi1`, 草稿 `muted`), `project !iid` in `dim`, a close button; the title 17px semibold; an initial avatar, the author, created and updated times.
- an info card (`surface`, 10px radius) of label rows, labels 64px wide in `dim`: 分支 (mono chips, source → target), 变更 (`+n` green, `−n` red, a 56×6px ratio bar, file count), Pipeline (pill, `#iid · duration`, a 120px stage bar; the row opens the pipeline), 状态 (merge status chip: green ready, red conflict, amber someone must act, grey wait; then up to 5 labels in their own colours and `+N`), 审阅 (reviewers with avatars | approvers after a thumbs-up).
- the description as selectable Markdown, scrolling.
- footer: comment count; 「在新 tab 检出」 when the clicked terminal is in this project; 「在浏览器打开」 as the solid primary button.

## How it behaves

- Follows the focused pane: switching space, pane or `cd`-ing re-reads the remote and branch. A repo seen before shows its last data at once (kept per machine/host/project/branch in `localStorage`, last 30) and refreshes in the background; data younger than 30s is not refetched.
- Refreshes every 60s, every 15s while the pipeline is running (checked every 5s).
- Click a stage to expand or collapse it. Click a job to open or close its log tail (the last 40 lines, cleaned of timestamps, section markers, ANSI codes and runner boilerplate), scrolled to the end. 复制 puts the job name, URL and log as Markdown on the clipboard and shows 「已复制」 for a moment; 重试 retries the job and reloads. The small external button opens the job page.
- When the newest pipeline has failed, the failed stages open and the first failed job's log opens, once per pipeline.
- The filter starts on the first non-empty of 我的 / 待我审 / 全部 until the person picks one. Clicking an MR opens it in the browser.
- Only hosts `glab auth status --hostname <host>` accepts are treated as GitLab; a GitHub remote shows 「不是 GitLab 仓库」 immediately.
- A pipeline the panel has seen running is followed until it ends, even after the panel moves to another repo or Herdr restarts (kept in `localStorage`, at most 20, dropped after 6 hours): every 15s, also while the window is hidden. When it ends a toast says `<repo> · Pipeline 成功/失败/已取消` with `branch · #iid · duration` (level success / error / warning), and the done or blocked sound plays when Herdr isn't the active window. Clicking the toast opens the pipeline. A pipeline that ended before it was ever seen running is not reported.
- Remote spaces (`hc machine`) run `git` and `glab` on that machine.
- Cmd-click (Ctrl elsewhere) on `https://<host>/<path>/-/merge_requests/<n>` opens the dialog when glab is logged in to the host, and otherwise passes the link on to the browser. 在新 tab 检出 opens a tab in the clicked terminal's folder running `glab mr checkout <n>` and closes the dialog.

## Built from

- One mod `gitlab`, `mod.json`: `"place": "none"`, title GitLab, a `link_handlers` entry `{ "kind": "url", "pattern": "^https?://[^/]+/.+/-/merge_requests/[0-9]+([/?#].*)?$" }`.
- `main.js`: a `View` that builds `MrPreview` when `props().mr` is set, otherwise `Panel`. `link.js` exports `handleLink` and opens `openOverlay({ mod: "gitlab", kind: "dialog", width: 720, height: 0.8, props: { mr, source } })`.
- `gitlab.js`: `exec("git", ["remote","get-url","origin"])`; one `glab api graphql --hostname` query per refresh (currentUser; project mergeRequests opened first 50 by UPDATED_DESC with reviewers, approvedBy, headPipeline; pipelines(ref, first 1) with stages and jobs); one MR query for the dialog; job logs via `sh -c 'glab api … /jobs/<id>/trace | tail -c 131072'`; retry via `glab api -X POST …/jobs/<id>/retry`.
- `watch.js`: the follower; a lighter `pipelines(ref, first: 1){iid status path duration}` query per followed branch; `notify({ title, body, level, action: { name: "gitlab.open-<id>" } })` and the panel reads `nextCommand()` to open the URL kept under that id; `playSound`, `settings().sounds`.
- `herdr`: `focused`, `panes`, `spaces`, `theme`, `props`, `exec`, `openOverlay`, `closeOverlay`, `run("tab.new")`, `window().platform`, `localStorage`, `checking`. `gpui-base`: `ScrollHandle`, `Scrollbar`, `TextView.markdown`.
- Programs: `git`, `glab`, `sh`, `tail`, `pbcopy` / `wl-copy` / `xclip` / `clip`, `open` / `xdg-open`.
- Art: `gitlab.svg` and lucide-style 2px-stroke icons in `icons/`; the running spinner is the shipped `mods/workspace-chrome/spinner.svg`.
- Placement: clone the shipped `tabs` mod and `main` layout; add `"gitlab"` to the panel list and a `panelButton("gitlab", "GitLab", "mods/gitlab/gitlab.svg")` after Changes; point the layout's tabs block at the clone and append `{ "id": "gitlab", "type": "block", "content": { "mod": "gitlab" } }` to `panel-body`. `install.sh` in the repo does both.

## Watch out

- Herdr's file watcher does not follow symlinks: copy the mod folder in, never link it, or edits don't reload.
- An overlay's props come from `props()`, not `init`'s argument.
- `.child()` takes one element; arrays go through `.children()`.
- Never keep a `cx`: one `cx.spawn` per refresh, with a sequence number so a slow old fetch can't overwrite a newer one.
- Ask `glab auth status` before using a host: otherwise a GitHub remote waits ~7s for an HTTP 422.
- Jobs that never started have no `webPath`; fall back to the pipeline URL.
- Log lines must not wrap (a wrapped row draws over the next); scroll to the last line after the list has a size (`on_size_change`), not on first render.
- CE GraphQL has no `approvalsRequired`, and pipelines have `path`, not `webUrl`. Needs GitLab 18.x.
- A toast's action is one command name with no URL: key the URL in `localStorage` and route `gitlab.open-<id>` through `nextCommand()`.
- Shipped layouts and mods are read-only: clone them; the clones don't follow Herdr upgrades.

## Done when

- In a GitLab repo the panel shows the project, branch, pipeline and MRs; switching to another repo and back shows the first one's data without a loading screen.
- In a GitHub repo it says 不是 GitLab 仓库 at once.
- Clicking a job shows its last log lines, ending at the error lines in red; 复制 puts them on the clipboard.
- A failed pipeline opens with its failed job's log already showing.
- Cmd-clicking a merge request link opens the dialog with the right title, branches and pipeline; a link on a host glab doesn't know opens the browser.
- With a pipeline running, switch to another repo: when it ends a toast names it, and clicking opens the pipeline.
- Light and dark themes both read well.
- `herdr-app check` passes.
