import type { FetchResult } from "./ssrf.js";

/**
 * Validates that a fetched /llms.txt response is an actual Markdown llms.txt file
 * rather than an HTML app shell or SPA fallback returned with HTTP 200.
 */
export function isRealLlmsTxt(res: FetchResult): boolean {
  const type = (res.contentType ?? "").toLowerCase();
  const text = res.text.replace(/^\uFEFF/, "").trimStart();

  if (!res.ok || type.includes("text/html")) return false;
  if (/^(<!doctype|<html|<head|<\?xml)/i.test(text)) return false;
  return /^#\s+\S/m.test(text);
}

const TRACKED_AI_BOTS = [
  "OAI-SearchBot",
  "ChatGPT-User",
  "GPTBot",
  "Claude-SearchBot",
  "Claude-Web",
  "ClaudeBot",
  "PerplexityBot",
  "Google-Extended",
  "CCBot",
] as const;

export function summarizeRobotsTxt(robotsText: string): {
  broadBlock: boolean;
  allowedBots: string[];
  blockedBots: string[];
  detail: string;
} {
  const lines = robotsText.split(/\r?\n/);
  const rules = new Map<string, { allowRoot: boolean; disallowRoot: boolean }>();
  let currentAgents: string[] = [];
  let sawRuleInGroup = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) {
      currentAgents = [];
      sawRuleInGroup = false;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const directive = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (directive === "user-agent") {
      if (sawRuleInGroup) {
        currentAgents = [];
        sawRuleInGroup = false;
      }
      const agent = value.toLowerCase();
      currentAgents.push(agent);
      if (!rules.has(agent)) rules.set(agent, { allowRoot: false, disallowRoot: false });
    } else if (directive === "disallow" || directive === "allow") {
      sawRuleInGroup = true;
      for (const agent of currentAgents) {
        const entry = rules.get(agent) ?? { allowRoot: false, disallowRoot: false };
        if (directive === "disallow" && value === "/") entry.disallowRoot = true;
        if (directive === "allow" && value === "/") entry.allowRoot = true;
        rules.set(agent, entry);
      }
    }
  }

  const wildcard = rules.get("*");
  const broadBlock = Boolean(wildcard?.disallowRoot && !wildcard?.allowRoot);

  const allowedBots: string[] = [];
  const blockedBots: string[] = [];
  for (const bot of TRACKED_AI_BOTS) {
    const entry = rules.get(bot.toLowerCase());
    if (!entry) continue;
    if (entry.disallowRoot && !entry.allowRoot) blockedBots.push(bot);
    else if (entry.allowRoot) allowedBots.push(bot);
  }

  if (broadBlock && allowedBots.length === 0) {
    return { broadBlock, allowedBots, blockedBots, detail: "present (warning: may block AI crawlers)" };
  }

  const parts: string[] = [];
  if (allowedBots.length > 0) parts.push(`allowed: ${allowedBots.join(", ")}`);
  if (blockedBots.length > 0) parts.push(`blocked: ${blockedBots.join(", ")}`);
  const detail = parts.length > 0
    ? `present (${parts.join("; ")})`
    : "present, no broad block";

  return { broadBlock, allowedBots, blockedBots, detail };
}
