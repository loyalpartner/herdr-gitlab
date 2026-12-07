// Cmd/Ctrl-click on a GitLab merge request link: preview it in a dialog.
// Only hosts glab is logged in to; anything else goes on to the browser.
import { exec, openOverlay } from "herdr";
import { parseMrUrl } from "./gitlab.js";

const authed = new Map(); // host -> Promise<boolean>

function loggedIn(host) {
  if (!authed.has(host)) {
    const check = exec("glab", ["auth", "status", "--hostname", host], { timeout: 5000 })
      .then((r) => r.code === 0, () => false);
    authed.set(host, check);
    // A failed check is retried next time: the person may log in meanwhile.
    check.then((ok) => { if (!ok) authed.delete(host); });
  }
  return authed.get(host);
}

export async function handleLink({ link, source }) {
  if (link.kind !== "url") return "pass";
  const mr = parseMrUrl(link.url);
  if (!mr || !(await loggedIn(mr.host))) return "pass";
  openOverlay({
    mod: "gitlab", kind: "dialog", width: 720, height: 0.8,
    props: { mr, source: { cwd: source.cwd, machine: source.machine, space: source.space } },
  });
  return "handled";
}
