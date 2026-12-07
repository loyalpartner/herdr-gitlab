// Cmd/Ctrl-click on a GitLab merge request link: preview it in a dialog.
// Only hosts glab is logged in to; anything else goes on to the browser.
import { openOverlay } from "herdr";
import { parseMrUrl, loggedIn } from "./gitlab.js";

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
