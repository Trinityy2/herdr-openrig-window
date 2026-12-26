// Usage: what's left of this computer's AI accounts. Claude's login (from
// ~/.claude/.credentials.json, or on macOS the Keychain) asks Anthropic's
// usage endpoint, as Claude Code's /usage does, at most every 5 minutes;
// Codex's limits from `codex app-server` (every 5 minutes), else its newest
// session log that has them; OpenRouter's spend with OPENROUTER_API_KEY
// (every 5 minutes).
// What was asked, and when to ask again, is kept in a file (the book), so the
// mod's copies share it and a restart doesn't ask again.
//
// First of all, on a Mac: the Claude app's own record of its plan's use
// (plan-usage-history.json, a sample about every 5 minutes while the app
// runs): its session and week percents, but no resets. While it's recent,
// Anthropic is asked only for those resets, at most every hour (half an hour
// while the session's reset isn't known). Only that file is read, never
// written; nothing else of the Claude app's.
//
// Ported from herdr-vitals v0.3.0 with its local usage patch (accounts.go,
// codexlive.go, usage.go, usagenow.go), https://github.com/mrolafsson/herdr-vitals,
// MIT License, Copyright (c) 2026 Hjortur Stefan Olafsson (full text in NOTICE).
//
// No gpui, no herdr: what it runs and reads comes in as `io`.

export const LIMITS_EVERY_MS = 5 * 60 * 1000; // a login's limits asked no more often
const PROFILE_EVERY_MS = 24 * 60 * 60 * 1000; // who a login is, asked this often
const CODEX_EVERY_MS = 5 * 60 * 1000; // Codex's app server, unless fresh
export const OPENROUTER_EVERY_MS = 5 * 60 * 1000; // OpenRouter's key, unless fresh
export const OPENROUTER_RETRY_MS = 60 * 1000; // after it couldn't say, sooner
const BOOK_VERSION = 1;
const API = "https://api.anthropic.com";
const KEYCHAIN = "keychain:Claude Code-credentials";
const RETRY_AFTER_MAX_MS = 24 * 60 * 60 * 1000;
// The Claude app's samples, in the home folder; recent enough this long.
export const CLAUDE_APP_FILE = "Library/Application Support/Claude/plan-usage-history.json";
export const CLAUDE_APP_FRESH_MS = 15 * 60 * 1000;
// While they're recent, Anthropic is asked for the resets this often; sooner
// while the session's reset isn't known (it has passed since).
export const RESETS_EVERY_MS = 60 * 60 * 1000;
export const RESETS_SOON_MS = 30 * 60 * 1000;
const SESSION_MS = 5 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
// Samples further apart than this aren't taken as the same window.
const SAMPLE_GAP_MS = 20 * 60 * 1000;

// Programs where they're usually put: a Finder-started Herdr has a bare PATH.
const PATHS = 'PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"';

// Codex's limits from its own app server: hello, ask, and keep its input open
// until it answers (it ends at once when its input does), at most 15 s.
// Prints its Codex folder, then the answer's line.
export const CODEX_LIVE = PATHS + String.raw`
home=$CODEX_HOME; [ -n "$home" ] || home=$HOME/.codex
echo "$home"
command -v codex >/dev/null 2>&1 || exit 0
t=$(mktemp -d) || exit 1
trap 'rm -rf "$t"' EXIT
{ printf '%s\n' '{"id":1,"method":"initialize","params":{"clientInfo":{"name":"herdr-vitals","version":"0.3.0"}}}' '{"method":"initialized"}' '{"id":2,"method":"account/rateLimits/read"}'
  i=0; while [ $i -lt 75 ] && ! grep -q '"id":2' "$t/out" 2>/dev/null; do sleep 0.2; i=$((i+1)); done; } | codex app-server >"$t/out" 2>/dev/null
grep -m1 '"id":2' "$t/out"
exit 0
`;

// Codex's newest 50 session logs (by name is by time), for the last limits
// one of them has: one through OpenRouter has none. Prints its Codex folder,
// then that line.
export const CODEX_LOGS = String.raw`home=$CODEX_HOME; [ -n "$home" ] || home=$HOME/.codex
echo "$home"
find "$home/sessions" -name '*.jsonl' 2>/dev/null | sort -r | head -n 50 | while IFS= read -r f; do
  l=$(grep '"token_count"' "$f" 2>/dev/null | grep '"rate_limits":{' | tail -n 1)
  [ -n "$l" ] && { printf '%s\n' "$l"; break; }
done
exit 0
`;

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const iso = (ms) => new Date(ms).toISOString();
const hhmm = (ms) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

// ── Claude ────────────────────────────────────────────────────────────────

// A credentials file's (or the Keychain's) text → its access token, or why
// not. A token that's run out is left for Claude Code to renew: renewing it
// here could sign Claude Code out.
export function claudeToken(text, now) {
  const o = json(text)?.claudeAiOauth;
  if (!o?.accessToken) return { err: "not a Claude login" };
  if (o.expiresAt > 0 && o.expiresAt < now) return { err: "login expired · renews when it's next used" };
  return { token: o.accessToken };
}

// A plan as it's sold: "Max 20x", "Pro", "Team".
export function planText(tier = "", orgType = "") {
  if (tier.includes("max_20x")) return "Max 20x";
  if (tier.includes("max_5x")) return "Max 5x";
  for (const [k, v] of [["max", "Max"], ["pro", "Pro"], ["team", "Team"], ["enterprise", "Enterprise"]]) if (orgType.includes(k)) return v;
  return "";
}

// api/oauth/profile → who a login is: its account (its id and its
// organization's), email and plan. Null without an account.
export function whoOf(p) {
  if (!p?.account?.uuid) return null;
  return {
    account: `${p.account.uuid}/${p.organization?.uuid ?? ""}`,
    name: p.account.email ?? "",
    plan: planText(p.organization?.rate_limit_tier, p.organization?.organization_type),
  };
}

// api/oauth/usage → the login's limits, each with what it's for: "session",
// "week", or a model's or a surface's own.
export function limitsOf(u) {
  return (u?.limits ?? []).map((l) => {
    const model = l.scope?.model?.display_name || "";
    const label = model || l.scope?.surface?.display_name || { session: "session", weekly_all: "week" }[l.kind] || String(l.kind ?? "").replaceAll("_", " ");
    const out = { label, percent: l.percent ?? 0, severity: l.severity ?? "", resets_at: l.resets_at };
    if (l.is_active) out.active = true;
    if (model) out.model = true;
    return out;
  });
}

// Asked too often (a 429, from every session on the account): wait a minute,
// then twice as long each time it says so again, at most 15 minutes, and a
// moment more so as not to land with the rest.
export const busyWait = (fails) => Math.min(15 * 60 * 1000, 60 * 1000 * 2 ** Math.max(0, fails - 1)) + 5000;

// A 429's Retry-After (seconds, or an HTTP date) → ms to wait; 0 without one.
// At most a day, whatever it says.
export function retryAfterMs(value, now) {
  if (value == null || value === "") return 0;
  const s = Number(value);
  const ms = Number.isFinite(s) ? s * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, RETRY_AFTER_MAX_MS) : 0;
}

// The Claude app's plan-usage-history.json → the samples of one organization
// ({ t (ms), u: { fh, sd } }, oldest first) and as of when: { at, samples },
// or null. Without an organization (who the login is isn't known yet): only
// a file with one organization's samples.
export function claudeAppUsage(text, org) {
  const samples = (json(text ?? "")?.samples ?? []).filter(
    (s) => Number.isFinite(s?.t) && typeof s.org === "string" && Number.isFinite(s.u?.fh) && Number.isFinite(s.u?.sd),
  );
  if (!org) {
    const orgs = new Set(samples.map((s) => s.org));
    if (orgs.size !== 1) return null;
    [org] = orgs;
  }
  const mine = samples.filter((s) => s.org === org).sort((a, b) => a.t - b.t);
  return mine.length ? { at: mine.at(-1).t, samples: mine } : null;
}

// When the window of the newest sample's `key` (fh: session, sd: week) resets,
// in ms, and whether that's an estimate. kept: the reset Anthropic last said
// (ms, 0 if none).
// - kept after the sample: it's that window, kept is right.
// - the week, kept before: weeks reset at the same time each week, so kept
//   plus as many weeks as it takes.
// - none used: no window is open, so "reset since" (the sample's time).
// - else from the samples: the window began at or before the first sample of
//   the newest run where use only grew (from above 0, samples at most 20
//   minutes apart, none before kept), so it resets at the latest a window's
//   length after that sample: a few minutes late at most, never early.
export function appReset(samples, key, windowMs, kept = 0) {
  const last = samples.at(-1);
  if (kept > last.t) return { at: kept, estimated: false };
  if (key === "sd" && kept > 0) {
    let at = kept;
    while (at <= last.t) at += WEEK_MS;
    return { at, estimated: true };
  }
  if (!(last.u[key] > 0)) return { at: last.t, estimated: false };
  let i = samples.length - 1;
  while (i > 0) {
    const p = samples[i - 1];
    const c = samples[i];
    if (!(p.u[key] > 0) || p.u[key] > c.u[key] || c.t - p.t > SAMPLE_GAP_MS || p.t <= kept) break;
    i--;
  }
  return { at: samples[i].t + windowMs, estimated: true };
}

// A Claude account with the Claude app's newest sample, when it's newer than
// what Anthropic said (or it said none): its session and week percents, with
// the resets Anthropic last said (or estimated, appReset); the rest (a model's
// own) kept. Anthropic's "busy" doesn't matter then.
export function withApp(acct, app) {
  if (!app) return acct;
  if (acct.limits?.length && app.at <= (Date.parse(acct.at) || 0)) return acct;
  const last = app.samples.at(-1);
  const prev = acct.limits ?? [];
  const limit = (label, key, windowMs) => {
    const kept = prev.find((l) => l.label === label);
    const r = appReset(app.samples, key, windowMs, Date.parse(kept?.resets_at) || 0);
    const out = { ...kept, label, percent: last.u[key], severity: "", resets_at: iso(r.at) };
    if (r.estimated) out.estimated = true;
    else delete out.estimated;
    return out;
  };
  const { err, ...rest } = acct;
  return {
    ...rest,
    at: iso(app.at),
    limits: [limit("session", "fh", SESSION_MS), limit("week", "sd", WEEK_MS), ...prev.filter((l) => l.label !== "session" && l.label !== "week")],
  };
}

// The logins due to ask Anthropic for resets while the Claude app's samples
// are recent: every hour, every half hour while the session's reset isn't
// known (or has passed), never before Anthropic said to wait.
export function resetsDue(b, logins, now) {
  return logins.filter((l) => {
    const session = b.accounts[b.keys[l]]?.limits?.find((x) => x.label === "session");
    const every = Date.parse(session?.resets_at) > now ? RESETS_EVERY_MS : RESETS_SOON_MS;
    return now - (b.resetsAsked[l] ?? 0) >= every && now >= (b.retry[l] ?? 0);
  });
}

// ── Codex ─────────────────────────────────────────────────────────────────

// A limit's window, briefly: "session" (five hours, as Claude's), "week", "30d".
export function windowText(minutes) {
  if (minutes === 5 * 60) return "session";
  if (minutes === 7 * 24 * 60) return "week";
  if (minutes >= 24 * 60 && minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}d`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h`;
  return `${minutes}m`;
}

// The app server's answer line → { primary, secondary, plan } (windows as
// { percent, minutes, resetsAt (s) }), or null.
export function codexLive(line) {
  const r = json(line)?.result?.rateLimits;
  if (!r || (!r.primary && !r.secondary)) return null;
  const w = (x) => (x ? { percent: x.usedPercent ?? 0, minutes: x.windowDurationMins ?? 0, resetsAt: x.resetsAt ?? 0 } : null);
  return { primary: w(r.primary), secondary: w(r.secondary), plan: r.planType ?? "" };
}

// A session log's token_count line → its limits as codexLive's, and when.
export function codexLogged(line) {
  const l = json(line);
  const r = l?.payload?.rate_limits;
  if (!r || (!r.primary && !r.secondary)) return null;
  const w = (x) => (x ? { percent: x.used_percent ?? 0, minutes: x.window_minutes ?? 0, resetsAt: x.resets_at ?? 0 } : null);
  return { at: Date.parse(l.timestamp) || 0, limits: { primary: w(r.primary), secondary: w(r.secondary), plan: r.plan_type ?? "" } };
}

// A Codex folder's account, from its limits ({ at, limits }) or none yet.
export function codexAccount(home, defaultHome, got) {
  const a = { key: `codex:${home}`, kind: "codex", name: home === defaultHome ? "Codex" : `Codex (${home.split("/").pop()})`, limits: [] };
  if (!got) return { ...a, at: iso(0), err: "no limits yet: they come with its next reply" };
  a.at = iso(got.at);
  if (got.limits.plan) a.plan = got.limits.plan;
  for (const w of [got.limits.primary, got.limits.secondary]) {
    if (w) a.limits.push({ label: windowText(w.minutes), percent: w.percent, resets_at: iso(w.resetsAt * 1000) });
  }
  return a;
}

// ── OpenRouter ────────────────────────────────────────────────────────────

// When a limit that resets "daily", "weekly" or "monthly" next does, in ms:
// OpenRouter counts in UTC, weeks from Monday. 0 for one that never resets.
export function nextReset(every, now) {
  const d = new Date(now);
  const [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
  if (every === "daily") return Date.UTC(y, m, day + 1);
  if (every === "weekly") return Date.UTC(y, m, day + ((8 - d.getUTCDay()) % 7 || 7));
  if (every === "monthly") return Date.UTC(y, m + 1, 1);
  return 0;
}

// OpenRouter's /api/v1/key → the key's spend in dollars (total, and this UTC
// day, week and month), and when something caps it, that cap: { limit, left,
// resets_at?, every? ("daily", "weekly" or "monthly": how often it resets,
// when it says) }. The cap is the budget that would stop the key first
// (effective_budget), else the key's own limit. Only numbers: the key's
// label and ids are left behind.
export function openRouterSpend(r, now = Date.now()) {
  const d = r?.data ?? {};
  const out = { total: d.usage ?? 0, day: d.usage_daily ?? 0, week: d.usage_weekly ?? 0, month: d.usage_monthly ?? 0 };
  const b = d.effective_budget;
  let at = 0, every = null;
  if (b && b.limit_usd > 0) {
    out.limit = b.limit_usd;
    out.left = b.remaining_usd ?? b.limit_usd - (b.spend_usd ?? 0);
    at = Date.parse(b.resets_at) || nextReset(b.reset_interval, now);
    every = b.reset_interval;
  } else if (d.limit != null) {
    out.limit = d.limit;
    if (d.limit_remaining != null) out.left = d.limit_remaining;
    at = nextReset(d.limit_reset, now);
    every = d.limit_reset;
  }
  if (at > 0) out.resets_at = iso(at);
  if (at > 0 && ["daily", "weekly", "monthly"].includes(every)) out.every = every;
  return out;
}

// ── the book ──────────────────────────────────────────────────────────────

export function emptyBook(who = {}) {
  return { version: BOOK_VERSION, who, asked: {}, resetsAsked: {}, app: {}, retry: {}, fails: {}, keys: {}, accounts: {}, codex: null, openrouter: null };
}

function readBook(text) {
  const b = json(text ?? "");
  if (!b || b.version !== BOOK_VERSION) return emptyBook(b?.who ?? {});
  return Object.fromEntries(Object.entries(emptyBook()).map(([k, none]) => [k, b[k] ?? none]));
}

// The logins due to be asked now; fresh: every one Anthropic hasn't said to
// wait on.
export function dueLogins(b, logins, now, fresh) {
  return logins.filter((l) => (fresh || now - (b.asked[l] ?? 0) >= LIMITS_EVERY_MS) && now >= (b.retry[l] ?? 0));
}

// A login's answer into the book: its account by its key. A login that
// couldn't say keeps what was said last, and why not. Busy: waits as long as
// Anthropic said (Retry-After, ms), or the back-off if that's longer.
export function record(b, login, key, acct, now, busy, waitMs = 0) {
  if (busy) {
    b.fails[login] = (b.fails[login] ?? 0) + 1;
    const at = now + Math.max(busyWait(b.fails[login]), waitMs);
    b.retry[login] = at;
    b.asked[login] = 0; // and then straight away
    acct.err = `busy · trying again ${hhmm(at)}`;
  } else if (!acct.err) delete b.fails[login];
  b.keys[login] = key;
  const prev = b.accounts[key];
  b.accounts[key] = prev && acct.err && !acct.limits.length ? { ...prev, err: acct.err } : acct;
}

// ── one read at a time ────────────────────────────────────────────────────

// A read that hasn't answered this long is given up. Its longest calls end by
// themselves well before (a program at 30 s, Codex's app server at 15 s); one
// that never ends would otherwise hold every later read off for good.
export const READ_STUCK_MS = 2 * 60 * 1000;

// A view's reads, r: { run, since, busy }. A read starting: its number, or 0
// while the one before may still answer. r.gaveUp: this one replaced a read
// that never did.
export function beginRead(r, now) {
  if (r.busy && now - r.since < READ_STUCK_MS) return 0;
  r.gaveUp = Boolean(r.busy);
  r.busy = true;
  r.since = now;
  return ++r.run;
}

// A read over: whether it's still the view's (not given up since).
export function endRead(r, run) {
  if (run !== r.run) return false;
  r.busy = false;
  return true;
}

// ── now ───────────────────────────────────────────────────────────────────

// Usage now: { accounts: [Claude's, Codex's], openrouter }. io: { exec(cmd,
// args) → {code, stdout}, readTextFile(path) → text | null, writeTextFile(path,
// text, expected), fetch(url, opts), home, darwin, bookPath }.
export async function usageNow(io, now, fresh = false) {
  // Who's logged in: ~/.claude's file can hold only MCP servers' logins, and
  // then (on macOS) Claude's own is in the Keychain.
  const file = `${io.home}/.claude/.credentials.json`;
  const fileText = await io.readTextFile(file).catch(() => null);
  const logins = claudeToken(fileText ?? "", 0).token ? [file] : io.darwin ? [KEYCHAIN] : [];

  // The Claude app's samples, each login's by its organization (one not yet
  // known: only when it's the one login).
  const appText = io.darwin && logins.length ? await io.readTextFile(`${io.home}/${CLAUDE_APP_FILE}`).catch(() => null) : null;
  const appOf = (b, l) => {
    const org = b.who[l]?.account?.split("/")[1];
    return appText && (org || logins.length === 1) ? claudeAppUsage(appText, org) : null;
  };

  // Claim what's due in the book before asking, so another copy doesn't ask too.
  // The app's samples recent: only for the resets, whatever fresh says.
  let due = [];
  let codexDue = false;
  let orDue = false;
  await updateBook(io, (b) => {
    const appFresh = logins.filter((l) => {
      const app = appOf(b, l);
      return app != null && now - app.at < CLAUDE_APP_FRESH_MS;
    });
    const rest = logins.filter((l) => !appFresh.includes(l));
    due = [...resetsDue(b, appFresh, now), ...dueLogins(b, rest, now, fresh)];
    for (const l of due) if (appFresh.includes(l)) b.resetsAsked[l] = now;
    codexDue = fresh || !b.codex || now - (b.codex.asked ?? 0) >= CODEX_EVERY_MS;
    const orEvery = b.openrouter?.spend?.err ? OPENROUTER_RETRY_MS : OPENROUTER_EVERY_MS;
    orDue = fresh || !b.openrouter || now - (b.openrouter.asked ?? 0) >= orEvery;
    for (const l of due) b.asked[l] = now;
    if (codexDue) b.codex = { ...b.codex, asked: now };
    if (orDue) b.openrouter = { ...b.openrouter, asked: now };
  });

  const answers = await Promise.all(due.map((l) => askClaude(io, l, now)));
  const [live, logs, orGot] = await Promise.all([
    codexDue ? io.exec("sh", ["-c", CODEX_LIVE]).catch(() => null) : null,
    io.exec("sh", ["-c", CODEX_LOGS]).catch(() => null),
    orDue ? openRouterNow(io, now) : null,
  ]);

  const b = await updateBook(io, (b) => {
    due.forEach((l, i) => {
      const { key, acct, who, busy, wait } = answers[i];
      if (who) b.who[l] = who;
      record(b, l, key, acct, now, busy, wait);
    });
    // The Claude app's newest sample of each login, as read (for a look, not
    // used again: the file is read each time).
    for (const l of logins) {
      const s = appOf(b, l)?.samples.at(-1);
      if (s) b.app[l] = { at: iso(s.t), session: s.u.fh, week: s.u.sd };
    }
    const got = live && codexLive(live.stdout.split("\n")[1]);
    if (got) b.codex = { asked: now, at: now, limits: got };
    // OpenRouter's numbers (never its key); one that couldn't say keeps what
    // it said last, and why not.
    if (orGot) {
      const prev = b.openrouter?.spend;
      b.openrouter = { asked: now, spend: orGot.err && prev && !prev.err ? { ...prev, err: orGot.err } : orGot };
    }
  });

  const accounts = [];
  const seen = new Set();
  for (const l of logins) {
    let a = b.accounts[b.keys[l]];
    const app = appOf(b, l);
    if (!a && app) {
      const who = b.who[l];
      a = { key: `claude:${who ? who.account : l}`, kind: "claude", name: who?.name ?? "", limits: [], at: iso(0) };
      if (who?.plan) a.plan = who.plan;
    }
    if (a) a = withApp(a, app);
    if (a && !seen.has(a.key)) {
      seen.add(a.key);
      accounts.push(a);
    }
  }
  const home = (logs?.stdout ?? "").split("\n")[0].trim() || `${io.home}/.codex`;
  const kept = b.codex?.limits ? { at: b.codex.at, limits: b.codex.limits } : null;
  accounts.push(codexAccount(home, `${io.home}/.codex`, kept ?? codexLogged((logs?.stdout ?? "").split("\n")[1])));
  return { accounts, openrouter: b.openrouter?.spend ?? null };
}

// The book, read, changed and written back whole; another copy's write in
// between: read again and change that (twice at most).
async function updateBook(io, change) {
  for (let i = 0; ; i++) {
    const text = await io.readTextFile(io.bookPath).catch(() => null);
    const b = readBook(text);
    change(b);
    try {
      await io.writeTextFile(io.bookPath, JSON.stringify(b), text);
      return b;
    } catch (e) {
      if (i >= 2) return b;
    }
  }
}

// One login asked: { key, acct, who?, busy, wait (ms, a 429's Retry-After) }.
async function askClaude(io, login, now) {
  let text = null;
  if (login === KEYCHAIN) {
    const r = await io.exec("security", ["find-generic-password", "-s", KEYCHAIN.slice("keychain:".length), "-w"]).catch(() => null);
    if (r?.code === 0) text = r.stdout;
  } else text = await io.readTextFile(login).catch(() => null);
  const tok = text == null ? { err: "can't read the login" } : claudeToken(text, now);

  const b = readBook(await io.readTextFile(io.bookPath).catch(() => null));
  let who = b.who[login];
  let fresh = null;
  if (tok.token && (!who || now - (who.at ?? 0) > PROFILE_EVERY_MS)) {
    const got = whoOf((await anthropic(io, "/api/oauth/profile", tok.token)).body);
    if (got) who = fresh = { ...got, at: now };
  }
  const key = `claude:${who ? who.account : login}`;
  const acct = { key, kind: "claude", name: who?.name ?? "", limits: [], at: iso(now) };
  if (who?.plan) acct.plan = who.plan;
  if (tok.err) return { key, acct: { ...acct, err: tok.err }, who: fresh, busy: false };
  const r = await anthropic(io, "/api/oauth/usage", tok.token);
  if (r.status === 429) return { key, acct, who: fresh, busy: true, wait: retryAfterMs(r.retryAfter, now) };
  if (r.err) return { key, acct: { ...acct, err: r.err }, who: fresh, busy: false };
  return { key, acct: { ...acct, limits: limitsOf(r.body) }, who: fresh, busy: false };
}

// Anthropic's API, as Claude Code asks it, with the login's token: sent there
// and nowhere else. { status, body } or { err }.
async function anthropic(io, path, token) {
  try {
    const r = await io.fetch(API + path, {
      headers: { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20", "User-Agent": "herdr-vitals" },
    });
    if (r.status === 429) return { status: 429, retryAfter: r.headers?.get?.("retry-after") ?? null };
    if (!r.ok) return { status: r.status, err: `Anthropic said ${r.status}` };
    return { status: r.status, body: json(await r.text()) };
  } catch {
    return { err: "couldn't reach Anthropic" };
  }
}

// OpenRouter's spend on OPENROUTER_API_KEY: sent there and nowhere else. zsh
// reads ~/.zshenv, where a key set for a Finder-started Herdr has to be.
async function openRouterNow(io, now) {
  const r = await io.exec("zsh", ["-c", 'printf %s "$OPENROUTER_API_KEY"']).catch(() => null);
  const key = r?.stdout?.trim();
  if (!key) return { day: 0, week: 0, month: 0, err: "OPENROUTER_API_KEY isn't set" };
  try {
    const res = await io.fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}`, "User-Agent": "herdr-vitals" } });
    if (!res.ok) return { day: 0, week: 0, month: 0, err: `OpenRouter said ${res.status}` };
    return openRouterSpend(json(await res.text()), now);
  } catch (e) {
    const why = String(e?.message ?? e).split(key).join("…").split("\n")[0].slice(0, 120);
    return { day: 0, week: 0, month: 0, err: `couldn't reach OpenRouter: ${why}` };
  }
}
