// GitLab mod: the side panel, or a merge request preview when opened with props.mr (link.js).
import { View } from "gpui-kit";
import { props } from "herdr";
import { Panel } from "./panel.js";
import { MrPreview } from "./mr.js";

export default class GitLab extends View {
  init(_props, cx) {
    const p = props();
    this.impl = p?.mr ? new MrPreview() : new Panel();
    this.impl.init(p, cx);
  }

  render(cx) {
    return this.impl.render(cx);
  }
}
