// usageIO: what usage.js runs and reads, in a mod. Its book is kept in the app's data folder
// (data/vitals-usage.json).

import { exec, home, appHome, readTextFile, writeTextFile, window as appWindow } from "herdr";

let dataDir = null;

/** step(text): the call a read is on, for when it never answers. → usage.js's io. */
export async function usageIO(step) {
  const dir = `${appHome()}/data`;
  const on = (what, fn) => (...a) => {
    step(`${what} ${String(a[0]).split(/[/?]/).pop()}`);
    return fn(...a);
  };
  if (dataDir !== dir) {
    step("mkdir data");
    await exec("mkdir", ["-p", dir]);
    dataDir = dir;
  }
  return {
    exec: on("run", (cmd, args) => exec(cmd, args)),
    readTextFile: on("read", (path) => readTextFile(path)),
    writeTextFile: on("write", writeTextFile),
    fetch: on("fetch", (url, opts) => fetch(url, opts)),
    home: home(),
    darwin: appWindow().platform === "macos",
    bookPath: `${dir}/vitals-usage.json`,
  };
}
