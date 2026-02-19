#!/usr/bin/env node
/**
 * MCP Cumulative Scanner — Background worker for mcp-hud
 *
 * Scans ALL Claude Code transcript files across all projects
 * and writes cumulative MCP call counts to a cache file.
 *
 * Gemini calls are tracked with daily/monthly granularity
 * for percentage-based usage display (estimated vs known free-tier limits).
 *
 * Spawned by the HUD when cache is stale (>2 min). Designed to run quickly and exit.
 */

import { readdirSync, readFileSync, writeFileSync, statSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = homedir();
const PROJECTS_DIR = join(home, ".claude/projects");
const CACHE_DIR = process.env.MCP_HUD_CACHE_DIR || join(home, ".claude/hud");
const CACHE_FILE = join(CACHE_DIR, "mcp-counts.json");

try { mkdirSync(CACHE_DIR, { recursive: true }); } catch {}

const now = new Date();
const todayStr = now.toISOString().slice(0, 10);   // "2026-02-20"
const monthStr = now.toISOString().slice(0, 7);    // "2026-02"

const counts = {
  codex: 0,
  gemini: {
    total: 0,
    today: 0,
    month: 0,
    todayDate: todayStr,
    monthKey: monthStr,
  },
  context7: 0,
};

// ── Directory Walker ────────────────────────────────────────────

function scanDir(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      scanDir(fullPath);
    } else if (entry.name.endsWith(".jsonl")) {
      scanFile(fullPath);
    }
  }
}

// ── File Scanner ────────────────────────────────────────────────

function scanFile(filePath) {
  try {
    const stat = statSync(filePath);
    // Skip very large files (>50MB)
    if (stat.size > 50_000_000) return;

    const content = readFileSync(filePath, "utf-8");

    // Codex: cumulative count (fast regex)
    const cx = content.match(/"name":"mcp__[^"]*_x__ask_codex"/g);
    if (cx) counts.codex += cx.length;

    // Context7: cumulative count (fast regex)
    const c7 = content.match(/"name":"mcp__[^"]*context7[^"]*"/g);
    if (c7) counts.context7 += c7.length;

    // Gemini: date-aware counting (line-by-line for date extraction)
    if (content.includes("_g__ask_gemini")) {
      const fileDateStr = stat.mtime.toISOString().slice(0, 10);
      const fileMonthStr = stat.mtime.toISOString().slice(0, 7);

      const lines = content.split("\n");
      for (const line of lines) {
        if (!line.includes("_g__ask_gemini")) continue;

        // Count all Gemini tool_use matches in this line
        const gmMatches = line.match(/"name":"mcp__[^"]*_g__ask_gemini"/g);
        if (!gmMatches) continue;
        const gmCount = gmMatches.length;

        counts.gemini.total += gmCount;

        // Extract timestamp from the JSON line for date bucketing
        let callDateStr = null;
        let callMonthStr = null;

        // Try common timestamp patterns
        const tsMatch = line.match(
          /"(?:timestamp|created_at|ts)":\s*"?(\d{4}-\d{2}-\d{2}[T ][^",]*|\d{10,13})"?/
        );

        if (tsMatch) {
          const raw = tsMatch[1];
          let d;
          if (/^\d+$/.test(raw)) {
            // Epoch — seconds (10 digits) or milliseconds (13 digits)
            const ms = raw.length <= 10 ? parseInt(raw, 10) * 1000 : parseInt(raw, 10);
            d = new Date(ms);
          } else {
            d = new Date(raw);
          }
          if (!isNaN(d.getTime())) {
            callDateStr = d.toISOString().slice(0, 10);
            callMonthStr = d.toISOString().slice(0, 7);
          }
        }

        // Fallback: use file modification date
        const dateStr = callDateStr || fileDateStr;
        const mStr = callMonthStr || fileMonthStr;

        if (dateStr === todayStr) counts.gemini.today += gmCount;
        if (mStr === monthStr) counts.gemini.month += gmCount;
      }
    }
  } catch { /* skip unreadable files */ }
}

// ── Run ─────────────────────────────────────────────────────────

scanDir(PROJECTS_DIR);

try {
  writeFileSync(CACHE_FILE, JSON.stringify({ timestamp: Date.now(), counts }));
} catch (e) {
  process.stderr.write(`[mcp-scan] cache write error: ${e.message}\n`);
}
