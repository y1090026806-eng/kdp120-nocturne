// Persistent Automated Regression & iOS BLE MIDI Simulation Suite for Nocturne KDP120
// Usage: node tests/verify-kdp120.mjs [optional-screenshot-dir]

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.resolve(__dirname, "..");
const SHOT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, "screenshots");
fs.mkdirSync(SHOT_DIR, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png"
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanPath = req.url.split("?")[0];
      const rel = cleanPath === "/" ? "/index.html" : cleanPath;
      const full = path.join(SITE_DIR, rel);
      if (!full.startsWith(SITE_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      res.end(fs.readFileSync(full));
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error("No Chrome/Edge binary found for headless verification.");
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function main() {
  const { server, port } = await startStaticServer();
  const chromeBin = findChrome();
  const userDataDir = path.join(SHOT_DIR, ".tmp-chrome-profile-" + Date.now());
  fs.mkdirSync(userDataDir, { recursive: true });

  const chrome = spawn(chromeBin, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--autoplay-policy=no-user-gesture-required",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "about:blank"
  ]);

  let wsEndpoint = "";
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Chrome DevTools startup timeout")), 12000);
    chrome.stderr.on("data", (buf) => {
      const text = buf.toString();
      const m = text.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timeout);
        wsEndpoint = m[1];
        resolve();
      }
    });
  });

  // Open a fresh page target JSON endpoint
  const baseHttp = wsEndpoint.replace(/^ws:/, "http:").split("/devtools/")[0];
  const targets = await (await fetch(`${baseHttp}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === "page");
  const cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();

  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");

  // Inject iOS Web MIDI Browser Dual-Port Delayed forEach-Only Bridge BEFORE page loads!
  const iosMidiMockScript = `
    (() => {
      const ports = [];
      window.__mockMidi = {
        ports,
        attachPorts() {
          const makePort = (id, name) => ({
            id,
            name,
            manufacturer: "",
            type: "input",
            state: "disconnected",
            connection: "closed",
            onmidimessage: null,
            open() {
              this.state = "connected";
              this.connection = "open";
              return Promise.resolve(this);
            }
          });
          ports.push(makePort("ios-session-1", "Session 1"));
          ports.push(makePort("ios-ble-port", "蓝牙"));
        },
        sendRaw(portIndex, bytes) {
          const p = ports[portIndex];
          if (!p || typeof p.onmidimessage !== "function") {
            throw new Error("Port " + portIndex + " not ready or onmidimessage missing");
          }
          const data = new Uint8Array(bytes);
          p.onmidimessage({ data, target: p, currentTarget: p });
        }
      };

      // Deliberately expose ONLY forEach (no values(), no Symbol.iterator) just like iOS Web MIDI Browser
      const forEachOnlyInputs = {
        forEach(cb) {
          for (let i = 0; i < ports.length; i += 1) cb(ports[i], ports[i].id);
        }
      };

      navigator.requestMIDIAccess = function() {
        const access = {
          inputs: forEachOnlyInputs,
          outputs: { forEach() {} },
          onstatechange: null,
          addEventListener() {},
          removeEventListener() {}
        };
        // Attach ports 320ms AFTER promise resolves without firing statechange!
        setTimeout(() => window.__mockMidi.attachPorts(), 320);
        return Promise.resolve(access);
      };
    })();
  `;

  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: iosMidiMockScript });

  async function setViewport(width, height, mobile = true) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 2,
      mobile
    });
  }

  async function saveShot(filename) {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    const out = path.join(SHOT_DIR, filename);
    fs.writeFileSync(out, Buffer.from(data, "base64"));
    return out;
  }

  try {
    await setViewport(1024, 768, true);
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await sleep(1600); // Allow delayed 320ms BLE port + 1000ms poll to discover "蓝牙"

    // 1. Verify iOS Delayed forEach-only Bluetooth MIDI Discovery
    const connState = await cdp.eval(`({
      state: document.getElementById("connectionBtn").dataset.state,
      label: document.getElementById("statusLabel").textContent,
      keyCount: document.querySelectorAll(".key").length
    })`);
    console.log("1. MIDI Discovery & 88 Keys:", connState);
    assert(connState.state === "connected", `Expected connected state, got ${connState.state}`);
    assert(connState.label === "KDP120 已连接", `Expected KDP120 已连接, got ${connState.label}`);
    assert(connState.keyCount === 88, `Expected 88 keys, got ${connState.keyCount}`);

    // 2. Verify Viewport Layout Invariants across all iPad Landscape dimensions
    for (const [w, h] of [[1024, 768], [1024, 690], [1180, 820], [1366, 1024]]) {
      await setViewport(w, h, true);
      await sleep(120);
      const layout = await cdp.eval(`(() => {
        const kb = document.querySelector(".keyboard-case").getBoundingClientRect();
        const card = document.getElementById("practiceCard").getBoundingClientRect();
        return {
          scrollW: document.documentElement.scrollWidth,
          scrollH: document.documentElement.scrollHeight,
          innerW: window.innerWidth,
          innerH: window.innerHeight,
          kbBottom: kb.bottom,
          kbWidth: kb.width,
          cardTop: card.top,
          cardBottom: card.bottom
        };
      })()`);
      console.log(`2. Viewport ${w}x${h}:`, layout);
      assert(layout.scrollW <= layout.innerW, `Horizontal overflow at ${w}x${h}: ${layout.scrollW} > ${layout.innerW}`);
      assert(layout.kbBottom <= layout.innerH + 0.5, `Keyboard clipped vertically at ${w}x${h}: ${layout.kbBottom} > ${layout.innerH}`);
    }

    await setViewport(1024, 768, true);
    await sleep(120);

    // 3. Verify Proportional Notehead-to-Staff-Gap Ratio (Fixes P0-1 Giant Potato Bug!)
    const geomAudit = await cdp.eval(`(() => {
      const svg = document.getElementById("staffSvg");
      const svgRect = svg.getBoundingClientRect();
      const lines = Array.from(svg.querySelectorAll(".staff-line")).slice(0, 2);
      const lineGapPx = Math.abs(lines[1].getBoundingClientRect().top - lines[0].getBoundingClientRect().top);
      const heads = Array.from(svg.querySelectorAll(".note-head, .note-head-hollow"));
      const maxHeadHeightPx = Math.max(...heads.map((h) => h.getBoundingClientRect().height));
      const ratio = maxHeadHeightPx / lineGapPx;
      return { lineGapPx, maxHeadHeightPx, ratio };
    })()`);
    console.log("3. Engraving Notehead/Staff-Space Ratio:", geomAudit);
    assert(geomAudit.ratio <= 1.05 && geomAudit.ratio >= 0.55, `Notehead height ratio out of bounds: ${geomAudit.ratio}`);

    await saveShot("v8-canon-guided.png");

    // 4. Test Dual-Port Echo Deduplication & Orphaned Note-Off Protection
    await cdp.eval(`(() => {
      // Press wrong note C#4 (61) on Session 1 (port 0) and 18ms later on 蓝牙 (port 1)
      window.__mockMidi.sendRaw(0, [0x90, 61, 80]);
    })()`);
    await sleep(18);
    await cdp.eval(`(() => {
      window.__mockMidi.sendRaw(1, [0x90, 61, 80]);
    })()`);
    await sleep(25);
    // Send Note Off ONLY on port 0 (port 1 drops Note Off!)
    await cdp.eval(`window.__mockMidi.sendRaw(0, [0x80, 61, 0])`);
    await sleep(30);

    const afterDualPort = await cdp.eval(`({
      keyStillActive: document.querySelector('.key[data-note="61"]').classList.contains("is-active"),
      toast: document.getElementById("judgmentToast").textContent
    })`);
    console.log("4. Dual-Port Anti-Stuck-Key Check:", afterDualPort);
    assert(!afterDualPort.keyStillActive, "Key 61 stuck active after single-port Note Off!");

    // Reset before clean Canon playthrough
    await cdp.eval(`document.getElementById("resetBtn").click()`);
    await sleep(80);

    // 5. Test 6-Byte Multi-Message BLE Chord Packet on Canon Bar 1 Beat 1 (RH E5=76 + LH C3=48)!
    await cdp.eval(`(() => {
      window.__mockMidi.sendRaw(1, [0x90, 76, 92, 0x90, 48, 80]);
      window.__mockMidi.sendRaw(1, [0x80, 48, 0]);
    })()`);
    await sleep(60);

    // Now Beat 2 of Canon Phrase 1 only requires LH G3 (55) because RH E5 is a 2-beat half note!
    const guideAfterBeat1 = await cdp.eval(`
      Array.from(document.querySelectorAll(".key.is-guide")).map((el) => Number(el.dataset.note))
    `);
    console.log("5. Canon Beat 2 Required Keys (RH E5 sustains, only LH G3=55 required):", guideAfterBeat1);
    assert(guideAfterBeat1.length === 1 && guideAfterBeat1[0] === 55, `Expected [55], got ${JSON.stringify(guideAfterBeat1)}`);
    await cdp.eval(`window.__mockMidi.sendRaw(1, [0x80, 76, 0])`);

    // Screenshot Phrase 3 (Beamed Eighth Notes Variation!)
    await cdp.eval(`document.querySelector('#phraseGroup [data-phrase="p3"]').click()`);
    await sleep(120);
    await saveShot("v8-canon-var3-beams.png");

    // Complete all of Phrase 3 using 5-byte Running Status packets where chords occur!
    const completedP3 = await cdp.eval(`(async () => {
      // Switch to Full Song first so we verify full-song completion overlay "终"
      document.querySelector('#phraseGroup [data-phrase="all"]').click();
      await new Promise((r) => setTimeout(r, 50));
      for (let guard = 0; guard < 120; guard += 1) {
        const finishVisible = !document.getElementById("scoreFinish").hidden;
        if (finishVisible) return document.getElementById("finishStats").textContent;
        const targets = Array.from(document.querySelectorAll(".key.is-guide")).map((el) => Number(el.dataset.note));
        if (!targets.length) break;
        if (targets.length === 2) {
          // Send as 5-byte MIDI Running Status packet [0x90, n1, v1, n2, v2]
          window.__mockMidi.sendRaw(1, [0x90, targets[0], 86, targets[1], 78]);
          window.__mockMidi.sendRaw(1, [0x80, targets[0], 0, targets[1], 0]);
        } else {
          window.__mockMidi.sendRaw(1, [0x90, targets[0], 84]);
          window.__mockMidi.sendRaw(1, [0x80, targets[0], 0]);
        }
      }
      return document.getElementById("finishStats").textContent;
    })()`);
    console.log("6. Full 13-Bar Canon Zero-Error Playthrough:", completedP3);
    assert(completedP3.includes("零错音通关"), `Expected 零错音通关, got ${completedP3}`);

    // 7. Test Chopin Nocturne (3/4 Time, Rests & Flat Accidental B♭4)
    await cdp.eval(`document.querySelector('#songSelector [data-song="nocturne"]').click()`);
    await sleep(120);
    const nocturneHasFlat = await cdp.eval(`document.getElementById("staffSvg").textContent.includes("♭")`);
    console.log("7. Chopin Nocturne Flat (♭) Rendered:", nocturneHasFlat);
    assert(nocturneHasFlat, "Expected Chopin Nocturne score to contain flat accidental ♭");
    await saveShot("v8-nocturne-flat.png");

    // 8. Test Rhythm Flow Mode (定速律动) & Audio Demo (听示范)
    await cdp.eval(`(() => {
      document.querySelector('#practiceStyleGroup [data-pstyle="flow"]').click();
      document.getElementById("transportBtn").click();
    })()`);
    await sleep(220);
    const countInVisible = await cdp.eval(`!document.getElementById("countinBadge").hidden`);
    console.log("8. Rhythm Flow Count-in Active:", countInVisible);
    assert(countInVisible, "Expected count-in badge during Rhythm Flow start");
    await cdp.eval(`document.getElementById("transportBtn").click()`);

    await cdp.eval(`document.getElementById("demoBtn").click()`);
    await sleep(350);
    const demoPlaying = await cdp.eval(`document.getElementById("demoBtn").classList.contains("is-playing")`);
    console.log("9. Audio Demo Transport Active:", demoPlaying);
    assert(demoPlaying, "Expected Demo playback state");
    await cdp.eval(`document.getElementById("demoBtn").click()`);

    // 9. Test Sight-Reading Mode (Bass Clef + Chromatic ♯/♭ + 1024x690 Viewport)
    await setViewport(1024, 690, true);
    await cdp.eval(`(() => {
      document.getElementById("tabSight").click();
      document.querySelector('#clefGroup [data-clef="bass"]').click();
      document.querySelector('#accGroup [data-acc="chromatic"]').click();
      document.getElementById("sightNameToggle").click();
    })()`);
    await sleep(100);

    const sightSample = await cdp.eval(`(() => {
      let sawSharp = false;
      let sawFlat = false;
      for (let i = 0; i < 60; i += 1) {
        const txt = document.getElementById("staffSvg").textContent;
        if (txt.includes("♯")) sawSharp = true;
        if (txt.includes("♭")) sawFlat = true;
        // Read target from liveAnnouncer and solve it via mock MIDI
        const ann = document.getElementById("liveAnnouncer").textContent;
        const m = ann.match(/([A-G])([♯♭]?)(-?\\d)/);
        if (m) {
          const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
          const delta = m[2] === "♯" ? 1 : m[2] === "♭" ? -1 : 0;
          const midi = (Number(m[3]) + 1) * 12 + base + delta;
          window.__mockMidi.sendRaw(1, [0x90, midi, 90]);
          window.__mockMidi.sendRaw(1, [0x80, midi, 0]);
        }
      }
      return {
        sawSharp,
        sawFlat,
        solved: document.getElementById("footMetricValue").textContent
      };
    })()`);
    console.log("10. Sight-Reading Bass Chromatic 60-Note Run:", sightSample);
    assert(sightSample.sawSharp && sightSample.sawFlat, `Expected both ♯ and ♭ in chromatic sight-reading: ${JSON.stringify(sightSample)}`);
    assert(sightSample.solved === "60 音", `Expected 60 solved notes, got ${sightSample.solved}`);

    await saveShot("v8-sight-bass-690.png");

    // 10. Check Zero Runtime Exceptions / Console Errors
    const badEvents = cdp.events.filter((e) => {
      if (e.method === "Runtime.exceptionThrown") return true;
      if (e.method === "Log.entryAdded" && e.params.entry.level === "error") return true;
      if (e.method === "Runtime.consoleAPICalled" && e.params.type === "error") return true;
      return false;
    });
    console.log("11. Console / Page Errors:", badEvents.length);
    assert(badEvents.length === 0, `Unexpected browser errors: ${JSON.stringify(badEvents)}`);

    console.log("ALL AUTOMATED REGRESSION CHECKS PASSED!");
  } finally {
    cdp.close();
    chrome.kill();
    server.close();
    await sleep(300);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
