# MCP HUD

> Real-time MCP provider usage for Claude Code statusline

![Node.js](https://img.shields.io/badge/Node.js-18%2B-green)
![License](https://img.shields.io/badge/License-MIT-blue)
![Claude Code](https://img.shields.io/badge/Claude_Code-statusline-purple)

Shows **Codex rate limits**, **Gemini usage estimates**, and **Context7 call counts** directly in your Claude Code statusline.

```
[OMC v4.2.15 | ...] | Cx:5h:4%·wk:2%(9) Gm:d:2%·mo:0%(8) C7:39
```

## Features

| Provider | What's shown | Source |
|----------|-------------|--------|
| **Codex** | Real-time rate limit % (5h window + weekly) + call count | `codex app-server` JSON-RPC |
| **Gemini** | Estimated daily % · monthly % + total call count | Transcript scan vs known free-tier limits |
| **Context7** | Cumulative call count | Transcript scan |

### Output format

```
Cx:5h:4%·wk:2%(9)    — Codex: 4% of 5-hour window, 2% of weekly, 9 calls total
Gm:d:2%·mo:0%(8)     — Gemini: 2% of daily limit, 0% of monthly, 8 calls total
C7:39                 — Context7: 39 calls total
```

## Installation

### Quick install

```bash
git clone https://github.com/hyunseok-blue/mcp-hud.git
cd mcp-hud && bash install.sh
```

### Manual install

```bash
git clone https://github.com/hyunseok-blue/mcp-hud.git ~/.claude/mcp-hud
chmod +x ~/.claude/mcp-hud/mcp-hud.mjs
```

Add to `~/.claude/settings.json`:

```json
{
  "statusLine": {
    "command": "node ~/.claude/mcp-hud/mcp-hud.mjs"
  }
}
```

## How it works

```
┌──────────────┐     ┌───────────────┐     ┌─────────────┐
│  mcp-hud.mjs │────▶│ lib/mcp-scan  │────▶│ .jsonl files │
│  (main HUD)  │     │ (background)  │     │ (transcripts)│
│              │     └───────────────┘     └─────────────┘
│              │     ┌───────────────┐     ┌─────────────┐
│              │────▶│ lib/codex-scan│────▶│codex app-srv│
│              │     │ (background)  │     │ (JSON-RPC)  │
└──────┬───────┘     └───────────────┘     └─────────────┘
       │
       ▼
  ┌──────────┐
  │ OMC HUD? │──yes──▶ Wrap OMC output + append MCP segment
  │          │──no───▶ Standalone: print [MCP] segment
  └──────────┘
```

Background scanners write to `~/.claude/hud/` cache files and are spawned lazily when the cache is stale. The HUD reads from cache and never blocks.

## OMC users vs Standalone

| | OMC installed | Standalone |
|---|---|---|
| **Output** | OMC HUD + MCP segment appended | `[MCP] Cx:... Gm:... C7:...` |
| **Setup** | Same `settings.json` entry | Same `settings.json` entry |
| **Detection** | Auto-detects OMC plugin cache | Falls back to standalone |

The HUD automatically wraps the OMC HUD when oh-my-claudecode is installed. No extra configuration needed.

## Configuration

Environment variables (all optional):

| Variable | Default | Description |
|----------|---------|-------------|
| `MCP_HUD_CACHE_DIR` | `~/.claude/hud` | Cache file directory |
| `MCP_HUD_CODEX_TTL` | `300000` (5 min) | Codex cache staleness threshold (ms) |
| `MCP_HUD_MCP_TTL` | `120000` (2 min) | MCP scan cache staleness threshold (ms) |
| `MCP_HUD_GEMINI_DAILY_LIMIT` | `1500` | Gemini daily request limit for % calc |
| `MCP_HUD_GEMINI_MONTHLY_LIMIT` | `50000` | Gemini monthly request limit for % calc |

## Requirements

- **Node.js 18+** (required)
- **Claude Code** (required)
- **Codex CLI** (optional — enables real-time rate limit display)
  ```bash
  npm i -g @openai/codex
  ```
- **Gemini CLI** (optional — calls are tracked from transcripts regardless)
  ```bash
  npm i -g @google/gemini-cli
  ```

## Gemini usage estimation

Since Gemini CLI doesn't expose a rate limit API like Codex, usage is **estimated** by counting tool calls in Claude Code transcript files against known free-tier limits:

- **Daily limit**: 1,500 RPD (Google AI free tier, Gemini 2.5 Pro)
- **Monthly reset**: 1st of each month

Timestamps are extracted from JSONL transcript entries when available, with file modification date as fallback.

## File structure

```
mcp-hud/
├── mcp-hud.mjs          # Main HUD entry point
├── lib/
│   ├── mcp-scan.mjs     # MCP call counter (daily/monthly for Gemini)
│   └── codex-scan.mjs   # Codex rate limit scanner (JSON-RPC)
├── install.sh            # One-click installer
├── examples/
│   └── settings.json     # Claude Code settings example
├── LICENSE               # MIT
└── README.md
```

## License

MIT
