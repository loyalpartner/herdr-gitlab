// Shared look: icons, status colours, small components, time formatting, opening URLs.
// Everything takes colours from theme() so light and dark both work.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, window } from "herdr";

export const ACTIVE = new Set(["running", "pending", "created", "preparing", "waiting_for_resource", "waiting_for_callback", "canceling"]);
export const SPINNER = "mods/workspace-chrome/spinner.svg";

export const icon = (name, size, color) => svg(`mods/gitlab/icons/${name}.svg`).size(size).flex_none().text_color(color);

// `#rrggbb` + alpha, for tinted backgrounds.
export const tint = (color, alpha = 0.14) => /^#[0-9a-f]{6}$/i.test(color)
  ? color + Math.round(alpha * 255).toString(16).padStart(2, "0") : color;

export const STATUS_TEXT = {
  success: "成功", failed: "失败", running: "运行中", pending: "等待中", created: "已创建", canceled: "已取消",
  canceling: "取消中", skipped: "已跳过", manual: "待手动", scheduled: "已计划", preparing: "准备中",
  waiting_for_resource: "等资源", waiting_for_callback: "等回调",
};

export function statusColor(t, status) {
  if (status === "success") return t.ansi2;
  if (status === "failed") return t.ansi1;
  if (status === "running") return t.working;
  if (status === "manual" || status === "scheduled") return t.ansi3;
  return t.dim;
}

export function statusIcon(t, status, size = 14) {
  const color = statusColor(t, status);
  if (status === "running") return svg(SPINNER).size(size).flex_none().text_color(color).spin(900);
  const name = { success: "success", failed: "failed", canceled: "canceled", canceling: "canceled", skipped: "skipped",
    manual: "manual", scheduled: "scheduled" }[status] ?? "pending";
  return icon(name, size, color);
}

// A coloured status pill: icon + label on a tint of the status colour.
export function statusPill(t, status, label) {
  const color = statusColor(t, status);
  return h_flex().flex_none().h(22).pl(6).pr(8).gap(5).items_center().rounded(11).bg(tint(color))
    .child(statusIcon(t, status, 13))
    .child(div().text_size(11.5).font_medium().text_color(color).child(label ?? STATUS_TEXT[status] ?? status));
}

// The stages of a pipeline as one segmented bar, each segment in its status colour.
export function stageBar(t, stages, height = 4) {
  return h_flex().w_full().h(height).gap(2).children(stages.map((s) =>
    div().flex_1().h_full().rounded(height / 2).bg(s.status === "created" || s.status === "pending" ? t.border : statusColor(t, s.status))
      .when(s.status === "running", (el) => el.loop("opacity", { from: 0.45, to: 1, period: 1200 }))));
}

export function iconButton(t, id, name, action, { size = 26, iconSize = 14, title } = {}) {
  return div().id(id).size(size).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
    .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click(action).child(svg(`mods/gitlab/icons/${name}.svg`).size(iconSize));
}

// A macOS-style segmented control.
export function segmented(t, id, items, value, onPick) {
  return h_flex().flex_none().p(2).gap(2).rounded(8).bg(t.raised).children(items.map((it) => {
    const on = it.id === value;
    return h_flex().id(`${id}-${it.id}`).h(22).px(8).gap(4).items_center().rounded(6).cursor_pointer().text_size(11.5)
      .when(on, (el) => el.bg(t.background).shadow_xs().text_color(t.foreground).font_medium())
      .when(!on, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
      .on_click((_e, cx) => onPick(it.id, cx))
      .child(it.label)
      .when(it.count != null, (el) => el.child(div().text_size(10.5).text_color(on ? t.muted : t.dim).child(String(it.count))));
  }));
}

// A round initial avatar whose colour follows the name.
export function avatar(t, name, size = 22) {
  const palette = [t.ansi1, t.ansi2, t.ansi3, t.ansi4, t.ansi5, t.ansi6];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const color = palette[h % palette.length];
  return div().size(size).flex_none().rounded_full().flex().items_center().justify_center()
    .bg(tint(color, 0.2)).text_color(color).text_size(size * 0.48).font_semibold()
    .child([...name][0]?.toUpperCase() ?? "?");
}

export function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return new Date(iso).toLocaleDateString();
}

// A pipeline cancelled before it ran reports 0: show nothing rather than "0s".
export function dur(sec) {
  if (!sec) return "";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  return m < 60 ? `${m}m ${String(sec % 60).padStart(2, "0")}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

// Text to the system clipboard (the herdr module has no clipboard call).
export function copyText(text) {
  const p = window()?.platform;
  const cmd = p === "windows" ? "clip" : p === "linux" ? "(wl-copy || xclip -selection clipboard) 2>/dev/null" : "pbcopy";
  return exec("sh", ["-c", `printf %s "$1" | ${cmd}`, "sh", text]);
}

export function openUrl(url) {
  const p = window()?.platform;
  if (p === "windows") exec("cmd", ["/c", "start", "", url]);
  else exec(p === "linux" ? "xdg-open" : "open", [url]);
}
