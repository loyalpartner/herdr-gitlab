// The side panel: the focused terminal's project, its branch pipeline and open merge requests.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, theme, window, checking, nextCommand } from "herdr";
import { remoteOf, loggedIn, fetchProject, fetchTrace, retryJob, ERROR_LINE } from "./gitlab.js";
import { Watcher } from "./watch.js";
import { ACTIVE, SPINNER, ago, dur, openUrl, copyText, icon, tint, statusIcon, statusPill, stageBar, iconButton, segmented } from "./ui.js";

const IDLE_MS = 60000, RUNNING_MS = 15000, TICK_MS = 5000, FRESH_MS = 30000, STUCK_MS = 10000, CACHE_MAX = 30;

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, branch: pane?.branch ?? space?.branch ?? null, on };
}

export class Panel {
  init(_props, cx) {
    this.ctx = null;        // { key, cwd, on, branch, remote, url }
    this.data = null;       // fetchProject result for ctx
    this.error = null;      // GlabError
    this.loading = false;
    this.fetchedAt = 0;
    this.filter = "mine";
    this.expanded = new Set();
    this.seq = 0;
    this.openLogs = new Set();  // job ids whose log is shown
    this.traces = new Map();    // job id -> { state: "loading" | "ok" | "error", lines, error, scroll, toBottom }
    this.notes = new Map();     // job id -> a short confirmation ("已复制")
    this.autoFor = null;        // the failed pipeline already auto-expanded
    this.remotes = new Map();   // [on, cwd] -> { url, remote }
    this.cache = new Map();     // [on, host, path, branch] -> { data, at }, oldest first
    try { this.cache = new Map(JSON.parse(localStorage.getItem("cache") ?? "[]")); } catch { /* start empty */ }
    this.watcher = new Watcher();
    if (checking()) return;
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    // A click on a pipeline notice arrives as "gitlab.open-<id>".
    cx.spawn(async () => {
      for (;;) {
        const url = this.watcher.urlOf(await nextCommand());
        if (url) openUrl(url);
      }
    });
  }

  tick(cx) {
    // A task cancelled mid-read (a reload, a stranded exec) would leave 读取仓库… forever: read again.
    if (this.ctx?.cwd && this.ctx.remote === undefined && Date.now() - this.ctx.since > STUCK_MS) this.retarget(location(), cx, true);
    // Followed pipelines are checked even while the window is hidden: that is when a notice matters.
    const visible = window()?.visible !== false;
    if (this.watcher.due()) {
      const own = visible && this.ctx?.remote ? this.cacheKey() : null;
      cx.spawn(async () => { await this.watcher.poll(own); });
    }
    if (!this.ctx?.remote || this.loading || !visible) return;
    const running = this.data?.pipeline && ACTIVE.has(this.data.pipeline.status);
    if (Date.now() - this.fetchedAt >= (running ? RUNNING_MS : IDLE_MS)) this.load(cx);
  }

  // The focused folder changed. Show what is cached for it at once, then refresh in the background.
  retarget(loc, cx, again = false) {
    const key = JSON.stringify([loc.on, loc.cwd, loc.branch]);
    if (this.ctx?.key === key && !again) return;
    const known = loc.cwd ? this.remotes.get(JSON.stringify([loc.on, loc.cwd])) : null;
    this.ctx = { key, ...loc, remote: known ? known.remote : undefined, url: known?.url ?? null, since: Date.now() };
    const cached = this.cached();
    if (this.data?.path !== cached?.data.path) this.expanded.clear();
    this.data = cached?.data ?? null;
    this.fetchedAt = cached?.at ?? 0;
    this.error = null;
    const seq = ++this.seq;
    this.loading = false;
    if (checking() || !loc.cwd) return;
    cx.spawn(async (cx) => {
      if (this.ctx.remote === undefined) {
        let found;
        try {
          found = await remoteOf(loc.cwd, loc.on);
          // A GitHub or other remote is not ours: only hosts glab is logged in to.
          if (found.remote && !(await loggedIn(found.remote.host, loc.on))) found.remote = null;
        } catch { found = { url: null, remote: null }; }
        this.remotes.set(JSON.stringify([loc.on, loc.cwd]), found);
        if (seq !== this.seq) return;
        Object.assign(this.ctx, found);
        const c = this.cached();
        if (c) { this.data = c.data; this.fetchedAt = c.at; }
        cx.notify();
      }
      // Seen a moment ago: the cached copy is fresh enough.
      if (this.data && Date.now() - this.fetchedAt < FRESH_MS) return;
      await this.fetch(cx, seq);
    });
  }

  cacheKey(ctx = this.ctx) {
    return ctx?.remote ? JSON.stringify([ctx.on, ctx.remote.host, ctx.remote.path, ctx.branch]) : null;
  }

  cached() {
    const k = this.cacheKey();
    return k ? this.cache.get(k) ?? null : null;
  }

  // Remember a result; keep the most recent CACHE_MAX in localStorage so a restart opens instantly.
  remember(ctx, data) {
    const k = this.cacheKey(ctx);
    this.cache.delete(k);
    this.cache.set(k, { data, at: Date.now() });
    while (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value);
    try { localStorage.setItem("cache", JSON.stringify([...this.cache])); } catch { /* full or unavailable */ }
  }

  // Refresh button and timer: a task of its own.
  load(cx) {
    if (!this.ctx?.remote || this.loading) return;
    const seq = this.seq;
    cx.spawn(async (cx) => { await this.fetch(cx, seq); });
  }

  async fetch(cx, seq) {
    const ctx = this.ctx;
    if (!ctx?.remote || seq !== this.seq) return;
    this.loading = true;
    cx.notify();
    try {
      const data = await fetchProject({ ...ctx.remote, ref: ctx.branch, cwd: ctx.cwd, on: ctx.on });
      if (seq !== this.seq) return;
      this.data = data; this.error = null;
      this.remember(ctx, data);
      if (data.pipeline) this.watcher.seen({ on: ctx.on, ...ctx.remote, branch: ctx.branch }, data.pipeline);
      this.autoExpand(cx);
    } catch (e) {
      if (seq !== this.seq) return;
      this.error = e;
    } finally {
      if (seq === this.seq) { this.loading = false; this.fetchedAt = Date.now(); cx.notify(); }
    }
  }

  mrs() {
    const d = this.data;
    if (!d) return { list: [], counts: { mine: 0, review: 0, all: 0 } };
    const mine = d.mrs.filter((m) => m.author === d.me), review = d.mrs.filter((m) => m.reviewers.includes(d.me));
    // Until the person picks a filter, show the first one that has something.
    if (!this.picked) this.filter = mine.length ? "mine" : review.length ? "review" : "all";
    const list = { mine, review, all: d.mrs }[this.filter];
    const branch = this.ctx?.branch;
    // The current branch's merge request leads.
    const sorted = [...list.filter((m) => m.source === branch), ...list.filter((m) => m.source !== branch)];
    return { list: sorted, counts: { mine: mine.length, review: review.length, all: d.mrs.length } };
  }

  // A newly failed pipeline opens on its failure: failed stages expanded, first failed job's log shown.
  autoExpand(cx) {
    const p = this.data?.pipeline;
    if (!p || p.status !== "failed" || this.autoFor === p.iid) return;
    this.autoFor = p.iid;
    let first = null;
    for (const s of p.stages) {
      const failed = s.jobs.filter((j) => j.status === "failed");
      if (!failed.length) continue;
      this.expanded.add(s.name);
      first ??= failed[0];
    }
    if (first?.id && !this.openLogs.has(first.id)) this.toggleLog(first, cx);
  }

  toggleLog(j, cx) {
    if (!j.id) return;
    if (this.openLogs.has(j.id)) { this.openLogs.delete(j.id); cx.notify(); return; }
    this.openLogs.add(j.id);
    const known = this.traces.get(j.id);
    if (!known || known.state === "error" || known.status !== j.status || ACTIVE.has(j.status)) this.loadTrace(j, cx);
    cx.notify();
  }

  loadTrace(j, cx) {
    const { host, path } = this.ctx.remote, on = this.ctx.on;
    this.traces.set(j.id, { state: "loading", status: j.status });
    cx.spawn(async (cx) => {
      try {
        const lines = await fetchTrace({ host, path, jobId: j.id, on });
        this.traces.set(j.id, { state: "ok", status: j.status, lines, scroll: ScrollHandle.new(), toBottom: true });
      } catch (e) {
        this.traces.set(j.id, { state: "error", status: j.status, error: e });
      }
      cx.notify();
    });
  }

  flash(id, text, cx) {
    this.notes.set(id, text);
    cx.notify();
    cx.spawn(async (cx) => { await cx.sleep(1800); if (this.notes.get(id) === text) this.notes.delete(id); cx.notify(); });
  }

  copyLog(j, lines, cx) {
    copyText(`GitLab CI job「${j.name}」${j.status === "failed" ? "失败" : j.status}：${j.url}\n\n日志末尾：\n\`\`\`\n${lines.join("\n")}\n\`\`\`\n`);
    this.flash(j.id, "已复制", cx);
  }

  retry(j, cx) {
    const { host, path } = this.ctx.remote, on = this.ctx.on;
    this.flash(j.id, "重试中…", cx);
    cx.spawn(async (cx) => {
      try {
        await retryJob({ host, path, jobId: j.id, on });
        this.flash(j.id, "已重试", cx);
        await cx.sleep(1500);
        this.load(cx);
      } catch (e) {
        this.flash(j.id, `重试失败：${e.message.slice(0, 60)}`, cx);
      }
    });
  }

  smallButton(t, id, name, label, action) {
    return h_flex().id(id).h(22).px(6).gap(4).items_center().rounded(5).cursor_pointer().text_size(11).text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); })
      .child(icon(name, 12, t.dim)).child(label);
  }

  logBox(t, j) {
    const tr = this.traces.get(j.id), note = this.notes.get(j.id);
    const box = v_flex().ml(30).mr(8).mt(2).mb(6).rounded(8).border_1().border_color(t.border).bg(t.surface).overflow_hidden();
    if (!tr || tr.state === "loading") {
      return box.child(h_flex().h(36).px(10).gap(6).items_center().text_size(11.5).text_color(t.dim)
        .child(svg(SPINNER).size(12).text_color(t.dim).spin(900)).child("读取日志…"));
    }
    if (tr.state === "error") {
      return box.child(h_flex().px(10).py(8).gap(6).items_center().text_size(11.5).text_color(t.ansi1)
        .child(icon("alert", 12, t.ansi1)).child(div().flex_1().min_w(0).child(tr.error.message.slice(0, 160))));
    }
    const lines = tr.lines, height = Math.min(240, lines.length * 17 + 12);
    const canRetry = ["failed", "canceled", "success"].includes(j.status);
    return box
      .child(h_flex().h(30).pl(10).pr(4).gap(2).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(note ? t.ansi2 : t.dim)
          .child(note ?? `日志末尾 ${lines.length} 行`))
        .child(this.smallButton(t, `gl-copy-${j.id}`, "copy", "复制", (_e, cx) => this.copyLog(j, lines, cx)))
        .when(canRetry, (el) => el.child(this.smallButton(t, `gl-retry-${j.id}`, "retry", "重试", (_e, cx) => this.retry(j, cx)))))
      .child(div().h(height).relative()
        // One row per line, cut with an ellipsis: wrapped rows draw over the next one. 复制 gives the whole text.
        // Open at the end, where the failure is: scroll once the list has its real size.
        .child(v_flex().id(`gl-log-${j.id}`).absolute().inset_0().overflow_y_scroll().track_scroll(tr.scroll).py(6)
          .on_size_change((_size, cx) => {
            if (!tr.toBottom || !lines.length) return;
            tr.toBottom = false;
            tr.scroll.scroll_to_item(lines.length - 1);
            cx.notify();
          })
          .font_family("JetBrains Mono").text_size(10.5)
          .children(lines.map((l, i) => {
            const bad = ERROR_LINE.test(l);
            return div().id(`gl-l-${j.id}-${i}`).h(17).flex_none().px(10).whitespace_nowrap().overflow_hidden().text_ellipsis()
              .when(bad, (el) => el.bg(tint(t.ansi1, 0.1)).text_color(t.ansi1))
              .when(!bad, (el) => el.text_color(t.muted))
              .child(l);
          })))
        .child(Scrollbar.vertical(`gl-log-${j.id}`).absolute().inset_0()));
  }

  header(t) {
    const d = this.data, path = d?.path ?? this.ctx?.remote?.path ?? null;
    const cut = path ? path.lastIndexOf("/") + 1 : 0;
    const branch = this.ctx?.remote ? this.ctx.branch : null;
    return h_flex().flex_none().h(54).px(14).gap(10).items_center().border_b(1).border_color(t.border)
      .child(svg("mods/gitlab/gitlab.svg").size(18).flex_none().text_color("#e24329"))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().min_w(0).text_size(13)
          .when(!path, (el) => el.child(div().font_semibold().child("GitLab")))
          .when(Boolean(path), (el) => el
            .child(div().flex_none().max_w(160).truncate().text_color(t.dim).child(path.slice(0, cut)))
            .child(div().min_w(0).truncate().font_semibold().child(path.slice(cut)))))
        .when(Boolean(branch), (el) => el.child(h_flex().gap(4).items_center().text_size(11.5).text_color(t.muted)
          .child(icon("branch", 11, t.dim)).child(div().min_w(0).truncate().child(branch)))))
      .when(this.loading, (el) => el.child(svg(SPINNER).size(13).flex_none().text_color(t.dim).spin(900)))
      .when(Boolean(this.ctx?.remote) && !this.loading, (el) => el.child(iconButton(t, "gl-refresh", "refresh", (_e, cx) => this.load(cx))))
      .when(Boolean(d), (el) => el.child(iconButton(t, "gl-open", "external", () => openUrl(d.webUrl))));
  }

  section(t, label, right) {
    return h_flex().flex_none().h(40).px(14).gap(8).items_center()
      .child(div().text_size(11.5).font_semibold().text_color(t.muted).child(label))
      .child(div().flex_1()).when(Boolean(right), (el) => el.child(right));
  }

  pipeline(t) {
    const p = this.data.pipeline;
    const card = v_flex().mx(12).rounded(10).border_1().border_color(t.border);
    if (!p) {
      return card.p(14).child(h_flex().gap(8).items_center().text_size(12).text_color(t.dim)
        .child(icon("pending", 14, t.dim)).child(this.ctx.branch ? "这个分支还没有 pipeline" : "没有分支信息"));
    }
    const head = h_flex().id("gl-pipe").px(12).pt(12).pb(10).gap(8).items_center().cursor_pointer()
      .on_click(() => openUrl(p.url))
      .child(statusPill(t, p.status))
      .child(div().text_size(11.5).text_color(t.dim).child(`#${p.iid}`))
      .child(div().flex_1())
      .child(div().text_size(11.5).text_color(t.dim).child([dur(p.duration), ago(p.created)].filter(Boolean).join(" · ")));
    const stages = p.stages.map((s) => {
      const open = this.expanded.has(s.name);
      // Passed the way GitLab counts it: a skipped job or an allowed failure doesn't hold the stage back.
      const done = s.jobs.filter((j) => j.status === "success" || j.status === "skipped"
        || (j.allowFailure && !ACTIVE.has(j.status) && j.status !== "created")).length;
      const row = h_flex().id(`gl-stage-${s.name}`).h(30).px(8).mx(4).gap(8).items_center().rounded(7).cursor_pointer()
        .hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { open ? this.expanded.delete(s.name) : this.expanded.add(s.name); cx.notify(); })
        .child(statusIcon(t, s.status, 14))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(s.name))
        .child(div().text_size(11).text_color(t.dim).child(`${done}/${s.jobs.length}`))
        .child(icon(open ? "chevron-down" : "chevron-right", 13, t.dim));
      if (!open) return [row];
      const jobs = [...s.jobs].sort((a, b) => (b.status === "failed") - (a.status === "failed")).flatMap((j) => {
        const logOpen = this.openLogs.has(j.id);
        const jobRow = h_flex().id(`gl-job-${s.name}-${j.name}`).h(26).pl(30).pr(4).mx(4).gap(8).items_center().rounded(6).cursor_pointer()
          .when(logOpen, (el) => el.bg(t.selected)).hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => this.toggleLog(j, cx))
          .child(statusIcon(t, j.status, 12))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(j.status === "failed" ? t.ansi1 : t.muted).child(j.name))
          .child(div().text_size(11).text_color(t.dim).child(dur(j.duration)))
          .child(iconButton(t, `gl-jobweb-${j.id ?? j.name}`, "external", (_e, cx) => { cx.stop_propagation(); openUrl(j.url); }, { size: 20, iconSize: 11 }));
        return logOpen ? [jobRow, this.logBox(t, j)] : [jobRow];
      });
      return [row, ...jobs];
    }).flat();
    return card
      .child(head)
      .child(div().px(12).pb(8).child(stageBar(t, p.stages)))
      .child(v_flex().pb(4).children(stages));
  }

  mrRow(t, m) {
    const current = m.source === this.ctx.branch, me = this.data.me;
    const kind = m.draft ? "mr-draft" : "mr-open";
    const meta = [`!${m.iid}`, m.source, m.author !== me ? m.author : null, ago(m.updated)].filter(Boolean);
    return h_flex().id(`gl-mr-${m.iid}`).mx(6).pl(10).pr(10).py(9).gap(10).items_start().rounded(8).cursor_pointer()
      .when(current, (el) => el.bg(tint(t.accent, 0.08)).border_l(2).border_color(t.accent))
      .hover((s) => s.bg(t.hover))
      .on_click(() => openUrl(m.url))
      .child(div().pt(1).child(icon(kind, 15, m.draft ? t.dim : t.ansi2)))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(m.draft ? t.muted : t.foreground).child(m.title))
          .when(Boolean(m.pipeline), (el) => el.child(statusIcon(t, m.pipeline, 13))))
        .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().child(meta.join(" · ")))
          .when(m.notes > 0, (el) => el.child(h_flex().flex_none().gap(3).items_center().child(icon("comment", 11, t.dim)).child(String(m.notes))))
          .when(m.approvals > 0, (el) => el.child(h_flex().flex_none().gap(3).items_center().text_color(t.ansi2).child(icon("approved", 11, t.ansi2)).child(String(m.approvals))))));
  }

  mrList(t) {
    const { list, counts } = this.mrs();
    const filter = segmented(t, "gl-f", [
      { id: "mine", label: "我的", count: counts.mine },
      { id: "review", label: "待我审", count: counts.review },
      { id: "all", label: "全部", count: counts.all },
    ], this.filter, (id, cx) => { this.filter = id; this.picked = true; cx.notify(); });
    const empty = { mine: "你没有打开的合并请求", review: "没有等你审阅的合并请求", all: "没有打开的合并请求" }[this.filter];
    return v_flex().pt(6)
      .child(this.section(t, "合并请求", filter))
      .child(v_flex().gap(2).children(list.map((m) => this.mrRow(t, m)))
        .when(!list.length, (el) => el.child(h_flex().mx(12).h(44).gap(8).items_center().justify_center().rounded(10)
          .border_1().border_dashed().border_color(t.border).text_size(12).text_color(t.dim)
          .child(icon("mr-open", 13, t.dim)).child(empty))));
  }

  // A centred message for states without data.
  notice(t, iconName, title, detail, hint) {
    return v_flex().px(24).pt(56).gap(8).items_center()
      .child(div().size(44).rounded(12).bg(t.raised).flex().items_center().justify_center()
        .child(iconName === "spinner" ? svg(SPINNER).size(20).text_color(t.dim).spin(900) : icon(iconName, 20, t.dim)))
      .child(div().pt(4).text_size(13).font_medium().child(title))
      .when(Boolean(detail), (el) => el.child(div().text_size(12).text_color(t.dim).child(detail)))
      .when(Boolean(hint), (el) => el.child(div().mt(4).px(10).py(5).rounded(6).bg(t.raised).text_size(11.5)
        .font_family("JetBrains Mono").text_color(t.muted).child(hint)));
  }

  body(t) {
    const ctx = this.ctx, e = this.error;
    if (!ctx?.cwd) return this.notice(t, "folder-off", "没有聚焦的终端", "点一个终端，面板会显示它所在仓库");
    if (ctx.remote === undefined) return this.notice(t, "spinner", "读取仓库…");
    if (!ctx.remote) return this.notice(t, "folder-off", "不是 GitLab 仓库", ctx.url ? `origin: ${ctx.url}` : ctx.cwd);
    if (e && !this.data) {
      if (e.kind === "auth") return this.notice(t, "lock", "glab 未登录", ctx.remote.host, `glab auth login --hostname ${ctx.remote.host}`);
      if (e.kind === "missing") return this.notice(t, "alert", "找不到 glab", "需要安装 GitLab CLI", "brew install glab");
      if (e.kind === "notfound") return this.notice(t, "alert", "项目不存在或无权限", ctx.remote.path);
      return this.notice(t, "alert", "加载失败", e.message.slice(0, 200));
    }
    if (!this.data) return this.notice(t, "spinner", "加载中…");
    return v_flex().pb(16)
      .when(Boolean(e), (el) => el.child(h_flex().mx(12).mt(12).px(10).py(7).gap(8).items_center().rounded(8)
        .bg(tint(t.ansi1, 0.1)).text_size(11.5).text_color(t.ansi1)
        .child(icon("alert", 13, t.ansi1)).child(div().flex_1().min_w(0).truncate().child(`刷新失败：${e.message}`))))
      .child(this.section(t, "当前分支 Pipeline"))
      .child(this.pipeline(t))
      .child(this.mrList(t));
  }

  render(cx) {
    this.retarget(location(), cx);
    const t = theme();
    return v_flex().id("gitlab").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(this.header(t))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("gl-body").absolute().inset_0().overflow_y_scroll().child(this.body(t)))
        .child(Scrollbar.vertical("gl-body").absolute().inset_0()));
  }
}
