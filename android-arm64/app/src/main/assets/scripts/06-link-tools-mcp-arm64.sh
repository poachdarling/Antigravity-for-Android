#!/usr/bin/env bash
set -euo pipefail

# Links Craft Anything, REA, Camofox, workspace tools & agy-compat into Antigravity (agy) via MCP
# Zero source compilation; runs over prebuilt Node.js v22 LTS linux-arm64.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FORGEDROID_HOME="${HOME}/.forgedroid"
LOCAL_BIN="${HOME}/.local/bin"
AGY_DIR="${HOME}/.gemini/antigravity-cli"
WORKSPACE_DIR="${FORGEDROID_WORKSPACE:-/workspace}"

mkdir -p "$FORGEDROID_HOME" "$LOCAL_BIN" "$AGY_DIR" "${HOME}/.gemini" "$WORKSPACE_DIR/.agy"

if [[ -f "$DIR/forgedroid-mcp-server.mjs" ]]; then
  cp "$DIR/forgedroid-mcp-server.mjs" "$FORGEDROID_HOME/forgedroid-mcp-server.mjs"
  chmod +x "$FORGEDROID_HOME/forgedroid-mcp-server.mjs"
fi

if [[ -f "$DIR/agy-compat.mjs" ]]; then
  cp "$DIR/agy-compat.mjs" "$LOCAL_BIN/agy-compat"
  chmod +x "$LOCAL_BIN/agy-compat"
  echo "[ok] agy-compat CLI wrapper installed at $LOCAL_BIN/agy-compat"
fi

NODE_BIN="$(command -v node || echo /usr/local/bin/node)"
CRAFT_BIN="$(command -v craft-anything || true)"
REA_BIN="$(command -v rea-agents || true)"

python3 - "$AGY_DIR/mcp_config.json" "${HOME}/.gemini/mcp_config.json" "$WORKSPACE_DIR/.agy/mcp.json" "$NODE_BIN" "$FORGEDROID_HOME/forgedroid-mcp-server.mjs" "$WORKSPACE_DIR" "$CRAFT_BIN" "$REA_BIN" <<'PY'
import json, os, sys
paths = sys.argv[1:4]
node_bin, mcp_path, workspace, craft_bin, rea_bin = sys.argv[4:9]

servers = {
    "forgedroid-tools": {
        "command": node_bin,
        "args": [mcp_path],
        "env": {"FORGEDROID_WORKSPACE": workspace},
    }
}
if rea_bin:
    servers["rea"] = {"command": rea_bin, "args": ["mcp"]}
if craft_bin:
    servers["craft-anything"] = {"command": craft_bin, "args": ["mcp"]}

for p in paths:
    data = {}
    if os.path.exists(p):
        try:
            with open(p, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            data = {}
    merged = dict(data.get("mcpServers") or {})
    merged.update(servers)
    data["mcpServers"] = merged
    with open(p, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
        f.write("\n")
    os.chmod(p, 0o600)
PY

cat > "$WORKSPACE_DIR/GEMINI.md" <<'EOF'
# ForgeDroid Linked Tools (ARM64)
- Craft Anything (`craft_study` / `craft-anything`)
- REA (`rea_inspect` / `rea-agents`)
- Camofox (`camofox_snapshot` / `camofox-browser`)
- Workspace (`forgedroid_list_files`, `forgedroid_read_file`)
- OpenAI-compatible CLI wrapper: `agy-compat`
EOF

cat > "$LOCAL_BIN/agy-linked" <<EOF
#!/usr/bin/env bash
export PATH="$HOME/.local/bin:$PATH"
export FORGEDROID_WORKSPACE="$WORKSPACE_DIR"
exec agy --add-dir "$WORKSPACE_DIR" "$@"
EOF
chmod +x "$LOCAL_BIN/agy-linked"

echo "[ok] MCP configs merged, GEMINI.md written, and agy-linked ready."
