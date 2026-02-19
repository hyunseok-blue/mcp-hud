#!/usr/bin/env bash
set -euo pipefail

# ─────────────────────────────────────────────
#  MCP HUD — One-click installer
#  Installs to ~/.claude/mcp-hud/ and registers
#  the statusLine in Claude Code settings.
# ─────────────────────────────────────────────

INSTALL_DIR="$HOME/.claude/mcp-hud"
SETTINGS_FILE="$HOME/.claude/settings.json"
CACHE_DIR="$HOME/.claude/hud"
REPO_URL="https://github.com/hyunseok-blue/mcp-hud.git"

echo ""
echo "  ╔══════════════════════════════════════╗"
echo "  ║       MCP HUD — Installer            ║"
echo "  ╚══════════════════════════════════════╝"
echo ""

# ── 1. Prerequisites ─────────────────────────

if ! command -v node &>/dev/null; then
  echo "  ✗ Node.js is required but not installed."
  echo "    Install from: https://nodejs.org/"
  exit 1
fi

NODE_MAJOR=$(node -v | sed 's/v//' | cut -d. -f1)
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "  ✗ Node.js 18+ required (found $(node -v))"
  exit 1
fi
echo "  ✓ Node.js $(node -v)"

if ! command -v git &>/dev/null; then
  echo "  ✗ git is required but not installed."
  exit 1
fi

# ── 2. Optional tool detection ───────────────

if command -v codex &>/dev/null; then
  echo "  ✓ Codex CLI — rate limit tracking enabled"
else
  echo "  ○ Codex CLI not found — rate limits will be disabled"
  echo "    (install: npm i -g @openai/codex)"
fi

if command -v gemini &>/dev/null; then
  echo "  ✓ Gemini CLI detected"
else
  echo "  ○ Gemini CLI not found"
  echo "    (install: npm i -g @google/gemini-cli)"
fi

# ── 3. Install or update ────────────────────

echo ""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "  → Updating existing installation..."
  cd "$INSTALL_DIR"
  git pull --ff-only 2>/dev/null || {
    echo "  ⚠ Pull failed — reinstalling..."
    cd "$HOME"
    rm -rf "$INSTALL_DIR"
    git clone "$REPO_URL" "$INSTALL_DIR"
  }
elif [ -f "$SCRIPT_DIR/mcp-hud.mjs" ] && [ "$SCRIPT_DIR" != "$INSTALL_DIR" ]; then
  # Running from a cloned repo — copy files
  echo "  → Installing from local source..."
  mkdir -p "$INSTALL_DIR/lib" "$INSTALL_DIR/examples"
  cp "$SCRIPT_DIR/mcp-hud.mjs" "$INSTALL_DIR/"
  cp "$SCRIPT_DIR/lib/"* "$INSTALL_DIR/lib/"
  for f in README.md LICENSE; do
    [ -f "$SCRIPT_DIR/$f" ] && cp "$SCRIPT_DIR/$f" "$INSTALL_DIR/"
  done
  [ -d "$SCRIPT_DIR/examples" ] && cp "$SCRIPT_DIR/examples/"* "$INSTALL_DIR/examples/" 2>/dev/null || true
  # Init git so future runs can update
  (cd "$INSTALL_DIR" && git init -q && git remote add origin "$REPO_URL" 2>/dev/null || true)
elif [ "$SCRIPT_DIR" = "$INSTALL_DIR" ]; then
  echo "  ✓ Already installed at $INSTALL_DIR"
else
  echo "  → Cloning to $INSTALL_DIR..."
  git clone "$REPO_URL" "$INSTALL_DIR"
fi

chmod +x "$INSTALL_DIR/mcp-hud.mjs"

# ── 4. Cache directory ──────────────────────

mkdir -p "$CACHE_DIR"
echo "  ✓ Cache directory: $CACHE_DIR"

# ── 5. Register in Claude Code settings ─────

STATUSLINE_CMD="node $INSTALL_DIR/mcp-hud.mjs"

if [ -f "$SETTINGS_FILE" ]; then
  if grep -q '"statusLine"' "$SETTINGS_FILE" 2>/dev/null; then
    CURRENT=$(node -e "
      try {
        const s = JSON.parse(require('fs').readFileSync('$SETTINGS_FILE','utf-8'));
        console.log(s.statusLine?.command || '');
      } catch { console.log(''); }
    " 2>/dev/null || echo "")

    if [ "$CURRENT" = "$STATUSLINE_CMD" ]; then
      echo "  ✓ statusLine already configured"
    else
      echo ""
      echo "  ⚠ statusLine already set to:"
      echo "    $CURRENT"
      echo ""
      echo "  To use MCP HUD, update ~/.claude/settings.json:"
      echo "    \"statusLine\": { \"command\": \"$STATUSLINE_CMD\" }"
    fi
  else
    # Merge statusLine into existing settings
    node -e "
      const fs = require('fs');
      const s = JSON.parse(fs.readFileSync('$SETTINGS_FILE','utf-8'));
      s.statusLine = { command: '$STATUSLINE_CMD' };
      fs.writeFileSync('$SETTINGS_FILE', JSON.stringify(s, null, 2) + '\n');
    " 2>/dev/null && echo "  ✓ statusLine registered in settings.json" || {
      echo "  ⚠ Could not auto-register. Add manually:"
      echo "    \"statusLine\": { \"command\": \"$STATUSLINE_CMD\" }"
    }
  fi
else
  # Create fresh settings.json
  mkdir -p "$(dirname "$SETTINGS_FILE")"
  cat > "$SETTINGS_FILE" <<EOJSON
{
  "statusLine": {
    "command": "$STATUSLINE_CMD"
  }
}
EOJSON
  echo "  ✓ Created settings.json with statusLine"
fi

# ── Done ────────────────────────────────────

echo ""
echo "  ══════════════════════════════════════"
echo "  ✅ MCP HUD installed!"
echo ""
echo "  Restart Claude Code to see the HUD."
echo ""
echo "  Output format:"
echo "    Cx:5h:4%·wk:2%(9) Gm:d:2%·mo:0%(8) C7:39"
echo "  ══════════════════════════════════════"
echo ""
