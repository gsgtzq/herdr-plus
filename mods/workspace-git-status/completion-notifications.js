// SPDX-License-Identifier: Apache-2.0
import { appHome, exec, hc, terminals, window } from "herdr";

// Use numeric UTF-16 units so terminal text never becomes PowerShell source.
function psText(text) {
  const units = [];
  for (let i = 0; i < text.length; i++) units.push(text.charCodeAt(i));
  return `-join [char[]]@(${units.join(",")})`;
}

const escapeMarkup = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function deliver(platform, address, title, body) {
  const profile = appHome();
  const helper = `${profile}/mods/workspace-git-status/notification-click`;
  const options = { timeout: 10000 };
  let result;
  if (platform === "windows") {
    const script = `& (${psText(`${helper}.ps1`)}) -Mode notify -Address (${psText(address)}) -Title (${psText(title)}) -Body (${psText(body)})`;
    result = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], options);
  } else if (platform === "macos" || platform === "linux") {
    result = await exec("/bin/sh", [`${helper}.sh`, platform, profile, address, title, platform === "linux" ? escapeMarkup(body) : body], options);
  } else return;
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Exited with code ${result.code}`);
}

function oneLine(text, limit) {
  text = text.replace(/\s+/gu, " ").trim();
  let end = 0, count = 0;
  for (const c of text) {
    if (count++ === limit) return `${text.slice(0, end).trimEnd()}…`;
    end += c.length;
  }
  return text;
}

function stripMarkup(text) {
  return text
    // OSC, terminal graphics (DCS/APC), CSI and remaining control characters.
    .replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|[P_X^][^\x1b]*\x1b\\|\[[0-?]*[ -/]*[@-~]|[ -/]*[@-Z\\-_])/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\u{10eeee}\p{M}*/gu, "") // Kitty Unicode image placeholders
    .replace(/!\[[^\]\n]*\](?:\([^\n]*?\)|\[[^\]\n]*\])|<img\b[^>]*>/gi, "")
    .replace(/\[([^\]\n]+)\](?:\([^\n]*?\)|\[[^\]\n]*\])/g, "$1")
    .replace(/<\/?(?:b|i|strong|em|code|span|a|p|br|div)\b[^>]*>/gi, " ")
    .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|`+([^`\n]+)`+/g, "$1$2$3$4")
    .replace(/(^|[^\p{L}\p{N}])([*_])([^*_\n]+)\2(?![\p{L}\p{N}])/gu, "$1$3");
}

// Extract recent prose, not the prompt, status chrome, code blocks or image data.
function summary(text) {
  const lines = [];
  let fence = "";
  for (const raw of stripMarkup(text).split(/\r?\n/)) {
    const line = raw.trim().replace(/^[\u2500-\u259f\s]+|[\u2500-\u259f\s]+$/gu, "");
    const mark = /^(\x60{3,}|~{3,})/.exec(line);
    if (mark) { if (!fence) fence = mark[1][0]; else if (fence === mark[1][0]) fence = ""; continue; }
    if (fence || /^(?:[$›❯➜>](?:\s|$)|(?:ctrl|alt|esc)\s*[+\-]|(?:context|tokens?)\s*[:%]|(?:use|press)\s+(?:esc|ctrl|enter|tab)\b)/i.test(line)) continue;
    const prose = line.replace(/^(?:#{1,6}\s+|[-*+•]\s+|\d+[.)]\s+)/, "");
    if (/[\p{L}\p{N}]/u.test(prose)) lines.push(prose);
  }
  return oneLine(lines.slice(-4).join(" "), 210);
}

async function completionText(address, message) {
  const reported = typeof message === "string" && summary(message);
  if (reported) return reported;
  try {
    const result = await hc(["read", "--json", "--lines", "12", address]);
    if (result.code === 0) {
      const { text } = JSON.parse(result.stdout);
      if (typeof text === "string") return summary(text);
    }
  } catch { /* The terminal may close before its last screen can be read. */ }
  return "";
}

const busy = state => state === "working" || state === "blocked" || state === "error";

export class CompletionNotifications {
  #last = new Map();

  update(list, cx) {
    const platform = window()?.platform;
    if (!platform || list.length === 0 && this.#last.size === 0) return;
    const byAddress = new Map(list.map(a => [a.address, a]));
    const next = new Map();
    for (const t of terminals()) {
      const agent = byAddress.get(t.address);
      if (!agent || t.state !== "live" || !t.status) continue;
      const old = this.#last.get(t.address);
      const completed = t.status === "done" || t.status === "idle";
      next.set(t.address, { status: t.status, turn: t.turn });
      // The raw core reports idle on completion even while the pane is visible.
      // Don't replay terminals already finished when the layout loads.
      if (!old || !completed || !(busy(old.status) || t.turn > old.turn)) continue;
      const title = oneLine(stripMarkup(t.name || agent.program?.name || agent.app || "Agent"), 80) || "Agent";
      const { address, report } = t;
      cx.spawn(async () => {
        const body = await completionText(address, report?.msg);
        try { await deliver(platform, address, title, body || "Task finished."); }
        catch (error) { console.warn(`Herdr Plus system notification: ${error}`); }
      });
    }
    this.#last = next;
  }
}
