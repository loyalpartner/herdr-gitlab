// GitLab panel: the current space's project, its branch pipeline and open merge requests.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { spaces, panes, focused, exec, theme, window, checking } from "herdr";
import { remoteOf, fetchProject } from "./gitlab.js";

const IDLE_MS = 60000, RUNNING_MS = 15000, TICK_MS = 5000;
const ACTIVE = new Set(["running", "pending", "created", "preparing", "waiting_for_resource", "waiting_for_callback"]);
const SPINNER = "mods/workspace-chrome/spinner.svg";

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, branch: pane?.branch ?? space?.branch ?? null, on };
}

function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}

function dur(sec) {
  if (sec == null) return "";
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, "0")}s`;
}

function openUrl(url) {
  const p = window()?.platform;
  if (p === "windows") exec("cmd", ["/c", "start", "", url]);
  else exec(p === "linux" ? "xdg-open" : "open", [url]);
}

// One status glyph, coloured by the theme's agent colours so it follows light and dark.
function statusIcon(t, status, size = 12) {
  if (status === "running") return svg(SPINNER).size(size).flex_none().text_color(t.working).spin(900);
  const [ch, color] = {
    success: ["✓", t.ansi2], failed: ["✕", t.ansi1], canceled: ["⊘", t.dim], canceling: ["⊘", t.dim],
    skipped: ["»", t.dim], manual: ["▶", t.muted], scheduled: ["◷", t.muted],
  }[status] ?? ["○", t.dim];
  return div().w(size + 2).flex_none().text_size(size - 1).text_color(color).child(ch);
}

const STATUS_TEXT = {
  success: "成功", failed: "失败", running: "运行中", pending: "等待中", created: "已创建", canceled: "已取消",
  skipped: "已跳过", manual: "待手动", scheduled: "已计划", preparing: "准备中", waiting_for_resource: "等资源",
};

export default class GitLab extends View {
  init(_props, cx) {
    this.ctx = null;        // { key, cwd, on, branch, remote, url }
    this.data = null;       // fetchProject result for ctx
    this.error = null;      // GlabError
    this.loading = false;
    this.fetchedAt = 0;
    this.filter = "mine";
    this.expanded = new Set();
    this.seq = 0;
    if (checking()) return;
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
  }

  tick(cx) {
    if (!this.ctx?.remote || this.loading || window()?.visible === false) return;
    const running = this.data?.pipeline && ACTIVE.has(this.data.pipeline.status);
    if (Date.now() - this.fetchedAt >= (running ? RUNNING_MS : IDLE_MS)) this.load(cx);
  }

  // The focused folder changed: find its remote, then load, all in one task.
  retarget(loc, cx) {
    const key = JSON.stringify([loc.on, loc.cwd, loc.branch]);
    if (this.ctx?.key === key) return;
    const sameRepo = this.ctx && this.ctx.cwd === loc.cwd && this.ctx.on === loc.on;
    this.ctx = { key, ...loc, remote: sameRepo ? this.ctx.remote : undefined, url: sameRepo ? this.ctx.url : null };
    if (!sameRepo) { this.data = null; this.error = null; this.expanded.clear(); }
    const seq = ++this.seq;
    this.loading = false;
    if (checking() || !loc.cwd) return;
    cx.spawn(async (cx) => {
      if (this.ctx.remote === undefined) {
        try { Object.assign(this.ctx, await remoteOf(loc.cwd, loc.on)); }
        catch { Object.assign(this.ctx, { url: null, remote: null }); }
        if (seq !== this.seq) return;
        cx.notify();
      }
      await this.fetch(cx, seq);
    });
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
    const list = { mine, review, all: d.mrs }[this.filter];
    const branch = this.ctx?.branch;
    // The current branch's merge request leads.
    const sorted = [...list.filter((m) => m.source === branch), ...list.filter((m) => m.source !== branch)];
    return { list: sorted, counts: { mine: mine.length, review: review.length, all: d.mrs.length } };
  }

  header(t) {
    const d = this.data, title = d?.path ?? this.ctx?.remote?.path ?? "GitLab";
    const iconBtn = (id, child, action) => div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(child);
    const sub = [this.ctx?.branch, this.fetchedAt && this.ctx?.remote ? `${ago(new Date(this.fetchedAt).toISOString())}更新` : null].filter(Boolean).join(" · ");
    return v_flex().flex_none().px(14).py(8).gap(2).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(svg("mods/gitlab/gitlab.svg").size(15).flex_none().text_color(t.blocked))
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(title))
        .when(this.loading, (el) => el.child(svg(SPINNER).size(12).flex_none().text_color(t.dim).spin(900)))
        .when(Boolean(this.ctx?.remote), (el) => el.child(iconBtn("gl-refresh", "⟳", (_e, cx) => this.load(cx))))
        .when(Boolean(d), (el) => el.child(iconBtn("gl-open", "↗", () => openUrl(d.webUrl)))))
      .when(Boolean(sub), (el) => el.child(div().pl(23).text_size(11).text_color(t.dim).truncate().child(sub)));
  }

  section(t, label, right) {
    return h_flex().px(14).pt(12).pb(6).gap(6).items_center()
      .child(div().text_size(11).font_semibold().text_color(t.muted).child(label))
      .child(div().flex_1()).when(Boolean(right), (el) => el.child(right));
  }

  pipeline(t) {
    const p = this.data.pipeline;
    const card = v_flex().mx(10).p(10).gap(8).rounded(8).border_1().border_color(t.border).bg(t.surface);
    if (!p) return card.child(div().text_size(12).text_color(t.dim).child(this.ctx.branch ? `分支 ${this.ctx.branch} 还没有 pipeline` : "没有分支信息"));
    const failedFirst = (jobs) => [...jobs].sort((a, b) => (b.status === "failed") - (a.status === "failed"));
    return card
      .child(h_flex().id("gl-pipe").gap(6).items_center().cursor_pointer().on_click(() => openUrl(p.url))
        .child(statusIcon(t, p.status, 13))
        .child(div().text_size(12).font_semibold().child(STATUS_TEXT[p.status] ?? p.status))
        .child(div().text_size(11).text_color(t.dim).child(`#${p.iid}`))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.dim).child([dur(p.duration), ago(p.created)].filter(Boolean).join(" · "))))
      .child(h_flex().flex_wrap().gap(4).children(p.stages.map((s) => {
        const open = this.expanded.has(s.name);
        return h_flex().id(`gl-stage-${s.name}`).h(22).px(6).gap(4).items_center().rounded(5).cursor_pointer()
          .bg(open ? t.selected : t.raised).hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { open ? this.expanded.delete(s.name) : this.expanded.add(s.name); cx.notify(); })
          .child(statusIcon(t, s.status, 11)).child(div().text_size(11).child(s.name));
      })))
      .children(p.stages.filter((s) => this.expanded.has(s.name)).flatMap((s) => failedFirst(s.jobs).map((j) =>
        h_flex().id(`gl-job-${s.name}-${j.name}`).h(22).px(4).gap(6).items_center().rounded(5).cursor_pointer()
          .hover((st) => st.bg(t.hover)).on_click(() => openUrl(j.url))
          .child(statusIcon(t, j.status, 11))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).child(j.name))
          .child(div().text_size(11).text_color(t.dim).child(dur(j.duration)))
          .child(div().text_size(11).text_color(t.dim).child("↗")))));
  }

  mrList(t) {
    const { list, counts } = this.mrs();
    const tab = (id, label) => {
      const on = this.filter === id;
      return div().id(`gl-f-${id}`).h(20).px(7).flex().items_center().rounded(5).text_size(11).cursor_pointer()
        .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.filter = id; cx.notify(); }).child(`${label} ${counts[id]}`);
    };
    const tabs = h_flex().gap(2).child(tab("mine", "我的")).child(tab("review", "待我审")).child(tab("all", "全部"));
    const me = this.data.me, branch = this.ctx.branch;
    const rows = list.map((m) => {
      const current = m.source === branch;
      const meta = [
        m.pipeline && (STATUS_TEXT[m.pipeline] ?? m.pipeline),
        `评论 ${m.notes}`,
        `批准 ${m.approvals}`,
        m.draft ? "Draft" : null,
        ago(m.updated),
      ].filter(Boolean).join(" · ");
      return v_flex().id(`gl-mr-${m.iid}`).px(10).py(7).gap(2).rounded(7).cursor_pointer()
        .when(current, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click(() => openUrl(m.url))
        .child(h_flex().gap(6).items_center()
          .child(div().text_size(11).text_color(t.dim).flex_none().child(`!${m.iid}`))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(m.draft ? t.muted : t.foreground).child(m.title)))
        .child(h_flex().gap(4).items_center().text_size(11).text_color(t.dim)
          .child(div().min_w(0).truncate().child(`${m.source} → ${m.target}`))
          .when(m.author !== me, (el) => el.child(div().flex_none().child(`· ${m.author}`))))
        .child(h_flex().gap(5).items_center().text_size(11).text_color(t.dim)
          .when(Boolean(m.pipeline), (el) => el.child(statusIcon(t, m.pipeline, 10)))
          .child(div().min_w(0).truncate().child(meta)));
    });
    return v_flex()
      .child(this.section(t, "合并请求", tabs))
      .child(v_flex().px(4).gap(1).children(rows)
        .when(!rows.length, (el) => el.child(div().px(10).py(6).text_size(12).text_color(t.dim).child("没有打开的合并请求"))));
  }

  notice(t, lines) {
    return v_flex().p(14).gap(6).text_size(12).text_color(t.muted).children(lines.filter(Boolean).map((l) =>
      typeof l === "string" ? div().child(l) : l));
  }

  body(t) {
    const ctx = this.ctx, e = this.error;
    if (!ctx?.cwd) return this.notice(t, ["当前没有聚焦的终端目录"]);
    if (ctx.remote === undefined) return this.notice(t, ["读取 git remote…"]);
    if (!ctx.remote) return this.notice(t, [
      "当前目录不是 GitLab 仓库",
      div().text_color(t.dim).truncate().child(ctx.cwd),
      div().text_color(t.dim).truncate().child(`remote: ${ctx.url ?? "(无 origin)"}`),
    ]);
    if (e && !this.data) {
      if (e.kind === "auth") return this.notice(t, [
        "glab 未登录或 token 失效", div().text_color(t.dim).child(ctx.remote.host),
        div().text_color(t.dim).child("在终端运行：glab auth login --hostname " + ctx.remote.host),
      ]);
      if (e.kind === "notfound") return this.notice(t, [e.message, div().text_color(t.dim).child(ctx.url)]);
      return this.notice(t, ["加载失败", div().text_color(t.ansi1).child(e.message.slice(0, 400))]);
    }
    if (!this.data) return this.notice(t, [h_flex().gap(6).items_center()
      .child(svg(SPINNER).size(12).text_color(t.dim).spin(900)).child("加载中…")]);
    return v_flex().pb(12)
      .when(Boolean(e), (el) => el.child(div().mx(10).mt(8).px(8).py(4).rounded(6).bg(t.raised).text_size(11).text_color(t.ansi1)
        .truncate().child(`刷新失败：${e.message}`)))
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
