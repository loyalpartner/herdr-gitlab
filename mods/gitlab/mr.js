// Merge request preview, opened as a dialog by link.js.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, TextView } from "gpui-base";
import { props, theme, run, closeOverlay, checking } from "herdr";
import { fetchMr, remoteOf } from "./gitlab.js";
import { SPINNER, ago, dur, openUrl, icon, tint, statusPill, stageBar, iconButton, avatar } from "./ui.js";

const LABELS_SHOWN = 5;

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

  stateStyle(t, d) {
    if (d.state === "opened" && d.draft) return { name: "mr-draft", text: "草稿", color: t.muted };
    return {
      opened: { name: "mr-open", text: "打开", color: t.ansi2 },
      merged: { name: "mr-merged", text: "已合并", color: t.ansi5 },
      closed: { name: "mr-closed", text: "已关闭", color: t.ansi1 },
      locked: { name: "lock", text: "已锁定", color: t.muted },
    }[d.state] ?? { name: "mr-open", text: d.state, color: t.muted };
  }

  chip(t, text, { bg, fg, mono } = {}) {
    return div().flex_none().h(22).px(8).flex().items_center().rounded(6).bg(bg ?? t.raised).text_color(fg ?? t.muted)
      .text_size(11.5).when(Boolean(mono), (el) => el.font_family("JetBrains Mono").text_size(11)).child(text);
  }

  button(t, id, label, iconName, action, primary = false) {
    return h_flex().id(id).h(32).px(14).gap(6).items_center().rounded(8).text_size(12.5).font_medium().cursor_pointer()
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.88)))
      .when(!primary, (el) => el.border_1().border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .on_click(action)
      .when(Boolean(iconName), (el) => el.child(icon(iconName, 14, primary ? t.solid_foreground : t.muted)))
      .child(label);
  }

  // One "label: value" row of the info grid.
  row(t, label, value) {
    // Labels sit on the first line when a value wraps.
    return h_flex().min_h(28).py(3).gap(12).items_start()
      .child(div().w(64).flex_none().pt(3).text_size(12).text_color(t.dim).child(label))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center().flex_wrap()
        .when(Array.isArray(value), (el) => el.children(value)).when(!Array.isArray(value), (el) => el.child(value)));
  }

  people(t, names, empty) {
    if (!names.length) return div().text_size(12).text_color(t.dim).child(empty);
    return h_flex().gap(10).flex_wrap().children(names.map((n) =>
      h_flex().gap(5).items_center().child(avatar(t, n, 18)).child(div().text_size(12).child(n))));
  }

  head(t, d) {
    const st = this.stateStyle(t, d);
    return v_flex().flex_none().px(24).pt(18).pb(16).gap(10)
      .child(h_flex().gap(8).items_center()
        .child(h_flex().h(24).pl(7).pr(9).gap(5).items_center().rounded(12).bg(tint(st.color))
          .child(icon(st.name, 13, st.color)).child(div().text_size(12).font_medium().text_color(st.color).child(st.text)))
        .child(div().min_w(0).truncate().text_size(12).text_color(t.dim).child(`${d.project}  !${d.iid}`))
        .child(div().flex_1())
        .child(iconButton(t, "mr-close", "close", () => this.close(), { size: 28 })))
      .child(div().text_size(17).font_semibold().line_height(1.35).child(d.title))
      .child(h_flex().gap(8).items_center()
        .child(avatar(t, d.authorName || d.author, 22))
        .child(div().text_size(12.5).font_medium().child(d.authorName || d.author))
        .child(div().min_w(0).truncate().text_size(12).text_color(t.dim)
          .child(`${ago(d.created)}创建` + (d.merged ? ` · ${ago(d.merged)}合并` : ` · ${ago(d.updated)}更新`))));
  }

  info(t, d) {
    const p = d.pipeline;
    const merge = d.state === "opened" ? (d.conflicts ? "CONFLICT" : d.mergeStatus) : null;
    // Green: ready. Red: broken. Amber: someone has to act. Grey: wait.
    const mergeColor = merge === "MERGEABLE" ? t.ansi2 : merge === "CONFLICT" ? t.ansi1
      : ["CHECKING", "UNCHECKED", "CI_STILL_RUNNING", "PREPARING"].includes(merge) ? t.muted : t.ansi3;
    const total = d.diff ? d.diff.additions + d.diff.deletions : 0;
    return v_flex().flex_none().mx(24).px(14).py(8).rounded(10).bg(t.surface).border_1().border_color(t.border)
      .child(this.row(t, "分支", [
        icon("branch", 12, t.dim), this.chip(t, d.source, { mono: true }),
        icon("arrow", 12, t.dim), this.chip(t, d.target, { mono: true }),
      ]))
      .when(Boolean(d.diff), (el) => el.child(this.row(t, "变更", [
        div().text_size(12).font_medium().text_color(t.ansi2).child(`+${d.diff.additions}`),
        div().text_size(12).font_medium().text_color(t.ansi1).child(`−${d.diff.deletions}`),
        h_flex().w(56).h(6).rounded(3).overflow_hidden().bg(t.border)
          .when(total > 0, (b) => b.child(div().h_full().w(56 * d.diff.additions / total).bg(t.ansi2))
            .child(div().h_full().flex_1().bg(t.ansi1))),
        div().text_size(12).text_color(t.dim).child(`${d.diff.fileCount} 个文件`),
      ])))
      .when(Boolean(p), (el) => el.child(h_flex().id("mr-pipe").cursor_pointer().on_click(() => openUrl(p.url))
        .child(this.row(t, "Pipeline", [
          statusPill(t, p.status),
          div().text_size(12).text_color(t.dim).child(`#${p.iid}${p.duration != null ? " · " + dur(p.duration) : ""}`),
          div().w(120).child(stageBar(t, p.stages)),
          icon("external", 12, t.dim),
        ]))))
      .when(Boolean(merge) || d.labels.length > 0, (el) => el.child(this.row(t, d.labels.length && !merge ? "标签" : "状态", [
        ...(merge ? [this.chip(t, MERGE_STATUS[merge] ?? merge, { bg: tint(mergeColor), fg: mergeColor })] : []),
        ...d.labels.slice(0, LABELS_SHOWN).map((l) => this.chip(t, l.title, { bg: l.color, fg: l.textColor })),
        ...(d.labels.length > LABELS_SHOWN ? [this.chip(t, `+${d.labels.length - LABELS_SHOWN}`)] : []),
      ])))
      .child(this.row(t, "审阅", [
        this.people(t, d.reviewers, "无审阅者"),
        div().text_size(12).text_color(t.border).child("|"),
        d.approvedBy.length
          ? h_flex().gap(5).items_center().child(icon("approved", 12, t.ansi2)).child(this.people(t, d.approvedBy, ""))
          : div().text_size(12).text_color(t.dim).child("未批准"),
      ]));
  }

  footer(t, d) {
    return h_flex().flex_none().px(24).py(14).gap(8).items_center().border_t(1).border_color(t.border)
      .child(h_flex().gap(5).items_center().text_size(12).text_color(t.dim)
        .child(icon("comment", 13, t.dim)).child(`${d.notes} 条评论`))
      .child(div().flex_1())
      .when(this.local, (el) => el.child(this.button(t, "mr-checkout", "在新 tab 检出", "checkout", () => this.checkout())))
      .child(this.button(t, "mr-open", "在浏览器打开", "external", () => { openUrl(d.url); this.close(); }, true));
  }

  render() {
    const t = theme(), d = this.data, e = this.error;
    const root = v_flex().id("mr").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13);
    if (!d) {
      return root.child(v_flex().flex_1().items_center().justify_center().gap(10).p(24)
        .child(div().size(44).rounded(12).bg(t.raised).flex().items_center().justify_center()
          .child(e ? icon("alert", 20, t.ansi1) : svg(SPINNER).size(20).text_color(t.dim).spin(900)))
        .child(div().text_size(13).font_medium().child(e ? "加载失败" : `加载 !${this.mr.iid}…`))
        .when(Boolean(e), (el) => el.child(div().max_w(480).text_size(12).text_color(t.dim).child(e.message.slice(0, 300))))
        .child(h_flex().pt(8).gap(8)
          .child(this.button(t, "mr-cancel", "关闭", null, () => this.close()))
          .child(this.button(t, "mr-open", "在浏览器打开", "external", () => { openUrl(this.mr.url); this.close(); }, true))));
    }
    const desc = d.description.trim();
    return root
      .child(this.head(t, d))
      .child(this.info(t, d))
      .child(div().flex_1().min_h(0).relative().mt(12)
        .child(v_flex().id("mr-desc").absolute().inset_0().overflow_y_scroll().px(24).pt(4).pb(16)
          .child(desc
            ? TextView.markdown("mr-desc-md", desc).selectable(true).raw_html(false).on_link_click((url) => openUrl(url))
            : div().text_size(12.5).text_color(t.dim).child("没有描述")))
        .child(Scrollbar.vertical("mr-desc").absolute().inset_0()))
      .child(this.footer(t, d));
  }
}
