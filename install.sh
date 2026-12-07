#!/bin/sh
# 安装 GitLab 面板到 Herdr.app：同步 mod，并准备带 GitLab 按钮的 my-main 布局。
# Herdr 的热重载不跟随软链，所以 mod 以真实目录同步过去。
set -e

HOME_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
SRC="$(cd "$(dirname "$0")" && pwd)/mods/gitlab"
DEST="$HOME_DIR/mods/gitlab"

[ -L "$DEST" ] && rm "$DEST"
mkdir -p "$DEST"
rsync -a --delete --exclude gpui-kit.d.ts --exclude jsconfig.json "$SRC/" "$DEST/"
herdr-app check "$DEST"

# 右上角按钮：复制内置 tabs 为 my-tabs，加一个 GitLab 按钮（已存在则跳过）。
if [ ! -d "$HOME_DIR/mods/my-tabs" ]; then
  herdr-app do mod.clone '{"name":"tabs","as":"my-tabs"}' >/dev/null
  python3 - "$HOME_DIR/mods/my-tabs/main.js" <<'EOF'
import sys
p = sys.argv[1]; s = open(p).read()
a = 'const enabled = shared("workspace.panels") ?? ["files", "changes"];'
b = '.when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))'
assert a in s and b in s, "tabs mod 结构变了，请手动加按钮"
s = s.replace(a, 'const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "gitlab"];')
s = s.replace(b, b + '\n      .child(panelButton("gitlab", "GitLab", "mods/gitlab/gitlab.svg"))')
open(p, "w").write(s)
EOF
  herdr-app check "$HOME_DIR/mods/my-tabs"
fi

# 右侧面板：复制内置 main 为 my-main，换用 my-tabs，并在 panel-body 里加 gitlab 块（已存在则跳过）。
if [ ! -f "$HOME_DIR/layouts/my-main.json" ]; then
  herdr-app do layout.clone '{"name":"main","as":"my-main"}' >/dev/null
  python3 - "$HOME_DIR/layouts/my-main.json" <<'EOF'
import json, sys
p = sys.argv[1]; L = json.load(open(p))
def walk(n):
    yield n
    for c in n.get("children", []): yield from walk(c)
for n in walk(L):
    if n.get("id") == "tabs": n["content"]["mod"] = "my-tabs"
    if n.get("id") == "panel-body" and not any(c.get("id") == "gitlab" for c in n["children"]):
        n["children"].append({"id": "gitlab", "type": "block", "content": {"mod": "gitlab"}})
json.dump(L, open(p, "w"), indent=2, ensure_ascii=False)
EOF
fi

echo "已安装。布局 my-main 带 GitLab 按钮；ctrl-shift-l 可切换布局。"
