// How much Herdr uses, turned into numbers: the process tree from `ps` (the
// app, herdr-core and everything started in Herdr's terminals)
// and a macOS `sample` of the app, split into mods, terminals and the rest.
// Pure: no gpui, no herdr.

// The Herdr window process, herdr-core (daemons and helpers).
const APP = /Herdr\.app\/Contents\/MacOS\/Herdr$/;
const CORE = /(^|\/)herdr-core$/;

// `ps -axo pid=,ppid=,%cpu=,rss=,comm=` lines into processes (rss in KB).
export function parsePs(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(.+)$/);
    if (!m) continue;
    out.push({ pid: +m[1], ppid: +m[2], cpu: parseFloat(m[3].replace(",", ".")), rss: +m[4], comm: m[5].trim() });
  }
  return out;
}

const zero = () => ({ cpu: 0, rss: 0, n: 0 });
const add = (b, p) => { b.cpu += p.cpu; b.rss += p.rss; b.n += 1; };

// Herdr's processes and their descendants, in three parts that add up to the
// total: `agents` (everything below herdr-core that isn't herdr-core: shells,
// agents, their tools), `app` (the window process itself) and `rest`
// (herdr-core, programs the app starts for mods).
// Returns null when Herdr isn't running.
export function herdrUsage(procs) {
  const kids = new Map();
  for (const p of procs) {
    if (!kids.has(p.ppid)) kids.set(p.ppid, []);
    kids.get(p.ppid).push(p);
  }
  const total = zero(), agents = zero(), app = zero(), rest = zero();
  let appPid = null;
  const seen = new Set();
  const walk = (root) => {
    const stack = [[root, false]];
    while (stack.length) {
      const [p, underCore] = stack.pop();
      if (seen.has(p.pid) || p.pid <= 1) continue;
      seen.add(p.pid);
      const core = CORE.test(p.comm);
      add(total, p);
      if (underCore && !core) add(agents, p);
      else if (APP.test(p.comm)) {
        add(app, p);
        if (appPid === null) appPid = p.pid;
      } else add(rest, p);
      for (const c of kids.get(p.pid) ?? []) stack.push([c, underCore || core]);
    }
  };
  // The app first, so its pid is the first window process.
  for (const p of procs) if (APP.test(p.comm)) walk(p);
  for (const p of procs) if (CORE.test(p.comm)) walk(p);
  return total.n ? { total, agents, app, rest, appPid } : null;
}

// What a frame belongs to, by its function name.
const MODS = /rquickjs|^JS_|^js_|herdr_app::mods::|gpui_shell::/;
const TERMINALS = /herdr_app::terminal::|herdr_app::vt::|^ghostty_|^terminal\./;

// Leaf frames where a thread waits rather than works (kernel traps and
// blocking calls); their samples are idle time, not CPU.
const IDLE = new Set([
  "mach_msg2_trap", "mach_msg_trap", "semaphore_wait_trap", "semaphore_timedwait_trap",
  "__workq_kernreturn", "__psynch_cvwait", "__psynch_mutexwait", "__psynch_rw_rdlock",
  "__psynch_rw_wrlock", "__ulock_wait", "__ulock_wait2", "__semwait_signal",
  "__semwait_signal_nocancel", "__select", "__pselect", "poll", "__poll_nocancel",
  "kevent", "kevent64", "kevent_qos", "kevent_id", "read", "__read_nocancel",
  "recvfrom", "__recvfrom", "recvmsg", "__recvmsg", "__recvfrom_nocancel", "accept",
  "__accept", "__sigsuspend", "__sigsuspend_nocancel", "wait4", "__wait4",
  "__wait4_nocancel", "start_wqthread", "thread_start",
]);

// A frame's function: "foo  (in Herdr) + 12  [0x…]" -> "foo".
function frameName(text) {
  const i = text.indexOf("  (in ");
  return (i >= 0 ? text.slice(0, i) : text).trim();
}

function category(name) {
  if (MODS.test(name)) return "mods";
  if (TERMINALS.test(name)) return "terminals";
  return null;
}

// macOS `sample` output into sample counts: { mods, terminals, ui, busy, idle,
// samples } over every thread. Each frame's own samples (its count less its
// children's) go to the nearest frame on its path that is mod or terminal
// code, else to ui; samples whose own frame is a wait are idle. Returns null
// when the text has no call graph.
export function parseSample(text) {
  const start = text.search(/^Call graph:$/m);
  if (start < 0) return null;
  const counts = { mods: 0, terminals: 0, ui: 0, busy: 0, idle: 0, samples: 0 };
  // Open frames, outermost first: depth, count, children's count, category.
  const stack = [];
  const close = (node) => {
    const own = node.count - node.childCount;
    if (own <= 0 || node.thread) return;
    if (IDLE.has(node.name)) counts.idle += own;
    else {
      counts[node.cat ?? "ui"] += own;
      counts.busy += own;
    }
  };
  const lines = text.slice(start).split("\n").slice(1);
  for (const line of lines) {
    if (line.trim() === "") {
      if (stack.length) break;
      continue;
    }
    const m = line.match(/^([\s+!:|]*)(\d+) (.*)$/);
    if (!m) break;
    const depth = m[1].length, count = +m[2], name = frameName(m[3]);
    while (stack.length && stack[stack.length - 1].depth >= depth) close(stack.pop());
    const parent = stack[stack.length - 1];
    const thread = !parent;
    if (parent) parent.childCount += count;
    else counts.samples += count;
    stack.push({ depth, count, childCount: 0, name, thread, cat: category(name) ?? parent?.cat ?? null });
  }
  while (stack.length) close(stack.pop());
  return counts.samples ? counts : null;
}

// A sample's busy shares times the app's CPU (% of one core): each part's CPU.
export function splitCpu(counts, appCpu) {
  if (!counts || counts.busy === 0) return { mods: 0, terminals: 0, ui: 0 };
  const f = appCpu / counts.busy;
  return { mods: counts.mods * f, terminals: counts.terminals * f, ui: counts.ui * f };
}

// Memory, briefly: 812 MB, 3.1 GB (from KB).
export function formatMem(kb) {
  const mb = kb / 1024;
  return mb >= 1000 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

// CPU % of one core, briefly: 0.4 -> "0", 7.6 -> "8".
export const pct = (n) => `${Math.round(n)}`;
