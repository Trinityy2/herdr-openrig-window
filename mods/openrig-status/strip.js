// The usage rows: each provider's limits as bars, and when they reset. Pure: no gpui, no herdr.

import { orSpendText } from "./parse.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n) => String(n).padStart(2, "0");

const HALF_HOUR_MS = 30 * 60000;
// Hours to a reset, rounded up to the half hour: "2.5h".
const halfHours = (ms, now) => `${(Math.ceil((ms - now) / HALF_HOUR_MS) / 2).toFixed(1)}h`;

// When a limit resets, briefly: "42m", "2.5h", "Wed".
export function shortReset(ms, now) {
  const mins = Math.round((ms - now) / 60000);
  if (mins < 60) return `${Math.max(0, mins)}m`;
  if (mins < 24 * 60) return halfHours(ms, now);
  return DAYS[new Date(ms).getDay()];
}

// The reset countdown column: "42m" under an hour, "2.5h" (rounded up to the
// half hour) under a day, "3d04h" under ten days, else "20d" (five characters
// at most). "" when no reset is known or it has passed.
export function countdown(ms, now) {
  if (!(ms > now)) return "";
  const mins = Math.max(0, Math.round((ms - now) / 60000));
  if (mins < 60) return `${mins}m`;
  if (mins < 24 * 60) return halfHours(ms, now);
  const days = Math.floor(mins / (24 * 60));
  if (days < 10) return `${days}d${pad(Math.floor((mins % (24 * 60)) / 60))}h`;
  return `${days}d`;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// A limit's label (usage.js's: "session", "week", Codex's "3d", "2h", "30m")
// → its window in ms, or 0 when unknown.
export function windowOf(label) {
  if (label === "session") return 5 * HOUR;
  if (label === "week") return 7 * DAY;
  const m = /^(\d+)([dhm])$/.exec(String(label ?? ""));
  if (!m) return 0;
  return Number(m[1]) * { d: DAY, h: HOUR, m: 60000 }[m[2]];
}

// OpenRouter's reset period ("daily", "weekly", "monthly", UTC) and its next
// reset → the window in ms, or 0 when unknown. A month is the one that ends
// at the reset.
export function orWindow(every, reset) {
  if (every === "daily") return DAY;
  if (every === "weekly") return 7 * DAY;
  if (every === "monthly" && reset > 0) {
    const d = new Date(reset);
    return reset - Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
  }
  return 0;
}

// The pace line: % of the window's time left (0..100), or null with no
// reset, a passed one, or an unknown window.
export function paceOf(reset, windowMs, now) {
  if (!(reset > now) || !(windowMs > 0)) return null;
  return clamp((100 * (reset - now)) / windowMs, 0, 100);
}

// The countdown's colour: "hot" (under 20% left, the reset over an hour
// away), "soon" (resets within 30 min for a 5-hour window, else 6 h, and
// under half left), else "" (muted).
export const HOT_LEFT = 20;
export function resetTone(left, reset, windowMs, now) {
  if (!(reset > now)) return "";
  const until = reset - now;
  if (left < HOT_LEFT && until > HOUR) return "hot";
  const soon = windowMs > 0 && windowMs <= 5 * HOUR ? 30 * 60000 : 6 * HOUR;
  if (until <= soon && left < 50) return "soon";
  return "";
}

// A bar's reset fields: { hint (the tooltip's), countdown, resetAt (ms, null
// once passed or unknown), tone, pace }.
export function resetBits(left, reset, windowMs, now) {
  const past = !(reset > now);
  return {
    hint: past ? "" : shortReset(reset, now),
    countdown: countdown(reset, now),
    resetAt: past ? null : reset,
    tone: resetTone(left, reset, windowMs, now),
    pace: paceOf(reset, windowMs, now),
  };
}

// How old limits are, briefly: "20m", "3h", "2d"; "" while they're recent
// (under 15 minutes), as they're asked every 5.
export const STALE_MS = 15 * 60 * 1000;
export function ageText(at, now) {
  if (!(at > 0) || now - at < STALE_MS) return "";
  const mins = Math.floor((now - at) / 60000);
  if (mins < 60) return `${mins}m`;
  if (mins < 48 * 60) return `${Math.floor(mins / 60)}h`;
  return `${Math.floor(mins / (24 * 60))}d`;
}

// An account's kind → its row's name; a limit's label → its bar's; an
// OpenRouter limit's period → its bar's ("$" with none).
const NAMES = { claude: "Claude", codex: "Codex" };
const LIMIT_LABELS = { session: "5h", week: "wk" };
const PERIOD_LABELS = { daily: "1d", weekly: "wk", monthly: "mo" };

// Usage (herdr-vitals `usage`) → a row a provider: { key (its hue), name,
// bars: [{ label, left (% left), hint, countdown, resetAt, tone, pace }] (resetBits),
// note? (instead of bars), age (how
// old the bars are, "" when recent) }. The
// accounts' session and week (not a model's own), then OpenRouter's limit.
export function usageRows(u, now) {
  if (!u) return [];
  const rows = [];
  for (const a of u.accounts ?? []) {
    const key = a.kind;
    if (!NAMES[key]) continue;
    const bars = (a.limits ?? []).filter((l) => !l.model).map((l) => {
      const reset = Date.parse(l.resets_at);
      const past = !(reset > now);
      const left = past ? 100 : clamp(100 - (l.percent ?? 0), 0, 100);
      return {
        label: LIMIT_LABELS[l.label] ?? String(l.label ?? "").slice(0, 3),
        left,
        ...resetBits(left, reset, windowOf(l.label), now),
      };
    });
    rows.push({ key, name: NAMES[key], bars, note: bars.length ? "" : a.err || "no limits", age: bars.length ? ageText(Date.parse(a.at), now) : "" });
  }
  // OpenRouter: a bar of what's left of its limit (or budget), and when that
  // resets; a key without one, its spend.
  const or = u.openrouter;
  if (or) {
    if (!or.err && or.limit > 0 && or.left != null) {
      const reset = Date.parse(or.resets_at);
      const left = clamp((100 * or.left) / or.limit, 0, 100);
      rows.push({ key: "openrouter", name: "OpenRouter", bars: [{ label: PERIOD_LABELS[or.every] ?? "$", left, ...resetBits(left, reset, orWindow(or.every, reset), now) }], note: "", age: "" });
    } else {
      rows.push({ key: "openrouter", name: "OpenRouter", bars: [], note: or.err || orSpendText(or), age: "" });
    }
  }
  return rows;
}
