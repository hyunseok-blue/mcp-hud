#!/usr/bin/env node
/**
 * MCP HUD - Claude Code MCP Provider Usage HUD
 *
 * Shows real-time Codex/Gemini/Context7 MCP usage in Claude Code statusline.
 * Works standalone or as a wrapper for oh-my-claudecode (OMC) HUD.
 *
 * Usage:
 *   echo '{"transcript_path":"..."}' | node mcp-hud.mjs
 *
 * Environment variables:
 *   MCP_HUD_CACHE_DIR          Cache directory (default: ~/.claude/hud)
 *   MCP_HUD_CODEX_TTL          Codex cache TTL in ms (default: 300000)
 *   MCP_HUD_MCP_TTL            MCP scan cache TTL in ms (default: 120000)
 *   MCP_HUD_GEMINI_DAILY_LIMIT Gemini daily request limit (default: 1500)
 *   MCP_HUD_GEMINI_MONTHLY_LIMIT Gemini monthly limit (default: 50000)
 */

import { existsSync, readdirSync, readFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ── Configuration ───────────────────────────────────────────────
const home = homedir();
const CACHE_DIR = process.env.MCP_HUD_CACHE_DIR || join(home, ".claude/hud");
const CODEX_CACHE_TTL_MS = parseInt(process.env.MCP_HUD_CODEX_TTL || "300000", 10);
const MCP_CACHE_TTL_MS = parseInt(process.env.MCP_HUD_MCP_TTL || "120000", 10);
const GEMINI_DAILY_LIMIT = parseInt(process.env.MCP_HUD_GEMINI_DAILY_LIMIT || "1500", 10);
const GEMINI_MONTHLY_LIMIT = parseInt(process.env.MCP_HUD_GEMINI_MONTHLY_LIMIT || "50000", 10);

// Ensure cache directory exists
try { mkdirSync(CACHE_DIR, { recursive: true }); } catch {}

// ── MCP Cumulative Counts ───────────────────────────────────────

function getMcpCounts() {
  const cacheFile = join(CACHE_DIR, "mcp-counts.json");
  const scannerScript = join(__dirname, "lib/mcp-scan.mjs");
  const defaultGemini = { total: 0, today: 0, month: 0 };
  let counts = { codex: 0, gemini: defaultGemini, context7: 0 };

  try {
    const cache = JSON.parse(readFileSync(cacheFile, "utf-8"));
    // Handle legacy format where gemini was a plain number
    if (typeof cache.counts?.gemini === "number") {
      counts = {
        ...cache.counts,
        gemini: { total: cache.counts.gemini, today: 0, month: 0 },
      };
    } else {
      counts = cache.counts || counts;
    }
    if (Date.now() - cache.timestamp > MCP_CACHE_TTL_MS) {
      spawnScript(scannerScript);
    }
  } catch {
    spawnScript(scannerScript);
  }

  return counts;
}

// ── Codex Rate Limits ───────────────────────────────────────────

function getCodexUsage() {
  const cacheFile = join(CACHE_DIR, "codex-usage.json");
  const scannerScript = join(__dirname, "lib/codex-scan.mjs");

  try {
    const cache = JSON.parse(readFileSync(cacheFile, "utf-8"));
    if (Date.now() - cache.timestamp > CODEX_CACHE_TTL_MS) {
      spawnScript(scannerScript);
    }
    return cache;
  } catch {
    spawnScript(scannerScript);
    return null;
  }
}

// ── Background Spawner ──────────────────────────────────────────

function spawnScript(scriptPath) {
  if (!existsSync(scriptPath)) return;
  try {
    const child = spawn("node", [scriptPath], {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, MCP_HUD_CACHE_DIR: CACHE_DIR },
    });
    child.unref();
  } catch { /* silent */ }
}

// ── Format Helpers ──────────────────────────────────────────────

function fmtWindow(mins) {
  if (!mins) return "?";
  if (mins >= 10000) return "wk";
  if (mins >= 1440) return `${Math.round(mins / 1440)}d`;
  if (mins >= 60) return `${Math.round(mins / 60)}h`;
  return `${mins}m`;
}

/**
 * Format MCP + Codex + Gemini usage as a compact HUD segment.
 * e.g. "Cx:5h:4%·wk:2%(9) Gm:d:2%·mo:0%(8) C7:39"
 */
function formatMcpSegment(counts, codexUsage) {
  const parts = [];

  // Codex: real-time rate limits from app-server + call count
  if (codexUsage?.primary) {
    const p = codexUsage.primary;
    const s = codexUsage.secondary;
    let cx = `\x1b[32mCx:`;
    cx += `${fmtWindow(p.windowDurationMins)}:${p.usedPercent}%`;
    if (s) cx += `\x1b[2m\xb7\x1b[22m${fmtWindow(s.windowDurationMins)}:${s.usedPercent}%`;
    if (counts.codex > 0) cx += `\x1b[2m(${counts.codex})\x1b[22m`;
    cx += `\x1b[0m`;
    parts.push(cx);
  } else if (counts.codex > 0) {
    parts.push(`\x1b[32mCx:${counts.codex}\x1b[0m`);
  }

  // Gemini: estimated daily % · monthly % (total count)
  const gm = counts.gemini || {};
  if (gm.total > 0 || gm.today > 0) {
    const dailyPct = Math.min(Math.round((gm.today / GEMINI_DAILY_LIMIT) * 100), 100);
    const monthlyPct = Math.min(Math.round((gm.month / GEMINI_MONTHLY_LIMIT) * 100), 100);
    let gmStr = `\x1b[34mGm:d:${dailyPct}%`;
    gmStr += `\x1b[2m\xb7\x1b[22mmo:${monthlyPct}%`;
    if (gm.total > 0) gmStr += `\x1b[2m(${gm.total})\x1b[22m`;
    gmStr += `\x1b[0m`;
    parts.push(gmStr);
  }

  // Context7: cumulative call count
  if (counts.context7 > 0) {
    parts.push(`\x1b[36mC7:${counts.context7}\x1b[0m`);
  }

  return parts.length > 0 ? parts.join(" ") : null;
}

// ── Stdin Buffer ────────────────────────────────────────────────

async function bufferStdin() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return chunks.join("");
}

// ── Semver Compare ──────────────────────────────────────────────

function semverCompare(a, b) {
  const pa = a.replace(/^v/, "").split(".").map(s => parseInt(s, 10) || 0);
  const pb = b.replace(/^v/, "").split(".").map(s => parseInt(s, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return (/-/.test(a) ? -1 : 0) - (/-/.test(b) ? -1 : 0);
}

// ── OMC HUD Detection ──────────────────────────────────────────

function findOmcHud() {
  // Plugin cache (marketplace install)
  const pluginBase = join(home, ".claude/plugins/cache/omc/oh-my-claudecode");
  if (existsSync(pluginBase)) {
    try {
      const versions = readdirSync(pluginBase).sort(semverCompare).reverse();
      for (const v of versions) {
        const p = join(pluginBase, v, "dist/hud/index.js");
        if (existsSync(p)) return { path: p, cacheDir: join(pluginBase, v) };
      }
    } catch {}
  }

  // Development paths
  for (const base of ["Workspace", "workspace"]) {
    for (const repo of ["oh-my-claude-sisyphus", "oh-my-claudecode"]) {
      const p = join(home, base, repo, "dist/hud/index.js");
      if (existsSync(p)) return { path: p, cacheDir: null };
    }
  }

  return null;
}

// ── Main ────────────────────────────────────────────────────────

async function main() {
  // 1. Buffer stdin before anyone else consumes it
  const stdinData = await bufferStdin();

  // 2. Read cached data (non-blocking — spawns background scanners if stale)
  const mcpCounts = getMcpCounts();
  const codexUsage = getCodexUsage();
  const mcpSegment = formatMcpSegment(mcpCounts, codexUsage);

  // 3. Detect OMC HUD
  const omcHud = findOmcHud();

  if (omcHud) {
    // ── OMC Wrapper Mode ──────────────────────────────────────
    // Restore stdin for OMC HUD consumption
    if (stdinData) {
      const mockStdin = new Readable({
        read() { this.push(stdinData); this.push(null); },
      });
      mockStdin.isTTY = false;
      Object.defineProperty(process, "stdin", {
        value: mockStdin,
        writable: true,
        configurable: true,
      });
    }

    // Monkey-patch console.log to append MCP segment after OMC output
    const origLog = console.log;
    console.log = (...args) => {
      let output = args.map(a => typeof a === "string" ? a : String(a)).join(" ");

      if (mcpSegment) {
        const lines = output.split("\n");
        const omcIdx = lines.findIndex(l => l.includes("[OMC"));
        const targetIdx = omcIdx >= 0 ? omcIdx : lines.length - 1;
        if (targetIdx >= 0) {
          lines[targetIdx] += ` \x1b[2m|\x1b[0m ${mcpSegment}`;
        }
        output = lines.join("\n");
      }

      origLog(output);
    };

    // Import and run the OMC HUD
    try {
      await import(pathToFileURL(omcHud.path).href);
    } catch {
      // OMC HUD failed — fall back to standalone
      console.log = origLog;
      if (mcpSegment) origLog(`[MCP] ${mcpSegment}`);
      else if (omcHud.cacheDir) {
        origLog(`[OMC] HUD not built. Run: cd "${omcHud.cacheDir}" && npm install`);
      }
    }
  } else {
    // ── Standalone Mode ───────────────────────────────────────
    if (mcpSegment) {
      console.log(`[MCP] ${mcpSegment}`);
    }
  }
}

main();
