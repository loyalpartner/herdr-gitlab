// Merge request preview, opened as a dialog by link.js.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, TextView } from "gpui-base";
import { props, theme, run, closeOverlay, checking } from "herdr";
import { fetchMr, remoteOf } from "./gitlab.js";
import { SPINNER, ago, dur, openUrl, statusIcon, STATUS_TEXT } from "./ui.js";

const MERGE_STATUS = {
  MERGEABLE: "可合并", CI_STILL_RUNNING: "CI 运行中", CI_MUST_PASS: "CI 须通过", NOT_APPROVED: "待批准",
  DISCUSSIONS_NOT_RESOLVED: "讨论未解决", CONFLICT: "有冲突", NEED_REBASE: "需要 rebase", DRAFT_STATUS: "草稿",
  BLOCKED_STATUS: "被依赖阻塞", CHECKING: "检查中", UNCHECKED: "待检查", REQUESTED_CHANGES: "要求修改",
  JIRA_ASSOCIATION_MISSING: "缺少 Jira", EXTERNAL_STATUS_CHECKS: "外部检查未过", PREPARING: "准备中",
};

export class MrPreview {
  init(p, cx) {
    this.mr = p.mr;            // { host, path, iid, url }
    this.source = p.source;    // { cwd, machine, space } of the clicked terminal
    this.data = null;
    this.error = null;
    this.local = false;        // the clicked terminal is in this project: offer checkout
    if (checking()) return;
    cx.spawn(async (cx) => {
      try { this.data = await fetchMr(this.mr); } catch (e) { this.error = e; }
      cx.notify();
      if (!this.data || this.data.state !== "opened" || !this.source?.cwd) return;
      try {
        const { remote } = await remoteOf(this.source.cwd, this.source.machine);
        this.local = remote?.host === this.mr.host && remote.path.toLowerCase() === this.data.project.toLowerCase();
      } catch { /* not a repo */ }
      cx.notify();
    });
  }

  close() { closeOverlay(props().overlay); }

  checkout() {
    const s = this.source;
    run("tab.new", { space: s.space ?? undefined, folder: s.cwd, name: `!${this.data.iid}`, argv: ["glab", "mr", "checkout", this.data.iid] });
    this.close();
  }

  badge(t, d) {
    const [text, color] = d.draft && d.state === "opened" ? ["草稿", t.muted]
      : { opened: ["打开", t.ansi2], merged: ["已合并", t.ansi5], closed: ["已关闭", t.ansi1], locked: ["已锁定", t.muted] }[d.state] ?? [d.state, t.muted];
    return div().flex_none().px(7).py(1).rounded(5).border_1().border_color(color).text_color(color).text_size(11).child(text);
  }

  chip(t, text, { bg, fg } = {}) {
    return div().flex_none().px(6).py(1).rounded(5).bg(bg ?? t.raised).text_color(fg ?? t.muted).text_size(11).child(text);
  }

  button(t, id, label, action, primary = false) {
    return div().id(id).h(30).px(14).flex().items_center().rounded(7).text_size(12).cursor_pointer()
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .hover((s) => s.opacity(0.85)).on_click(action).child(label);
  }

  details(t, d) {
    const p = d.pipeline;
    const merge = d.state === "opened" ? (d.conflicts ? "有冲突" : MERGE_STATUS[d.mergeStatus]) : null;
    const people = [
      d.reviewers.length ? `审阅 ${d.reviewers.join(", ")}` : "无审阅者",
      d.approvedBy.length ? `已批准 ${d.approvedBy.join(", ")}` : "未批准",
      `评论 ${d.notes}`,
    ].join(" · ");
    return v_flex().flex_none().px(18).pt(16).pb(12).gap(8).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_start()
        .child(div().pt(2).child(this.badge(t, d)))
        .child(div().flex_1().min_w(0).text_size(15).font_semibold().child(`${d.title}`))
        .child(div().id("mr-close").size(24).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.close())
          .child(svg("mods/pane/close.svg").size(12))))
      .child(div().text_size(12).text_color(t.dim).truncate()
        .child(`${d.project} !${d.iid} · ${d.authorName || d.author} · ${ago(d.created)}创建` + (d.merged ? ` · ${ago(d.merged)}合并` : ` · ${ago(d.updated)}更新`)))
      .child(h_flex().gap(8).items_center().text_size(12)
        .child(div().min_w(0).truncate().text_color(t.muted).child(`${d.source} → ${d.target}`))
        .when(Boolean(d.diff), (el) => el
          .child(div().flex_none().text_color(t.ansi2).child(`+${d.diff.additions}`))
          .child(div().flex_none().text_color(t.ansi1).child(`−${d.diff.deletions}`))
          .child(div().flex_none().text_color(t.dim).child(`${d.diff.fileCount} 个文件`))))
      .when(Boolean(p), (el) => el.child(h_flex().id("mr-pipe").gap(6).items_center().flex_wrap().cursor_pointer()
        .on_click(() => openUrl(p.url))
        .child(statusIcon(t, p.status, 12))
        .child(div().text_size(12).child(`Pipeline #${p.iid} ${STATUS_TEXT[p.status] ?? p.status}`))
        .when(p.duration != null, (e) => e.child(div().text_size(11).text_color(t.dim).child(dur(p.duration))))
        .children(p.stages.map((s) => h_flex().h(20).px(5).gap(3).items_center().rounded(5).bg(t.raised)
          .child(statusIcon(t, s.status, 10)).child(div().text_size(11).child(s.name))))))
      .child(h_flex().gap(5).items_center().flex_wrap()
        .when(Boolean(merge), (el) => el.child(this.chip(t, merge, { fg: d.mergeStatus === "MERGEABLE" && !d.conflicts ? t.ansi2 : t.blocked })))
        .children(d.labels.map((l) => this.chip(t, l.title, { bg: l.color, fg: l.textColor })))
        .child(div().text_size(11.5).text_color(t.dim).child(people)));
  }

  render() {
    const t = theme(), d = this.data, e = this.error;
    const root = v_flex().id("mr").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13);
    if (!d) {
      return root.child(v_flex().flex_1().items_center().justify_center().gap(10).p(20).text_size(12).text_color(t.muted)
        .when(!e, (el) => el.child(h_flex().gap(6).items_center().child(svg(SPINNER).size(12).text_color(t.dim).spin(900))
          .child(`加载 !${this.mr.iid}…`)))
        .when(Boolean(e), (el) => el.child(div().text_color(t.ansi1).child(e.message.slice(0, 400))))
        .child(h_flex().gap(8)
          .child(this.button(t, "mr-open", "在浏览器打开", () => { openUrl(this.mr.url); this.close(); }))
          .child(this.button(t, "mr-cancel", "关闭", () => this.close()))));
    }
    const desc = d.description.trim();
    return root
      .child(this.details(t, d))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("mr-desc").absolute().inset_0().overflow_y_scroll().px(18).py(12)
          .child(desc
            ? TextView.markdown("mr-desc-md", desc).selectable(true).raw_html(false).on_link_click((url) => openUrl(url))
            : div().text_size(12).text_color(t.dim).child("没有描述")))
        .child(Scrollbar.vertical("mr-desc").absolute().inset_0()))
      .child(h_flex().flex_none().px(18).py(10).gap(8).justify_end().border_t(1).border_color(t.border)
        .when(this.local, (el) => el.child(this.button(t, "mr-checkout", "在新 tab 检出", () => this.checkout())))
        .child(this.button(t, "mr-open", "在浏览器打开", () => { openUrl(d.url); this.close(); }, true)));
  }
}
