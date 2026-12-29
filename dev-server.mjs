import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const HOST = "127.0.0.1";

const args = process.argv.slice(2);
let port = Number(process.env.PORT || 8787);
let noOpen = false;

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--no-open") {
    noOpen = true;
  } else if (arg === "--port" && i + 1 < args.length) {
    const parsed = Number(args[i + 1]);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      console.error(`无效端口：${args[i + 1]}`);
      process.exit(1);
    }
    port = parsed;
    i += 1;
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".musicxml": "application/vnd.recordare.musicxml+xml; charset=utf-8",
  ".mxl": "application/vnd.recordare.musicxml",
  ".mid": "audio/midi",
  ".midi": "audio/midi",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".txt": "text/plain; charset=utf-8"
};

function openBrowser(url) {
  try {
    let child;
    if (process.platform === "win32") {
      child = spawn("cmd", ["/c", "start", "", url], {
        stdio: "ignore",
        detached: true
      });
    } else if (process.platform === "darwin") {
      child = spawn("open", [url], {
        stdio: "ignore",
        detached: true
      });
    } else {
      child = spawn("xdg-open", [url], {
        stdio: "ignore",
        detached: true
      });
    }
    child.on("error", () => {});
    child.unref();
  } catch (_) {
    // Ignore browser auto-open failure; user can open URL manually.
  }
}

function probeExistingServer(targetUrl) {
  return new Promise((resolve) => {
    const req = http.get(`${targetUrl}__health`, { timeout: 1500 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => {
        resolve(res.statusCode === 200 && body.trim() === "nocturne-kdp120");
      });
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

const server = http.createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");

  let pathname;
  try {
    const rawPath = (req.url || "/").split("?")[0];
    pathname = decodeURIComponent(rawPath);
  } catch (_) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }

  if (pathname === "/__health") {
    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end("nocturne-kdp120");
    return;
  }

  const rel = pathname === "/" ? "index.html" : pathname.replace(/^[/\\]+/, "");
  const full = path.resolve(ROOT, rel);
  const rootWithSep = ROOT.endsWith(path.sep) ? ROOT : ROOT + path.sep;

  if (full !== ROOT && !full.startsWith(rootWithSep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  fs.stat(full, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    fs.createReadStream(full).pipe(res);
  });
});

const url = `http://${HOST}:${port}/`;

server.on("error", async (err) => {
  if (err && err.code === "EADDRINUSE") {
    const alive = await probeExistingServer(url);
    if (alive) {
      console.log(`本地测试服务已在运行：${url}`);
      console.log("修改项目文件后按 F5 刷新浏览器即可看到最新效果。");
      if (!noOpen) openBrowser(url);
      process.exit(0);
    }
    console.error(`端口 ${port} 已被其他程序占用，请使用 --port <端口号> 或设置 PORT 环境变量。`);
    process.exit(1);
  }
  console.error(`启动失败：${err ? err.message : err}`);
  process.exit(1);
});

server.listen(port, HOST, () => {
  console.log(`本地测试服务已启动：${url}`);
  console.log("修改项目文件后按 F5 刷新即可生效；按 Ctrl+C 停止服务。");
  if (!noOpen) openBrowser(url);
});
