// Shared look: status glyphs, time formatting, opening URLs.
import { div, svg } from "gpui-kit";
import { exec, window } from "herdr";

export const ACTIVE = new Set(["running", "pending", "created", "preparing", "waiting_for_resource", "waiting_for_callback"]);
export const SPINNER = "mods/workspace-chrome/spinner.svg";

export function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}

export function dur(sec) {
  if (sec == null) return "";
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, "0")}s`;
}

export function openUrl(url) {
  const p = window()?.platform;
  if (p === "windows") exec("cmd", ["/c", "start", "", url]);
  else exec(p === "linux" ? "xdg-open" : "open", [url]);
}

// One status glyph, coloured by the theme's agent colours so it follows light and dark.
export function statusIcon(t, status, size = 12) {
  if (status === "running") return svg(SPINNER).size(size).flex_none().text_color(t.working).spin(900);
  const [ch, color] = {
    success: ["✓", t.ansi2], failed: ["✕", t.ansi1], canceled: ["⊘", t.dim], canceling: ["⊘", t.dim],
    skipped: ["»", t.dim], manual: ["▶", t.muted], scheduled: ["◷", t.muted],
  }[status] ?? ["○", t.dim];
  return div().w(size + 2).flex_none().text_size(size - 1).text_color(color).child(ch);
}

export const STATUS_TEXT = {
  success: "成功", failed: "失败", running: "运行中", pending: "等待中", created: "已创建", canceled: "已取消",
  skipped: "已跳过", manual: "待手动", scheduled: "已计划", preparing: "准备中", waiting_for_resource: "等资源",
};
