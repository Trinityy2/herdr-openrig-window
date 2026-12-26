import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, theme, run, window, keys, exec, props, openOverlay, checking } from "herdr";
import { parsePs, herdrUsage, parseSample, splitCpu, formatMem, pct } from "./procs.js";
import { usageNow, beginRead, endRead } from "./usage.js";
import { usageIO } from "./usage-io.js";
import { HUES, tint } from "./look.js";
import { usageProviders, popupHeight, footerFit, POPUP } from "./limits.js";
import { OverlayView } from "./overlay-view.js";

// The status bar: each AI provider's limits as mini bars (limits.js), then CPU and memory of
// everything Herdr runs, its terminals and its own app. A changed copy of Herdr's
// `workspace-status` mod (Apache-2.0, see NOTICE). Props: { machine: false } leaves the machine
// label out, { background: "<theme colour name or #hex>" } replaces the canvas background.
// Opened with props { popup: true }: the usage popup, every provider and window in full.
const MONO = "JetBrains Mono";

// ps totals are cheap; a `sample` of the app costs ~0.45 s of CPU (mostly
// symbolication), so the mods/terminals/UI split is refreshed once a minute.
const PS_EVERY = 3000;
const SAMPLE_EVERY = 60000;
const USAGE_EVERY = 60000;
const FOOT_BAR = { w: 32, h: 3 };
const WEEK_LINE = { h: 2, gap: 2, alpha: 0.6 };
const POPUP_BAR = { w: 170, h: 5 };
const POPUP_W = 380;

// One 1 s sample of the app, cut to its call graph without addresses. Skips
// (exit 3) while any `sample` already runs: another copy, or a reload's.
const SAMPLE_SCRIPT = String.raw`
pgrep -qx sample && exit 3
/usr/bin/sample "$1" 1 -mayDie -file /dev/stdout 2>&1 |
  /usr/bin/sed -n -E '/^Call graph:/,/^Total number in stack/{s/ \+ [0-9,]+  \[[^]]*\]$//;p;}
/cannot examine|not permitted|failed/p'
`;

const clock = (d) => [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");

// Rough text width at the bar's 11 px mono, for dropping parts when narrow.
const textW = (s) => s.length * 6.7;

// A level's theme colour, for text and for a bar past the provider's hue.
const levelColor = (t, l) => ({ hot: t.blocked, warn: t.ansi3 })[l] ?? t.foreground;

export default class OpenRigStatus extends OverlayView {
  init(p, cx) {
    super.init(p, cx);
    this.popup = Boolean(props()?.popup);
    this.showMachine = props()?.machine !== false;
    this.background = props()?.background ?? "canvas";
    this.ai = props()?.ai ?? null; // usage.js's usageNow(); the popup's starts as the footer's
    this.aiRead = { run: 0, since: 0, busy: false };
    this.readAi(cx);
    cx.timer.every(USAGE_EVERY, (cx) => this.readAi(cx));
    if (this.popup) return;
    this.usage = null;      // herdrUsage(): total, agents, app, rest, appPid
    this.counts = null;     // parseSample() of the last good sample
    this.sampledAt = null;  // when that sample was taken
    this.splitError = null; // why the split is unavailable
    this.sampling = false;
    this.cores = null;
    this.width = null;
    cx.timer.every(PS_EVERY, (cx) => this.readPs(cx));
    cx.timer.every(SAMPLE_EVERY, (cx) => this.sampleApp(cx));
    this.readPs(cx);
    cx.spawn(async (cx) => {
      try { this.cores = parseInt((await exec("sysctl", ["-n", "hw.ncpu"])).stdout, 10) || null; } catch {}
      cx.notify();
    });
  }

  readAi(cx) {
    if (checking()) return;
    const run = beginRead(this.aiRead, Date.now());
    if (!run) return;
    cx.spawn(async (cx) => {
      let got = null;
      try { got = await usageNow(await usageIO(() => {}), Date.now()); } catch {}
      if (!endRead(this.aiRead, run)) return;
      if (got) this.ai = got;
      cx.notify();
    });
  }

  openUsage(providers) {
    openOverlay({ mod: "openrig-status", kind: "popup", width: POPUP_W, height: popupHeight(providers), props: { popup: true, ai: this.ai } });
  }

  bar(t, w, hue, { w: width, h, round = 0 }) {
    const fill = w.level === "ok" ? hue : levelColor(t, w.level);
    return div().flex_none().w(width).h(h).rounded(round).bg(t.selected)
      .child(div().h(h).w(Math.round((width * Math.min(100, w.left)) / 100)).rounded(round).bg(fill));
  }

  // Time left in the week, underlining the provider's name and bars: one colour whatever is left.
  weekLine(t, week) {
    return div().w_full().h(WEEK_LINE.h).bg(t.selected)
      .child(div().h(WEEK_LINE.h).w(`${Math.max(0, Math.min(100, week))}%`).bg(tint(t.ansi3, WEEK_LINE.alpha)));
  }

  // A provider in the footer: its name in its hue and a bar a window, underlined by the
  // week's time left, then the tightest window's %.
  provider(t, p) {
    const hue = HUES[p.key] ?? t.accent;
    return h_flex().gap(6).items_center().flex_shrink_0()
      .child(v_flex().gap(WEEK_LINE.gap)
        .child(h_flex().gap(6).items_center()
          .child(div().text_color(hue).child(p.short))
          .child(v_flex().gap(1).children(p.wins.map((w) => this.bar(t, w, hue, FOOT_BAR)))))
        .when(p.week != null, (el) => el.child(this.weekLine(t, p.week))))
      .child(div().font_semibold().text_color(levelColor(t, p.top.level)).child(p.top.text));
  }

  renderPopup(t) {
    const providers = usageProviders(this.ai, Date.now());
    const line = (id) => h_flex().id(id).h(POPUP.line).gap(10).items_center();
    const body = providers.map((p) => {
      const hue = HUES[p.key] ?? t.accent;
      return v_flex().id(`usage-${p.id}`).gap(POPUP.lineGap)
        .child(div().h(POPUP.name).font_semibold().text_color(hue).child(p.name))
        .children(p.wins.length
          ? p.wins.map((w, i) => line(`usage-${p.id}-${i}`)
            .child(div().w(22).flex_none().text_color(t.muted).child(w.label))
            .child(this.bar(t, w, hue, { ...POPUP_BAR, round: 2 }))
            .child(div().w(48).flex_none().text_right().font_semibold().text_color(levelColor(t, w.level)).child(w.text))
            .when(Boolean(w.reset), (el) => el.child(div().text_color(t.muted).child(`↻${w.reset}`))))
          : [line(`usage-${p.id}-note`).child(div().truncate().text_color(t.muted).child(p.note))]);
    });
    return this.escapable(v_flex().id("usage-popup").size_full().px(18).py(POPUP.padY).gap(POPUP.gap)
      .bg(t.chrome).font_family(MONO).text_size(11).text_color(t.foreground)
      .child(h_flex().h(POPUP.head).items_center().justify_between()
        .child(div().text_size(13).font_semibold().child("USAGE"))
        .child(div().text_color(t.muted).child("Esc closes")))
      .when(!providers.length, (el) => el.child(div().text_color(t.muted).child("Reading…")))
      .children(body));
  }

  // CPU and resident memory of Herdr's processes and everything they started.
  readPs(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("ps", ["-axo", "pid=,ppid=,%cpu=,rss=,comm="]);
        this.usage = herdrUsage(parsePs(r.stdout));
      } catch {
        this.usage = null;
      }
      // The first split as soon as the app's pid is known.
      if (this.usage?.appPid && !this.counts && !this.splitError && !this.sampling) this.sampleApp(cx);
      cx.notify();
    });
  }

  // Samples the app's stacks for 1 s; keeps the last good split on a skip.
  sampleApp(cx) {
    const pid = this.usage?.appPid;
    if (!pid || this.sampling) return;
    this.sampling = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", SAMPLE_SCRIPT, "sh", String(pid)]);
        if (r.code !== 3) {
          const counts = parseSample(r.stdout);
          if (counts) {
            this.counts = counts;
            this.sampledAt = new Date();
            this.splitError = null;
          } else {
            this.splitError = (r.stdout + r.stderr).trim().split("\n")[0] || "sample gave no call graph";
          }
        }
      } catch (e) {
        this.splitError = `can't run /usr/bin/sample (${e?.message ?? e})`;
      }
      this.sampling = false;
      cx.notify();
    });
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  tooltip(u, split) {
    const procs = (n) => `${n} process${n === 1 ? "" : "es"}`;
    const lines = [
      `Total (everything Herdr runs): ${formatMem(u.total.rss)} · ${pct(u.total.cpu)}% CPU (${procs(u.total.n)})`,
      `  Terminals (agents, shells, tools): ${formatMem(u.agents.rss)} · ${pct(u.agents.cpu)}% (${procs(u.agents.n)})`,
      `  Herdr app: ${formatMem(u.app.rss)} · ${pct(u.app.cpu)}%`,
    ];
    if (split) lines.push(`    mods ${pct(split.mods)}% · terminals ${pct(split.terminals)}% · UI ${pct(split.ui)}%`);
    lines.push(`  herdr-core & helpers: ${formatMem(u.rest.rss)} · ${pct(u.rest.cpu)}% (${procs(u.rest.n)})`);
    lines.push("", `CPU is % of one core${this.cores ? `, of ${this.cores} cores` : ""} (100% = 1 core).`,
      "Memory is summed resident memory (RSS) per group; shared pages count once per process, so it runs high.");
    if (this.counts) {
      const c = this.counts;
      const share = (n) => `${Math.round((100 * n) / (c.busy || 1))}%`;
      lines.push(`App split sampled at ${clock(this.sampledAt)} (once a minute): ${c.busy} busy stacks in 1 s,`,
        `  mods ${share(c.mods)} · terminals ${share(c.terminals)} · UI ${share(c.ui)}, applied to the app's CPU.`);
    }
    if (this.splitError) lines.push(`App split unavailable: ${this.splitError}`);
    else if (!this.counts) lines.push("App split: sampling…");
    return lines.join("\n");
  }

  render() {
    const t = theme();
    if (this.popup) return this.renderPopup(t);
    const space = spaces().find(s => s.active);
    const u = this.usage;
    const split = u && this.counts && !this.splitError ? splitCpu(this.counts, u.app.cpu) : null;

    const machine = space?.machine ?? "This computer";
    const providers = usageProviders(this.ai, Date.now());
    const barred = providers.filter((p) => p.wins.length);
    // CPU (% of one core) then memory: everything, what runs in the terminals, and Herdr's own app.
    const use = (g) => `${pct(g.cpu)}% · ${formatMem(g.rss)}`;
    const groups = u ? [["TOTAL", use(u.total)], ["TERMINALS", use(u.agents)], ["HERDR", use(u.app)]] : [];
    const hint = this.hint();

    const SEP = 25;
    const fit = footerFit({
      fixed: 28 + (this.showMachine ? 19 + textW(machine) : 0),
      hint: SEP + textW(hint),
      groups: groups.map(([k, v]) => ({ key: k, w: SEP + textW(`${k} ${v}`) })),
      providers: barred.map((p) => ({ id: p.id, left: p.top.left, w: 18 + textW(p.short) + 12 + FOOT_BAR.w + textW(p.top.text) })),
      usageSep: this.showMachine ? SEP : 0,
    }, this.width || Infinity);
    const shownGroups = groups.filter(([k]) => fit.groups.has(k));
    const shownProviders = barred.filter((p) => fit.providers.has(p.id));

    const sep = () => div().flex_none().w(1).h(12).bg(t.border);
    const label = (icon, text) => h_flex().gap(7).items_center().flex_shrink_0().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13).text_color(t.accent)).child(text);
    const group = ([k, v]) => h_flex().gap(5).items_center().flex_shrink_0()
      .child(div().text_color(t.muted).child(k)).child(div().text_color(t.foreground).child(v));
    return h_flex().id("root").on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .size_full().px(16).gap(12).items_center().overflow_hidden().bg(t[this.background] ?? this.background).font_family(MONO).text_size(11).text_color(t.foreground)
      .when(this.showMachine, el => el.child(label(space?.machine ? "server" : "monitor", machine)))
      .when(shownProviders.length > 0, el => el.when(this.showMachine, el => el.child(sep()))
        .child(h_flex().id("ai-usage").gap(18).items_center().flex_shrink_0().cursor_pointer().tooltip("AI usage · click for detail")
          .on_click(() => this.openUsage(providers))
          .children(shownProviders.map((p) => this.provider(t, p)))))
      .child(div().flex_1())
      .when(shownGroups.length > 0, el => el.child(h_flex().id("herdr-usage").gap(12).items_center().flex_shrink_0().tooltip(this.tooltip(u, split))
        .children(shownGroups.flatMap((g, i) => [...(i ? [sep()] : []), group(g)]))))
      .when(fit.hint, el => el.child(sep()).child(div().id("palette").flex_shrink_0().text_color(t.dim).on_click(() => run("app.palette")).child(hint)));
  }
}
