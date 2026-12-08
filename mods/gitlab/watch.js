// Pipeline completion notices. A pipeline the panel has seen running is followed until it ends,
// also after the panel moved on to another repo or Herdr restarted; then a toast reports it.
import { notify, playSound, settings, window } from "herdr";
import { fetchPipeline } from "./gitlab.js";
import { ACTIVE, STATUS_TEXT, dur } from "./ui.js";

const POLL_MS = 15000, MAX_AGE_MS = 6 * 3600 * 1000, MAX_WATCHED = 20, MAX_NOTICES = 20;
const LEVEL = { success: "success", failed: "error", canceled: "warning", manual: "warning" };

function loadMap(name) {
  try { return new Map(JSON.parse(localStorage.getItem(name) ?? "[]")); } catch { return new Map(); }
}

export class Watcher {
  constructor() {
    this.watched = loadMap("watch");   // [on, host, path, branch] -> { on, host, path, branch, iid, since }
    this.busy = false;
    this.polledAt = 0;
  }

  save() {
    try { localStorage.setItem("watch", JSON.stringify([...this.watched])); } catch { /* full or unavailable */ }
  }

  // The newest pipeline of a branch, as just fetched: follow it while it runs, report it when it ends.
  seen(w, p) {
    const key = JSON.stringify([w.on, w.host, w.path, w.branch]);
    const known = this.watched.get(key);
    if (ACTIVE.has(p.status)) {
      if (known?.iid === p.iid) return;
      this.watched.delete(key);
      this.watched.set(key, { on: w.on, host: w.host, path: w.path, branch: w.branch, iid: p.iid, since: Date.now() });
      while (this.watched.size > MAX_WATCHED) this.watched.delete(this.watched.keys().next().value);
    } else {
      // Not followed: it ended before anyone looked, nothing to report.
      if (!known) return;
      this.watched.delete(key);
      this.report(known, p);
    }
    this.save();
  }

  report(w, p) {
    // The toast's action is a bare command name: keep the URL under an id, in localStorage so any
    // copy of the panel (a new one after a layout switch) can answer the click.
    const notices = loadMap("notices");
    const id = String(Math.max(Date.now(), ...[...notices.keys()].map((k) => Number(k) + 1)));
    notices.set(id, p.url);
    while (notices.size > MAX_NOTICES) notices.delete(notices.keys().next().value);
    try { localStorage.setItem("notices", JSON.stringify([...notices])); } catch { /* full or unavailable */ }
    notify({
      title: `${w.path.split("/").pop()} · Pipeline ${STATUS_TEXT[p.status] ?? p.status}`,
      body: [w.branch, `#${p.iid}`, dur(p.duration)].filter(Boolean).join(" · "),
      level: LEVEL[p.status] ?? "info",
      action: { name: `gitlab.open-${id}` },
    });
    // The toast is enough while Herdr is in front; a sound when it isn't, as for agents.
    if (!window()?.active && settings()?.sounds?.enabled !== false) playSound(p.status === "success" ? "done" : "blocked");
  }

  urlOf(command) {
    const m = /^open-(\d+)$/.exec(command);
    return m ? loadMap("notices").get(m[1]) ?? null : null;
  }

  due() {
    return !this.busy && this.watched.size > 0 && Date.now() - this.polledAt >= POLL_MS;
  }

  // Check every followed pipeline but `skip` (the one the panel is refreshing itself).
  async poll(skip) {
    if (!this.due()) return;
    this.busy = true;
    try {
      for (const [key, w] of [...this.watched]) {
        if (key === skip) continue;
        if (Date.now() - w.since > MAX_AGE_MS) { this.watched.delete(key); this.save(); continue; }
        try {
          const p = await fetchPipeline({ host: w.host, path: w.path, ref: w.branch, on: w.on });
          if (p) this.seen(w, p);
        } catch { /* offline or logged out: try again next round */ }
      }
    } finally {
      this.polledAt = Date.now();
      this.busy = false;
    }
  }
}
