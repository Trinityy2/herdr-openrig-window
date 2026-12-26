// The footer's AI usage: the providers and their limit windows as mini bars, their levels,
// the usage popup's height, and which footer parts fit a width.
// Pure: no gpui, no herdr.
//
//   WARN_AT, HOT_AT         % left at or under which a window turns amber, then hot
//   level(left)             "ok" | "warn" | "hot"
//   leftText(left)          "6%", "0.4%": one decimal at most, rounded down
//   WEEK_MS                 a week, ms
//   weekLeft(resetAt, now)  % of the week's time left before its reset, or null
//   usageProviders(u, now)  usage.js's usageNow() → a provider each (strip.js's usageRows)
//   popupHeight(providers)  the usage popup's px height
//   footerFit(parts, width) which droppable footer parts are shown

import { usageRows } from "./strip.js";

export const WARN_AT = 25;
export const HOT_AT = 10;

export const level = (left) => (left <= HOT_AT ? "hot" : left <= WARN_AT ? "warn" : "ok");

export function leftText(left) {
  const n = Math.floor((Number.isFinite(left) ? left : 0) * 10 + 1e-6) / 10;
  return `${n.toFixed(1).replace(/\.0$/, "")}%`;
}

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function weekLeft(resetAt, now) {
  if (!(resetAt > now)) return null;
  return Math.min(100, (100 * (resetAt - now)) / WEEK_MS);
}

const NAMES = { claude: "Claude", codex: "Codex", openrouter: "OpenRouter" };
const SHORT = { claude: "CLAUDE", codex: "CODEX", openrouter: "OPENRTR" };

/** → [{ id, key (HUES' key), name (the popup's), short (the footer's), note ("" with bars),
 *  wins: [{ label ("5H", "WK", "MO", "1D", "$"), left (%), level, text, reset ("" or "3.5h"),
 *  resetAt (ms or null) }], top (the window with the least left, null without wins),
 *  week (weekLeft of the WK window, null without one) }], in usageRows' order. */
export function usageProviders(u, now) {
  return usageRows(u, now).map((r, i) => {
    const wins = r.bars.map((b) => (
      { label: b.label.toUpperCase(), left: b.left, level: level(b.left), text: leftText(b.left), reset: b.countdown ?? "", resetAt: b.resetAt ?? null }));
    const top = wins.reduce((a, w) => (a && a.left <= w.left ? a : w), null);
    const week = weekLeft(wins.find((w) => w.label === "WK")?.resetAt, now);
    return { id: `${r.key}-${i}`, key: r.key, name: NAMES[r.key] ?? r.name, short: SHORT[r.key] ?? r.name.toUpperCase(), note: wins.length ? "" : r.note, wins, top, week };
  });
}

// The popup's rows, px: padding, heading, a provider's gap, name line, window line and its gap.
export const POPUP = { padY: 16, head: 16, gap: 12, name: 14, line: 14, lineGap: 3, border: 2 };

export function popupHeight(providers) {
  const body = providers.reduce((h, p) => h + POPUP.gap + POPUP.name + Math.max(1, p.wins.length) * (POPUP.lineGap + POPUP.line), 0);
  return POPUP.border + 2 * POPUP.padY + POPUP.head + body;
}

/** parts: { fixed (px always shown), hint (px), groups: [{ key, w }] (TOTAL, TERMINALS, HERDR),
 *  providers: [{ id, w, left (its top window's %) }], usageSep (px before the first provider) }.
 *  → { hint: bool, groups: Set of keys, providers: Set of ids }. */
export function footerFit({ fixed, hint, groups, providers, usageSep }, width) {
  const byHeat = [...providers].sort((a, b) => b.left - a.left);
  const hottest = byHeat.pop();
  const group = (k) => groups.find((g) => g.key === k);
  const order = [
    { kind: "hint", w: hint },
    { kind: "group", item: group("HERDR") },
    { kind: "group", item: group("TERMINALS") },
    ...byHeat.map((p) => ({ kind: "provider", item: p })),
    { kind: "group", item: group("TOTAL") },
    { kind: "provider", item: hottest },
  ].filter((d) => d.kind === "hint" || d.item);
  const shown = { hint: true, groups: new Set(groups.map((g) => g.key)), providers: new Set(providers.map((p) => p.id)) };
  const total = () => fixed + (shown.hint ? hint : 0)
    + groups.reduce((n, g) => n + (shown.groups.has(g.key) ? g.w : 0), 0)
    + providers.reduce((n, p) => n + (shown.providers.has(p.id) ? p.w : 0), 0)
    + (shown.providers.size ? usageSep : 0);
  for (const d of order) {
    if (total() <= width) break;
    if (d.kind === "hint") shown.hint = false;
    else if (d.kind === "group") shown.groups.delete(d.item.key);
    else shown.providers.delete(d.item.id);
  }
  return shown;
}
