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

## Data collection methodology

### Codex — Real-time rate limits via JSON-RPC

Codex CLI exposes an `app-server` that speaks JSON-RPC. The scanner:

1. Spawns `codex app-server` as a child process
2. Sends `initialize` (JSON-RPC id:0) to handshake
3. Sends `account/rateLimits/read` (JSON-RPC id:1) to fetch live rate data
4. Receives structured response with `primary` (5h window) and `secondary` (weekly window)
5. Each window includes `usedPercent` and `windowDurationMins`
6. Writes result to `~/.claude/hud/codex-usage.json` (cache TTL: 5 min)

This gives **exact** real-time usage percentages — no estimation needed.

```
Codex app-server                    codex-scan.mjs
      │                                  │
      │◀──── initialize ────────────────│
      │───── {capabilities} ──────────▶ │
      │◀──── rateLimits/read ──────────│
      │───── {primary, secondary} ───▶  │──▶ codex-usage.json
```

### Gemini — Estimated from transcript mining

Gemini CLI has **no rate limit API**. Usage is estimated by scanning Claude Code transcripts:

1. Walks all `.jsonl` files in `~/.claude/projects/` (conversation transcripts)
2. For each file, regex-matches Gemini MCP tool calls: `"name":"mcp__*_g__ask_gemini"`
3. For each match, extracts the timestamp from the same JSON line:
   - Tries `"timestamp"`, `"created_at"`, `"ts"` fields
   - Supports both ISO strings and epoch milliseconds
   - Falls back to file modification date (`stat.mtime`) when no timestamp found
4. Buckets each call into `today` / `this month` / `total`
5. Calculates percentage against known free-tier limits:
   - **Daily**: 1,500 RPD (Google AI free tier, Gemini 2.5 Pro)
   - **Monthly**: 50,000 requests (configurable)
6. Writes result to `~/.claude/hud/mcp-counts.json` (cache TTL: 2 min)

```
~/.claude/projects/**/*.jsonl
      │
      ├── session-abc.jsonl ──▶ regex match ──▶ extract timestamp ──▶ bucket
      ├── session-def.jsonl ──▶ regex match ──▶ extract timestamp ──▶ bucket
      └── ...                                                          │
                                                                       ▼
                                                              mcp-counts.json
                                                              {codex:9, gemini:{today:3,month:8,total:8}, context7:39}
```

### Context7 — Cumulative transcript count

Same transcript scan as Gemini, but only tracks total count (no rate limit to estimate against). Matches: `"name":"mcp__*context7*"`

### Why background scanners?

The HUD script runs on every Claude Code statusline refresh (frequently). Scanning transcripts or calling Codex API on each refresh would be too slow. Instead:

- HUD reads from **cache files** (instant, <1ms)
- When cache is stale, spawns scanner as a **detached background process**
- Scanner runs, writes cache, exits — next HUD refresh picks up fresh data
- No blocking, no latency impact on Claude Code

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
