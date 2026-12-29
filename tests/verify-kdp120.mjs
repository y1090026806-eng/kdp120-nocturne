// Persistent Automated Regression & iOS BLE MIDI Simulation Suite for Nocturne KDP120
// Usage: node tests/verify-kdp120.mjs [optional-screenshot-dir]

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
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
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".musicxml": "application/vnd.recordare.musicxml+xml; charset=utf-8",
  ".mxl": "application/vnd.recordare.musicxml",
  ".mid": "audio/midi",
  ".midi": "audio/midi",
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
        requestCount: 0,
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
        window.__mockMidi.requestCount += 1;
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

    // 7. Test Chopin Nocturne (3/4 Time, Rests & Flat Accidental B♭4) via Library Modal
    await cdp.eval(`(() => {
      document.getElementById("libraryBtn").click();
    })()`);
    await sleep(100);
    await saveShot("v9-library-modal.png");
    await cdp.eval(`document.querySelector('#libBuiltinList [data-song="nocturne"]').click()`);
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

    // Return to Guided View (Wait Mode) at 1024x768 for v9.0 Upload, Chords, Ties & Synced Library Tests
    await setViewport(1024, 768, true);
    await cdp.eval(`(() => {
      document.getElementById("tabGuided").click();
      document.querySelector('#practiceStyleGroup [data-pstyle="wait"]').click();
    })()`);
    await sleep(150);

    // 12. Synced Library (scores/manifest.json + brahms-lullaby.musicxml: F Major, 3/4, chords, tie, natural)
    await cdp.eval(`document.getElementById("libraryBtn").click()`);
    await sleep(150);
    const hasSynced = await cdp.eval(`Boolean(document.querySelector('#libSyncedList [data-synced-file="brahms-lullaby.musicxml"]'))`);
    console.log("12. Synced Library Has brahms-lullaby.musicxml:", hasSynced);
    assert(hasSynced, "Expected synced brahms-lullaby.musicxml in Library Modal");
    await cdp.eval(`document.querySelector('#libSyncedList [data-synced-file="brahms-lullaby.musicxml"]').click()`);
    await sleep(300);

    const brahmsCheck = await cdp.eval(`({
      title: document.getElementById("currentSongBtnTitle").textContent,
      hasFlat: document.getElementById("staffSvg").textContent.includes("♭"),
      hasNatural: document.getElementById("staffSvg").textContent.includes("♮"),
      tieCount: document.querySelectorAll("#staffSvg .note-tie").length,
      meter: document.getElementById("footRightInfo").textContent
    })`);
    console.log("12b. Brahms Lullaby Engraved (F Major, 3/4, Chords, Tie, Natural):", brahmsCheck);
    assert(brahmsCheck.hasFlat, "Expected F Major key signature flat");
    assert(brahmsCheck.hasNatural, "Expected natural accidental in Bar 4 LH");
    assert(brahmsCheck.tieCount >= 1, `Expected at least 1 rendered tie, got ${brahmsCheck.tieCount}`);
    await saveShot("v9-brahms-chords-ties.png");

    // Full playthrough of Brahms Lullaby (verifies chord multi-key & tied continuation does NOT need re-strike!)
    const brahmsDone = await cdp.eval(`(async () => {
      for (let guard = 0; guard < 120; guard += 1) {
        if (!document.getElementById("scoreFinish").hidden) {
          return document.getElementById("finishStats").textContent;
        }
        const targets = Array.from(document.querySelectorAll(".key.is-guide")).map((el) => Number(el.dataset.note));
        if (!targets.length) break;
        const pkt = [];
        targets.forEach((m) => pkt.push(0x90, m, 84));
        window.__mockMidi.sendRaw(1, pkt);
        const offPkt = [];
        targets.forEach((m) => offPkt.push(0x80, m, 0));
        window.__mockMidi.sendRaw(1, offPkt);
      }
      return document.getElementById("finishStats").textContent;
    })()`);
    console.log("12c. Brahms Full Playthrough (Chords + Tied Note):", brahmsDone);
    assert(brahmsDone.includes("摇篮曲") && brahmsDone.includes("零错音通关"), `Expected Brahms 零错音通关, got ${brahmsDone}`);

    // 13. Custom Bar Range Loop (2-4)
    await cdp.eval(`(() => {
      document.getElementById("barRangeBtn").click();
      document.getElementById("rangeStartUp").click();
      document.getElementById("applyBarRangeBtn").click();
    })()`);
    await sleep(100);
    const rangeFoot = await cdp.eval(`document.getElementById("footMetricValue").textContent`);
    console.log("13. Custom Bar Range Applied (2-4):", rangeFoot);
    assert(rangeFoot.includes("2 / 4"), `Expected bar range 2 / 4, got ${rangeFoot}`);

    // 14. Binary MIDI (.mid) Upload, Preview, Transpose to C, 16th Double Beams & IndexedDB Persistence
    await cdp.eval(`(() => {
      // Build minimal valid SMF Type 1 MIDI: D Major (2#), 4/4, 96 BPM, 2 tracks (RH with 16ths + LH chord)
      const vlq = (n) => {
        const out = [n & 0x7f];
        while ((n >>= 7) > 0) out.unshift((n & 0x7f) | 0x80);
        return out;
      };
      const mkTrack = (evBytes) => {
        const len = evBytes.length;
        return [0x4d,0x54,0x72,0x6b, (len>>>24)&255, (len>>>16)&255, (len>>>8)&255, len&255, ...evBytes];
      };
      const t0 = mkTrack([
        0x00, 0xff, 0x51, 0x03, 0x09, 0x89, 0x68, // 625000 us/q = 96 BPM
        0x00, 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08, // 4/4
        0x00, 0xff, 0x59, 0x02, 0x02, 0x00, // D Major (2#)
        0x00, 0xff, 0x2f, 0x00
      ]);
      // RH: 4 sixteenth notes (D5, E5, F#5, G5) + quarter A5
      const ppq = 480;
      const s16 = 120;
      const t1 = mkTrack([
        0x00, 0xff, 0x03, 0x02, 0x52, 0x48, // "RH"
        0x00, 0x90, 74, 88, ...vlq(s16), 0x80, 74, 0,
        0x00, 0x90, 76, 88, ...vlq(s16), 0x80, 76, 0,
        0x00, 0x90, 78, 88, ...vlq(s16), 0x80, 78, 0,
        0x00, 0x90, 79, 88, ...vlq(s16), 0x80, 79, 0,
        0x00, 0x90, 81, 90, ...vlq(ppq), 0x80, 81, 0,
        0x00, 0xff, 0x2f, 0x00
      ]);
      // LH: D3 + A3 half chord
      const t2 = mkTrack([
        0x00, 0xff, 0x03, 0x02, 0x4c, 0x48, // "LH"
        0x00, 0x91, 50, 75, 0x00, 0x91, 57, 75,
        ...vlq(ppq * 2), 0x81, 50, 0, 0x00, 0x81, 57, 0,
        0x00, 0xff, 0x2f, 0x00
      ]);
      const header = [0x4d,0x54,0x68,0x64, 0,0,0,6, 0,1, 0,3, (ppq>>>8)&255, ppq&255];
      const u8 = new Uint8Array([...header, ...t0, ...t1, ...t2]);
      const file = new File([u8], "midi-test-dmajor.mid", { type: "audio/midi" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const inp = document.getElementById("scoreFileInput");
      inp.files = dt.files;
      inp.dispatchEvent(new Event("change"));
    })()`);
    await sleep(220);

    const midiPreview = await cdp.eval(`({
      open: !document.getElementById("importModal").hidden,
      badges: document.getElementById("importBadges").textContent,
      tracks: document.querySelectorAll("#importTrackList .track-row").length
    })`);
    console.log("14. MIDI Import Preview:", midiPreview);
    assert(midiPreview.open, "Expected importModal to open for .mid");
    assert(midiPreview.badges.includes("D 大调 (2♯)"), `Expected D 大调 (2♯), got ${midiPreview.badges}`);
    assert(midiPreview.tracks === 2, `Expected 2 melodic tracks, got ${midiPreview.tracks}`);

    await cdp.eval(`document.getElementById("transposeToCBtn").click()`);
    await sleep(80);
    const transposedBadges = await cdp.eval(`document.getElementById("importBadges").textContent`);
    console.log("14b. MIDI Transposed to C:", transposedBadges);
    assert(transposedBadges.includes("C 大调"), `Expected C 大调 after transpose, got ${transposedBadges}`);
    await saveShot("v9-import-preview.png");

    await cdp.eval(`document.getElementById("importConfirmBtn").click()`);
    await sleep(250);
    const beamCount = await cdp.eval(`document.querySelectorAll("#staffSvg .note-beam").length`);
    console.log("14c. MIDI 16th-Note Double Beams Rendered:", beamCount);
    assert(beamCount >= 2, `Expected primary + secondary 16th beams (>=2), got ${beamCount}`);

    // Reload page and confirm IndexedDB persistence
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await sleep(900);
    await cdp.eval(`document.getElementById("libraryBtn").click()`);
    await sleep(150);
    const persisted = await cdp.eval(`document.getElementById("libLocalList").textContent.includes("midi-test-dmajor")`);
    console.log("14d. MIDI Song Persisted in IndexedDB After Reload:", persisted);
    assert(persisted, "Expected uploaded MIDI song to persist in IndexedDB");

    // Clean up test song via Delete button
    await cdp.eval(`document.querySelector('#libLocalList .is-danger').click()`);
    await sleep(150);
    const deleted = await cdp.eval(`!document.getElementById("libLocalList").textContent.includes("midi-test-dmajor")`);
    console.log("14e. Local Song Deleted Cleanly:", deleted);
    assert(deleted, "Expected deleted song to be removed from list");
    await cdp.eval(`document.getElementById("closeLibraryBtn").click()`);

    // 15. Compressed .mxl (ZIP + Deflate-Raw) Upload Verification
    function makeZipDeflate(entries) {
      const localParts = [];
      const cdParts = [];
      let offset = 0;
      for (const { name, data } of entries) {
        const nameBuf = Buffer.from(name, "utf8");
        const compBuf = zlib.deflateRawSync(data);
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0, 6);
        lh.writeUInt16LE(8, 8); // deflate
        lh.writeUInt32LE(compBuf.length, 18);
        lh.writeUInt32LE(data.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        localParts.push(lh, nameBuf, compBuf);

        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(8, 10);
        cd.writeUInt32LE(compBuf.length, 20);
        cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt32LE(offset, 42);
        cdParts.push(cd, nameBuf);

        offset += lh.length + nameBuf.length + compBuf.length;
      }
      const cdSize = cdParts.reduce((a, b) => a + b.length, 0);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(cdSize, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localParts, ...cdParts, eocd]);
    }

    const brahmsBuf = fs.readFileSync(path.join(SITE_DIR, "scores", "brahms-lullaby.musicxml"));
    const containerBuf = Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>`,
      "utf8"
    );
    const mxlBase64 = makeZipDeflate([
      { name: "META-INF/container.xml", data: containerBuf },
      { name: "score.xml", data: brahmsBuf }
    ]).toString("base64");

    await cdp.eval(`((b64) => {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) u8[i] = bin.charCodeAt(i);
      const file = new File([u8], "test-brahms.mxl", { type: "application/vnd.recordare.musicxml" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const inp = document.getElementById("scoreFileInput");
      inp.files = dt.files;
      inp.dispatchEvent(new Event("change"));
    })(${JSON.stringify(mxlBase64)})`);
    await sleep(300);
    const mxlCheck = await cdp.eval(`({
      open: !document.getElementById("importModal").hidden,
      title: document.getElementById("importTitleInput").value,
      badges: document.getElementById("importBadges").textContent
    })`);
    console.log("15. Compressed .mxl (ZIP + Deflate-Raw) Parsed:", mxlCheck);
    assert(mxlCheck.open && mxlCheck.title.includes("摇篮曲"), `Expected .mxl import modal for 摇篮曲, got ${JSON.stringify(mxlCheck)}`);
    await cdp.eval(`document.getElementById("importCancelBtn").click()`);

    // 15b. Window focus with no MIDI ports must NOT re-call requestMIDIAccess()
    const focusRescanCheck = await cdp.eval(`(async () => {
      const beforeCount = window.__mockMidi.requestCount;
      const savedPorts = window.__mockMidi.ports.slice();
      window.__mockMidi.ports.length = 0;
      await new Promise((r) => setTimeout(r, 850));
      window.dispatchEvent(new Event("focus"));
      await new Promise((r) => setTimeout(r, 500));
      const afterCount = window.__mockMidi.requestCount;
      window.__mockMidi.ports.push(...savedPorts);
      return { beforeCount, afterCount };
    })()`);
    console.log("15b. Focus Rescan Does Not Re-request MIDI Permission:", focusRescanCheck);
    assert(
      focusRescanCheck.afterCount === focusRescanCheck.beforeCount,
      `Expected requestMIDIAccess count to stay ${focusRescanCheck.beforeCount}, got ${focusRescanCheck.afterCount}`
    );

    // 16. Verify Real Swift WKUserScript Bridge (NocturneNative + CoreMIDI + Native Picker/Storage/Share)
    const swiftControllerSrc = fs.readFileSync(
      path.join(SITE_DIR, "ios", "Sources", "NocturneViewController.swift"),
      "utf8"
    );
    const bridgeMatch = swiftControllerSrc.match(/injectedBridgeJS\s*=\s*#"""([\s\S]*?)"""#/);
    assert(bridgeMatch && bridgeMatch[1], "Could not extract injectedBridgeJS from NocturneViewController.swift");
    const realSwiftBridgeJS = bridgeMatch[1];

    const nativePageTarget = await (await fetch(`${baseHttp}/json/new?about:blank`, { method: "PUT" })).json();
    const nativeCdp = new CDPClient(nativePageTarget.webSocketDebuggerUrl);
    await nativeCdp.connect();
    await nativeCdp.send("Page.enable");
    await nativeCdp.send("Runtime.enable");
    await nativeCdp.send("Log.enable");

    const nativeHostMockScript = `
      (() => {
        window.__nativeHostLog = [];
        window.__nativeDiskScoresJson = "[]";
        window.__nativeNextPickedB64 = ${JSON.stringify(mxlBase64)};
        window.webkit = {
          messageHandlers: {
            nocturneNative: {
              postMessage(msg) {
                window.__nativeHostLog.push(msg);
                const { action, callId } = msg || {};
                setTimeout(() => {
                  if (action === "rescanMidi") {
                    // Simulate iPad having an idle "Session 1" before KDP120 Bluetooth pairs
                    if (!window.__nativeKdpPaired) {
                      window.__nocturneNativeOnPorts([{ id: "coremidi-10", name: "Session 1", manufacturer: "Apple" }]);
                    }
                    if (callId) window.__nocturneNativeResolve(callId, { ports: [] });
                  } else if (action === "openBluetoothPairing") {
                    if (callId) window.__nocturneNativeResolve(callId, { ok: true });
                  } else if (action === "setKeepScreenOn") {
                    if (callId) window.__nocturneNativeResolve(callId, { enabled: msg.enabled });
                  } else if (action === "pickScoreFile") {
                    if (callId) {
                      window.__nocturneNativeResolve(callId, {
                        canceled: false,
                        name: "native-brahms.mxl",
                        base64: window.__nativeNextPickedB64
                      });
                    }
                  } else if (action === "loadCustomScores") {
                    if (callId) window.__nocturneNativeResolve(callId, { json: window.__nativeDiskScoresJson });
                  } else if (action === "saveCustomScores") {
                    window.__nativeDiskScoresJson = msg.json || "[]";
                    if (callId) window.__nocturneNativeResolve(callId, { ok: true });
                  } else if (action === "exportFile") {
                    if (callId) window.__nocturneNativeResolve(callId, { ok: true });
                  } else if (action === "syncRemoteScores") {
                    if (callId) {
                      window.__nocturneNativeResolve(callId, {
                        items: [{ file: "brahms-lullaby.musicxml", title: "摇篮曲 (云端同步)", composer: "勃拉姆斯" }]
                      });
                    }
                  }
                }, 15);
              }
            }
          }
        };
      })();
      ${realSwiftBridgeJS}
    `;

    try {
      await nativeCdp.send("Page.addScriptToEvaluateOnNewDocument", { source: nativeHostMockScript });
      await nativeCdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1180,
        height: 820,
        deviceScaleFactor: 2,
        mobile: true
      });
      await nativeCdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
      await sleep(700);

      // 16a. Idle "Session 1" must not falsely report connected; Wake Lock & BLE button active
      const nativeBoot = await nativeCdp.eval(`({
        state: document.getElementById("connectionBtn").dataset.state,
        label: document.getElementById("statusLabel").textContent,
        wakePressed: document.getElementById("wakeLockBtn").getAttribute("aria-pressed"),
        bleBtnHidden: document.getElementById("blePairBtn").hidden
      })`);
      console.log("16a. Native iPad Boot (Idle Session 1 Filtered):", nativeBoot);
      assert(nativeBoot.state === "waiting", `Expected waiting with idle Session 1, got ${nativeBoot.state}`);
      assert(nativeBoot.label === "点击蓝牙连接 KDP120", `Unexpected native label: ${nativeBoot.label}`);
      assert(nativeBoot.wakePressed === "true", "Expected native wake lock pressed on boot");
      assert(nativeBoot.bleBtnHidden === false, "Expected blePairBtn visible on native iPad App");

      // 16b. Single-tap on top-left connection pill triggers native CABTMIDICentralViewController pairing
      await nativeCdp.eval(`document.getElementById("connectionBtn").click()`);
      await sleep(80);
      const sawPairAction = await nativeCdp.eval(`window.__nativeHostLog.some((m) => m.action === "openBluetoothPairing")`);
      console.log("16b. One-Tap Native Bluetooth Pairing Triggered:", sawPairAction);
      assert(sawPairAction === true, "Expected openBluetoothPairing native call");

      // 16c. Hot-plug KDP120G over CoreMIDI -> auto-closes popover & lights up gold status
      await nativeCdp.eval(`(() => {
        window.__nativeKdpPaired = true;
        window.__nocturneNativeOnPorts([
          { id: "coremidi-10", name: "Session 1", manufacturer: "Apple" },
          { id: "coremidi-77", name: "KDP120G", manufacturer: "Kawai" }
        ]);
      })()`);
      await sleep(100);
      const pairedUI = await nativeCdp.eval(`({
        state: document.getElementById("connectionBtn").dataset.state,
        label: document.getElementById("statusLabel").textContent,
        sub: document.getElementById("statusSub").textContent,
        popoverHidden: document.getElementById("midiPopover").hidden
      })`);
      console.log("16c. Native CoreMIDI KDP120G Connected:", pairedUI);
      assert(pairedUI.state === "connected" && pairedUI.label === "KDP120 已连接", `Expected KDP120 已连接, got ${JSON.stringify(pairedUI)}`);
      assert(pairedUI.sub.includes("原生 CoreMIDI"), `Expected 原生 CoreMIDI subtitle, got ${pairedUI.sub}`);
      assert(pairedUI.popoverHidden === true, "Expected MIDI popover to auto-close on connection");

      // 16d. Play Canon Beat 1 (RH E5=76 + LH C3=48) through CoreMIDI byte bridge
      await nativeCdp.eval(`(() => {
        window.__nocturneNativeOnMidi("coremidi-77", [0x90, 76, 86, 0x90, 48, 72]);
        window.__nocturneNativeOnMidi("coremidi-77", [0x80, 48, 0, 0x80, 76, 0]);
      })()`);
      await sleep(120);
      const nativeGuideKeys = await nativeCdp.eval(
        `Array.from(document.querySelectorAll(".key.is-guide")).map((k) => Number(k.dataset.note))`
      );
      console.log("16d. Native CoreMIDI Chord Advanced Canon to Beat 2:", nativeGuideKeys);
      assert(nativeGuideKeys.length === 1 && nativeGuideKeys[0] === 55, `Expected LH G3=55 on beat 2, got ${nativeGuideKeys}`);

      // 16e. Native UIDocumentPicker (.mxl) + Persistent Native Disk Save + Native Share Export
      await nativeCdp.eval(`document.getElementById("uploadScoreBtn").click()`);
      await sleep(300);
      const nativeImportOpen = await nativeCdp.eval(`!document.getElementById("importModal").hidden`);
      assert(nativeImportOpen === true, "Expected native file picker to open import modal");
      await nativeCdp.eval(`document.getElementById("importConfirmBtn").click()`);
      await sleep(250);
      const savedCount = await nativeCdp.eval(`JSON.parse(window.__nativeDiskScoresJson).length`);
      console.log("16e. Native Disk Score Persistence Count:", savedCount);
      assert(savedCount === 1, `Expected 1 score saved to native disk JSON, got ${savedCount}`);

      const nativeErrors = nativeCdp.events.filter((e) => {
        if (e.method === "Runtime.exceptionThrown") return true;
        if (e.method === "Log.entryAdded" && e.params.entry.level === "error") return true;
        if (e.method === "Runtime.consoleAPICalled" && e.params.type === "error") return true;
        return false;
      });
      assert(nativeErrors.length === 0, `Unexpected native page errors: ${JSON.stringify(nativeErrors)}`);
    } finally {
      nativeCdp.close();
    }

    // 17. Check Zero Runtime Exceptions / Console Errors
    const badEvents = cdp.events.filter((e) => {
      if (e.method === "Runtime.exceptionThrown") return true;
      if (e.method === "Log.entryAdded" && e.params.entry.level === "error") return true;
      if (e.method === "Runtime.consoleAPICalled" && e.params.type === "error") return true;
      return false;
    });
    console.log("17. Console / Page Errors:", badEvents.length);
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
