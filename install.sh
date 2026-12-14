#!/bin/sh
# Install the OpenRig layout into the Herdr app (herdr-app 0.1.21+). Never overwrites: stops if a name is taken.
#   sh install.sh --person <your OpenRig person id> [--name "Your Name"] [--daemon http://127.0.0.1:7433]
# Then: herdr-app check <home>/mods/openrig && herdr-app do layout.switch --name openrig   (ctrl-shift-l switches back)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
daemon=http://127.0.0.1:7433; person=""; name=""
while [ $# -gt 0 ]; do case "$1" in
  --daemon) daemon=$2; shift 2;; --person) person=$2; shift 2;; --name) name=$2; shift 2;;
  *) echo "unknown option $1" >&2; exit 2;; esac; done
[ -n "$person" ] || { echo "Give --person: the OpenRig person whose asks this window shows (rig gate list, or ask your team lead)." >&2; exit 2; }
[ -n "$name" ] || name=$person
for f in layouts/openrig.json themes/openrig.json mods/openrig; do
  [ -e "$home/$f" ] && { echo "$home/$f already exists; remove it or rename this one first (nothing was changed)." >&2; exit 1; }
done
mkdir -p "$home/layouts" "$home/themes" "$home/mods"
cp -R "$here/mods/openrig" "$home/mods/openrig"
cp "$here/themes/openrig.json" "$home/themes/openrig.json"
python3 -I - "$here/layouts/openrig.json" "$home/layouts/openrig.json" "$daemon" "$person" "$name" <<'PY'
import json, sys
src, dst, daemon, person, name = sys.argv[1:6]
lay = json.load(open(src))
def walk(n):
    if isinstance(n, dict):
        p = n.get("props")
        if isinstance(p, dict) and "part" in p:
            p.update(daemon=daemon, person=person, personName=name)
        for v in n.values(): walk(v)
    elif isinstance(n, list):
        for v in n: walk(v)
walk(lay)
json.dump(lay, open(dst, "w"), indent=2)
PY
if [ -e "$home/keys.json" ]; then echo "Your keys.json was left as it was. To add OpenRig's keys (ctrl-j/ctrl-k move, ctrl-enter answers with the recommended option, ctrl-o opens a terminal, ctrl-1..4 switch places), merge the \"layout:openrig\" section of $here/keys.json into it."; else cp "$here/keys.json" "$home/keys.json"; fi
echo "Installed in $home. Next: herdr-app check $home/mods/openrig && herdr-app do layout.switch --name openrig"
echo "This layout's mod reads your OpenRig daemon at $daemon, records answers there, and opens seat terminals with tmux."
