// Checks in ?demo that writes land in the profile the page shows, even when the pad switches profile.
// Needs Chrome and web/ served (python3 -m http.server 8909 in web/). No keyboard needed.
// usage: node tools/demo-profile-sync.mjs [--url http://localhost:8909] [--record out.mp4] [--chrome <path>]
// --record also saves a captioned video of the first scenarios (needs ffmpeg).
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const BASE_URL = arg("--url", "http://localhost:8909");
const RECORD = arg("--record", null);
const CHROME = arg("--chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = (ms) => (RECORD ? sleep(ms) : null); // captions only need reading time in the video
const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`Timed out: ${what}`); })]);

const tmp = mkdtempSync(path.join(os.tmpdir(), "w909-demo-"));
const profileDir = path.join(tmp, "profile");
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profileDir}`,
  "--window-size=1280,860", "--no-first-run", "about:blank"], { stdio: "ignore" });
const exited = new Promise((r) => chrome.once("exit", r));
const failedToStart = new Promise((_, reject) => chrome.once("error", (e) => reject(new Error(`Couldn't start Chrome: ${e.message}`))));

// Chrome picks a free port and writes it to DevToolsActivePort in its profile, so we only ever talk to our own instance.
async function devtoolsPort() {
  for (let n = 0; n < 100; n++) {
    try { return Number(readFileSync(path.join(profileDir, "DevToolsActivePort"), "utf8").split("\n")[0]); } catch { await sleep(100); }
  }
  throw new Error("Chrome didn't open a DevTools port");
}

let ws;
try {
  const port = await Promise.race([devtoolsPort(), failedToStart]);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await withTimeout(new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error("DevTools connection failed")); }), 5000, "DevTools connection");

  let id = 0;
  const pending = new Map();
  const errors = [];
  const frames = [];
  let dialogAnswer = true;
  let lastDialog = null;
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description);
    if (d.method === "Page.javascriptDialogOpening") {
      lastDialog = d.params.message;
      send("Page.handleJavaScriptDialog", { accept: dialogAnswer });
    }
    if (d.method === "Page.screencastFrame") {
      frames.push({ data: d.params.data, t: d.params.metadata.timestamp });
      send("Page.screencastFrameAck", { sessionId: d.params.sessionId });
    }
  };
  const send = (method, params = {}) => withTimeout(new Promise((r) => {
    const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
  }), 15000, method);
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
    return r.result.result.value;
  };
  const waitFor = async (expr, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
      const v = await ev(expr);
      if (v) return v;
    }
    return false;
  };

  // Runs before the page's own scripts on every load: 2D view (the knob press is easy to see there), a caption bar
  // for the video, and direct reads of the emulated pad that bypass the page.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    localStorage.setItem("w909-3d", "0");
    window.caption = (text) => {
      let c = document.getElementById("demo-caption");
      if (!c) {
        c = Object.assign(document.createElement("div"), { id: "demo-caption" });
        c.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:9999;padding:14px 20px;font:600 19px system-ui;" +
          "background:#fabf46;color:#000;text-align:center";
        document.body.append(c);
      }
      c.textContent = text;
    };
    // One packet to the emulated pad: 00 01 cmd seq arg addrLo addrHi len data… (see PROTOCOL.md). Returns len reply bytes.
    window.pkt = async (cmd, arg, addr, len, ...data) => {
      const h = W909Mock.last;
      await h.sendFeatureReport(6, Uint8Array.from([0, 1, cmd, 0, arg, addr & 0xff, addr >> 8, len, ...data]));
      return Array.from(new Uint8Array((await h.receiveFeatureReport(6)).buffer).slice(9, 9 + len));
    };
    window.padProfile = async () => (await pkt(0x82, 2, 0, 1))[0];
    window.onProfile = async (profile, fn) => {
      const was = await padProfile();
      await pkt(0x02, 2, 0, 1, profile);
      try { return await fn(); } finally { await pkt(0x02, 2, 0, 1, was); }
    };
    window.keyIn = (profile, index) => onProfile(profile, async () => (await pkt(0x84, 0, index * 4, 4)).join(","));
    window.lightIn = (profile) => onProfile(profile, async () => JSON.stringify([await pkt(0x89, 0, 0, 3), await pkt(0x89, 0, 25, 25)]));
    window.macroIn = (profile, slot) => onProfile(profile, async () => (await pkt(0x88, slot, 0, 8)).join(","));
    window.shownProfile = () => [...document.querySelectorAll("#profiles button")].findIndex((b) => b.classList.contains("on"));
    window.idle = () => typeof W909Mock !== "undefined" && !!W909Mock.last && shownProfile() >= 0 && !document.body.classList.contains("busy");
    window.toastText = () => (document.getElementById("toast").hidden ? "" : document.getElementById("toast").textContent);
    // Opens a key in the editor, sets the Key tab's key (#ed-key) or the Type text tab's text (#ed-text), and clicks
    // Apply. Returns the profile the page showed at that moment.
    window.edit = (index, tab, value) => {
      document.querySelector('.slot[data-key="' + index + '"]').click();
      document.querySelector('#ed-tabs [data-tab="' + tab + '"]').click();
      document.getElementById("ed-" + tab).value = String(value);
      const shown = shownProfile();
      document.getElementById("toast").hidden = true;
      document.getElementById("ed-apply").click();
      return shown;
    };
    window.switchBehindPage = () => pkt(0x02, 2, 0, 1, 1 - shownProfile());` });

  const open = async () => {
    await send("Page.navigate", { url: `${BASE_URL}/?demo` });
    if (!(await waitFor(`typeof idle === "function" && idle()`, 10000))) throw new Error("The demo page didn't load");
  };
  const afterApply = () => waitFor(`idle() && toastText()`, 8000);

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  await open();
  if (RECORD) await send("Page.startScreencast", { format: "jpeg", quality: 85, maxWidth: 1280, maxHeight: 860 });

  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
  const P = (i) => `Profile ${i + 1}`;
  const Z = "2,29,0,0", X = "2,27,0,0", Y = "2,28,0,0"; // key actions for Z, X, Y
  const say = async (text, ms) => { await ev(`caption(${JSON.stringify(text)})`); await pause(ms); };

  // 1. The knob cycles the profile on the pad. Does the page follow?
  await say(`The page shows ${P(await ev("shownProfile()"))}. Press the knob on the pad (factory action: profile cycle)…`, 3000);
  await ev(`W909Mock.last.press(34)`);
  await waitFor(`(async () => idle() && shownProfile() === await padProfile())()`, 3000);
  let shown = await ev(`shownProfile()`), pad = await ev(`padProfile()`);
  check("page follows a profile switch on the pad", shown === pad, { shown, pad });
  await say(`After the knob press, the pad is on ${P(pad)}. The page shows ${P(shown)}.`, 3000);

  // 2. Change a key right after. It must land in the profile the page showed when Apply was clicked.
  await say("Change key 1 to Z and click Apply…", 2000);
  const shown2 = await ev(`edit(40, "key", 0x1d)`);
  await afterApply();
  const where2 = [await ev(`keyIn(0, 40)`), await ev(`keyIn(1, 40)`)].map((v) => v === Z);
  check("an edit after a knob press lands in the profile shown", where2[shown2] && !where2[1 - shown2], { shown2, where2 });
  await say(where2[shown2] ? `Z was saved to ${P(shown2)}, the profile the page shows.`
    : `Z was saved to ${P(where2.indexOf(true))}, but the page showed ${P(shown2)} when Apply was clicked.`, 3500);

  // 3. The pad switches without the page seeing a key press (e.g. while the page was closed). Apply asks first.
  for (const answer of [true, false]) {
    await open();
    await ev(`switchBehindPage()`);
    const before = [await ev(`keyIn(0, 41)`), await ev(`keyIn(1, 41)`)];
    const padNow = await ev(`padProfile()`);
    await say(`The pad switched to ${P(padNow)} without the page seeing it. Change key 7 to ${answer ? "X" : "Y"} and click Apply…`, 3000);
    dialogAnswer = answer;
    lastDialog = null;
    const shownAt = await ev(`edit(41, "key", ${answer ? 0x1b : 0x1c})`);
    await afterApply();
    const after = [await ev(`keyIn(0, 41)`), await ev(`keyIn(1, 41)`)];
    const changed = [0, 1].filter((p) => after[p] !== before[p]);
    const toast = await ev(`toastText()`);
    shown = await ev(`shownProfile()`); pad = await ev(`padProfile()`);
    if (lastDialog) await say(`The page asked: “${lastDialog.replace(/\n+/g, " ")}” → ${answer ? "OK" : "Cancel"}`, 4000);
    if (answer) {
      check("after a missed switch, OK switches the pad back and saves to the profile shown",
        lastDialog && after[shownAt] === X && changed.length === 1 && pad === shownAt, { lastDialog, shownAt, changed, pad });
      await say(changed.length === 1 && changed[0] === shownAt
        ? `X was saved to ${P(shownAt)}, the profile the page shows, and the pad is back on ${P(pad)}.`
        : `X was saved to ${P(changed[0])}, but the page showed ${P(shownAt)} when Apply was clicked.`, 4000);
    } else {
      check("after a missed switch, Cancel writes nothing and shows the pad's profile",
        lastDialog && changed.length === 0 && shown === pad && /Nothing was changed/.test(toast), { lastDialog, changed, shown, pad, toast });
      await say(changed.length === 0 ? `Nothing was written. The page now shows ${P(shown)}: “${toast}”`
        : `Y was saved to ${P(changed[0])}, but the page showed ${P(shownAt)} when Apply was clicked.`, 4500);
    }
  }
  if (RECORD) await send("Page.stopScreencast");

  // 4. (not recorded) A light show is running when the knob switches profile.
  await open();
  const light4 = [await ev(`lightIn(0)`), await ev(`lightIn(1)`)];
  await ev(`document.querySelector('#shows button[data-show="0"]').click()`);
  const started = await waitFor(`!document.getElementById("show-stop").hidden`, 3000);
  await sleep(500); // let a few frames run
  const showing = await ev(`lightIn(shownProfile())`);
  check("the light show starts and paints the shown profile", started && showing !== light4[await ev("shownProfile()")], { started });
  await ev(`W909Mock.last.press(34)`);
  await waitFor(`idle() && document.getElementById("show-stop").hidden && toastText().includes("Switched")`, 5000);
  const light4After = [await ev(`lightIn(0)`), await ev(`lightIn(1)`)];
  check("the show stops on a knob press and leaves both profiles' lighting as it found it",
    await ev(`document.getElementById("show-stop").hidden`) && light4.every((l, i) => l === light4After[i]),
    { changed: [0, 1].filter((i) => light4[i] !== light4After[i]) });

  // 5. (not recorded) A typed-text macro after a missed switch, OK: lands in the shown profile, the other's macros untouched.
  await open();
  const shown5 = await ev(`shownProfile()`);
  const other5 = 1 - shown5;
  const otherMacro = await ev(`macroIn(${other5}, 0)`);
  await ev(`switchBehindPage()`);
  dialogAnswer = true;
  await ev(`edit(33, "text", "hi")`);
  await afterApply();
  const key33 = (await ev(`keyIn(${shown5}, 33)`)).split(",").map(Number);
  check("a macro after a missed switch goes to the shown profile and leaves the other profile's macros alone",
    key33[0] === 0x0a && (await ev(`macroIn(${other5}, 0)`)) === otherMacro && (await ev(`keyIn(${other5}, 33)`)).split(",")[0] !== "10",
    { key33 });

  // 6. (not recorded) Starting a light show after a missed switch, Cancel: no show, no lighting change.
  await open();
  const light6 = [await ev(`lightIn(0)`), await ev(`lightIn(1)`)];
  await ev(`switchBehindPage()`);
  dialogAnswer = false;
  lastDialog = null;
  await ev(`document.querySelector('#shows button[data-show="0"]').click()`);
  await waitFor(`idle() && toastText()`, 5000);
  const light6After = [await ev(`lightIn(0)`), await ev(`lightIn(1)`)];
  check("starting a show after a missed switch asks first, and Cancel changes nothing",
    lastDialog && (await ev(`document.getElementById("show-stop").hidden`)) && light6.every((l, i) => l === light6After[i]), { lastDialog });

  check("no uncaught errors", errors.length === 0, errors);

  if (RECORD) {
    if (!frames.length) throw new Error("No video frames were captured");
    const dir = path.join(tmp, "frames");
    mkdirSync(dir);
    let list = "";
    frames.forEach((f, i) => {
      const file = path.join(dir, `${String(i).padStart(5, "0")}.jpg`);
      writeFileSync(file, Buffer.from(f.data, "base64"));
      const dur = i + 1 < frames.length ? frames[i + 1].t - f.t : 2;
      list += `file '${file}'\nduration ${Math.max(dur, 0.04).toFixed(3)}\n`;
    });
    list += `file '${path.join(dir, `${String(frames.length - 1).padStart(5, "0")}.jpg`)}'\n`;
    writeFileSync(path.join(dir, "list.txt"), list);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"),
      "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-movflags", "+faststart", RECORD]);
    console.log(`video: ${RECORD}`);
  }

  for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok ? "" : " " + JSON.stringify(r.detail)}`);
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
} finally {
  ws?.close();
  chrome.kill();
  await Promise.race([exited, sleep(5000)]);
  rmSync(tmp, { recursive: true, force: true });
}
