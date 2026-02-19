#!/usr/bin/env node
/**
 * Codex Usage Scanner — Background worker for mcp-hud
 *
 * Calls `codex app-server` via JSON-RPC to fetch real-time rate limits
 * and writes the result to a cache file.
 *
 * Spawned by the HUD when cache is stale (>5 min).
 * Requires Codex CLI to be installed and authenticated (OAuth).
 * Exits gracefully if Codex CLI is not available.
 */

import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = homedir();
const CACHE_DIR = process.env.MCP_HUD_CACHE_DIR || join(home, ".claude/hud");
const CACHE_FILE = join(CACHE_DIR, "codex-usage.json");
const TIMEOUT_MS = 15_000;

try { mkdirSync(CACHE_DIR, { recursive: true }); } catch {}

async function main() {
  // Spawn codex app-server — exits gracefully if not installed
  let appServer;
  try {
    appServer = spawn("codex", ["app-server"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
  } catch {
    return; // Codex CLI not installed
  }

  let buffer = "";
  let results = [];
  let done = false;

  const timer = setTimeout(() => {
    if (!done) { done = true; appServer.kill(); }
  }, TIMEOUT_MS);

  appServer.stdout.setEncoding("utf-8");
  appServer.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop(); // keep incomplete line

    for (const line of lines) {
      if (!line.trim()) continue;
      try { results.push(JSON.parse(line)); } catch {}
    }

    // Once we receive the rate limits response (id:1), we're done
    const rateLimitResult = results.find(r => r.id === 1 && r.result);
    if (rateLimitResult) {
      done = true;
      clearTimeout(timer);
      writeCache(rateLimitResult.result);
      appServer.kill();
    }
  });

  appServer.on("close", () => {
    clearTimeout(timer);
    if (buffer.trim()) {
      try {
        const parsed = JSON.parse(buffer);
        if (parsed.id === 1 && parsed.result) writeCache(parsed.result);
      } catch {}
    }
  });

  appServer.on("error", () => {
    clearTimeout(timer);
  });

  // Send JSON-RPC: initialize, then request rate limits
  const init = JSON.stringify({
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: { clientInfo: { name: "mcp-hud", version: "1.0" } },
  });

  const rateLimits = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "account/rateLimits/read",
    params: {},
  });

  appServer.stdin.write(init + "\n");
  // Small delay for initialization to complete
  setTimeout(() => { appServer.stdin.write(rateLimits + "\n"); }, 1000);
}

function writeCache(result) {
  try {
    const snapshot = result.rateLimits || {};
    writeFileSync(CACHE_FILE, JSON.stringify({
      timestamp: Date.now(),
      planType: snapshot.planType || null,
      primary: snapshot.primary || null,
      secondary: snapshot.secondary || null,
      credits: snapshot.credits || null,
      limitId: snapshot.limitId || null,
      buckets: result.rateLimitsByLimitId || null,
    }));
  } catch (e) {
    process.stderr.write(`[codex-scan] cache write error: ${e.message}\n`);
  }
}

main();
