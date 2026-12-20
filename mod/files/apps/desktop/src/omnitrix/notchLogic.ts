/**
 * Pure helpers for the notch overlay, kept as plain JavaScript source so the same text is injected
 * into the overlay page and evaluated by unit tests (`notchLogic.test.ts`).
 *
 * Written with String.raw so regex escapes survive; it must not contain backticks or "${".
 * A literal backtick is spelled "\x60" inside JS strings.
 */
export const NOTCH_LOGIC_SOURCE = String.raw`
function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

/** "now", "4m", "3h", "2d" since an ISO time. */
function relTime(iso, now) {
  if (!iso) return "";
  var t = new Date(iso).getTime();
  if (!isFinite(t)) return "";
  var sec = Math.max(0, Math.floor(((now == null ? Date.now() : now) - t) / 1000));
  if (sec < 45) return "now";
  if (sec < 3600) return Math.max(1, Math.round(sec / 60)) + "m";
  if (sec < 86400) return Math.floor(sec / 3600) + "h";
  return Math.floor(sec / 86400) + "d";
}

/** "resets in 3h" for a future ISO time, "" otherwise. */
function resetsIn(iso, now) {
  if (!iso) return "";
  var t = new Date(iso).getTime();
  if (!isFinite(t)) return "";
  var sec = Math.floor((t - (now == null ? Date.now() : now)) / 1000);
  if (!(sec > 0)) return "";
  if (sec < 3600) return "resets in " + Math.max(1, Math.floor(sec / 60)) + "m";
  if (sec < 86400) return "resets in " + Math.floor(sec / 3600) + "h";
  return "resets in " + Math.floor(sec / 86400) + "d";
}

function clampPct(value) {
  var n = Number(value);
  if (!isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Colour band for a window's remaining percentage. */
function usageHealth(pct) {
  if (pct == null) return "unknown";
  if (pct < 10) return "critical";
  if (pct < 25) return "low";
  if (pct < 50) return "warn";
  return "good";
}

/** One entry per provider, in first-seen order, each with its windows. */
function groupUsage(quotas) {
  var order = [];
  var byName = {};
  (Array.isArray(quotas) ? quotas : []).forEach(function (q) {
    if (!q) return;
    var name = q.provider || "Usage";
    if (!byName[name]) {
      byName[name] = { provider: name, logo: q.logo || null, windows: [] };
      order.push(name);
    }
    if (!byName[name].logo && q.logo) byName[name].logo = q.logo;
    var pct = clampPct(q.remainingPercent);
    byName[name].windows.push({
      label: q.label || "Window",
      pct: pct,
      health: usageHealth(pct),
      resetsAt: q.resetsAt || null,
      ...(q.reserveCount > 0 ? { reserveCount: q.reserveCount, reservePercent: clampPct(q.reservePercent), reserveStatus: q.reserveStatus || "active" } : {}),
    });
  });
  return order.map(function (name) {
    var g = byName[name];
    var known = g.windows.filter(function (w) { return w.pct != null; });
    g.lowest = known.length ? Math.min.apply(null, known.map(function (w) { return w.pct; })) : null;
    g.health = usageHealth(g.lowest);
    return g;
  });
}

/** Lowest known remaining percentage across every provider window, or null. */
function lowestUsage(quotas) {
  var lowest = null;
  (Array.isArray(quotas) ? quotas : []).forEach(function (q) {
    var pct = q ? clampPct(q.remainingPercent) : null;
    if (pct != null && (lowest == null || pct < lowest)) lowest = pct;
  });
  return lowest;
}

/** Pinned first, then newest; filtered by a category filter and a case-insensitive query. */
function filterClips(clips, query, filter) {
  var q = String(query || "").trim().toLowerCase();
  var f = String(filter || "all");
  var list = (Array.isArray(clips) ? clips : []).filter(function (c) {
    if (!c) return false;
    if (f === "screenshots" && c.source !== "screenshot") return false;
    if (f === "images" && c.kind !== "image") return false;
    if (f === "text" && c.kind !== "text" && c.kind !== "link") return false;
    if (f === "files" && c.kind !== "file") return false;
    if (f === "pinned" && !c.pinned) return false;
    if (!q) return true;
    return String(c.text || c.name || c.preview || "").toLowerCase().indexOf(q) !== -1;
  });
  return list.filter(function (c) { return c.pinned; }).concat(list.filter(function (c) { return !c.pinned; }));
}

/** Rows grouped by project in first-appearance order, capped at max. */
function groupThreadRows(threads, max) {
  var groups = [];
  var index = Object.create(null);
  (Array.isArray(threads) ? threads : []).slice(0, max).forEach(function (t) {
    var key = t.projectId ? t.environmentId + "::" + t.projectId : t.projectName || "No project";
    if (index[key] == null) {
      index[key] = groups.length;
      groups.push([]);
    }
    groups[index[key]].push(t);
  });
  return [].concat.apply([], groups);
}

function renderInlineMarkdown(escaped) {
  var tick = "\x60";
  var codeRe = new RegExp(tick + "([^" + tick + "]+)" + tick, "g");
  var parts = escaped.split(codeRe);
  for (var i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      parts[i] = '<code class="md-code">' + parts[i] + "</code>";
    } else {
      parts[i] = parts[i]
        .replace(/\*\*((?:(?!\*\*).)+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[\s(>])\*([^*\s](?:[^*]*[^*\s])?)\*/g, "$1<em>$2</em>")
        .replace(/(^|[\s(>])_([^_\s](?:[^_]*[^_\s])?)_/g, "$1<em>$2</em>")
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<span class="md-link" title="$2">$1</span>');
    }
  }
  return parts.join("");
}

/**
 * A small, safe markdown subset for chat bubbles: everything is escaped first, then fenced code
 * (collapsed when long, and fine while still streaming without a closing fence), inline code,
 * bold, italics, headings, lists, horizontal rules and quotes. Links show their text only.
 */
function renderMarkdown(text, opts) {
  var collapseOver = (opts && opts.collapseOver) || 6;
  var fence = "\x60\x60\x60";
  var src = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
  var chunks = src.split(fence);
  var html = "";
  for (var i = 0; i < chunks.length; i++) {
    var chunk = chunks[i];
    if (i % 2 === 1) {
      var nl = chunk.indexOf("\n");
      var lang = nl === -1 ? "" : chunk.slice(0, nl).trim();
      var code = nl === -1 ? chunk : chunk.slice(nl + 1);
      code = code.replace(/\n$/, "");
      var lines = code ? code.split("\n").length : 0;
      var label = (lang ? escapeHtml(lang) + " · " : "") + lines + (lines === 1 ? " line" : " lines");
      var pre = '<pre class="md-pre"><code>' + escapeHtml(code) + "</code></pre>";
      html += lines > collapseOver
        ? '<details class="md-block"><summary>' + label + "</summary>" + pre + "</details>"
        : '<div class="md-block">' + pre + "</div>";
      continue;
    }
    var out = [];
    chunk.split("\n").forEach(function (line) {
      var rule = /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line);
      var heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
      var bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
      var ordered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
      var quote = /^\s*>\s?(.*)$/.exec(line);
      if (rule) out.push({ block: true, html: '<hr class="md-hr" />' });
      else if (heading) out.push({ block: true, html: '<strong class="md-h">' + renderInlineMarkdown(escapeHtml(heading[1])) + "</strong>" });
      else if (bullet) out.push({ block: true, html: '<span class="md-li">• ' + renderInlineMarkdown(escapeHtml(bullet[1])) + "</span>" });
      else if (ordered) out.push({ block: true, html: '<span class="md-li">' + ordered[1] + ". " + renderInlineMarkdown(escapeHtml(ordered[2])) + "</span>" });
      else if (quote) out.push({ block: true, html: '<span class="md-quote">' + renderInlineMarkdown(escapeHtml(quote[1])) + "</span>" });
      else out.push({ block: false, html: renderInlineMarkdown(escapeHtml(line)) });
    });
    var joined = "";
    for (var j = 0; j < out.length; j++) {
      var cur = out[j];
      var prev = j > 0 ? out[j - 1] : null;
      if (prev && !cur.block && !prev.block) joined += "<br>";
      joined += cur.html;
    }
    html += joined
      .replace(/^(<br>)+|(<br>)+$/g, "")
      .replace(/(<br>){3,}/g, "<br><br>");
  }
  return html;
}

/** Tabs the config allows, in display order. Threads is always there. */
function enabledTabs(cfg) {
  var tabs = ["threads"];
  if (!cfg || cfg.notchShowPrs !== false) tabs.push("prs");
  if (!cfg || cfg.notchShowUsage !== false) tabs.push("usage");
  if (!cfg || cfg.notchShowClips !== false) tabs.push("clips");
  return tabs;
}
`;
