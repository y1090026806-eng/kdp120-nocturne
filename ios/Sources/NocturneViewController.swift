import UIKit
import WebKit
import UniformTypeIdentifiers

final class NocturneViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, UIDocumentPickerDelegate {
    private static let handlerName = "nocturneNative"
    private let schemeHandler = BundleSchemeHandler()
    private let midiManager = CoreMIDIManager()
    private var webView: WKWebView!
    private var pageLoaded = false
    private var pendingPickerCallId: String?
    private var pendingExternalFiles: [(name: String, base64: String)] = []

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { [.bottom] }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .landscape }

    deinit {
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: Self.handlerName)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let salonInk = UIColor(red: 5.0 / 255.0, green: 7.0 / 255.0, blue: 11.0 / 255.0, alpha: 1.0)
        view.backgroundColor = salonInk
        overrideUserInterfaceStyle = .dark

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(schemeHandler, forURLScheme: BundleSchemeHandler.scheme)
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let ucc = WKUserContentController()
        let bridgeScript = WKUserScript(
            source: Self.injectedBridgeJS,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        ucc.addUserScript(bridgeScript)
        ucc.add(self, name: Self.handlerName)
        config.userContentController = ucc

        let wv = WKWebView(frame: view.bounds, configuration: config)
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.isOpaque = false
        wv.backgroundColor = salonInk
        wv.scrollView.backgroundColor = salonInk
        wv.scrollView.bounces = false
        wv.scrollView.isScrollEnabled = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.navigationDelegate = self
        if #available(iOS 16.4, *) {
            wv.isInspectable = true
        }
        view.addSubview(wv)
        self.webView = wv

        wireMIDICallbacks()

        if let startURL = URL(string: "\(BundleSchemeHandler.scheme)://\(BundleSchemeHandler.host)/index.html") {
            wv.load(URLRequest(url: startURL))
        }

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAppDidBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    @objc private func handleAppDidBecomeActive() {
        midiManager.refreshSources(forceNotify: true)
    }

    private func wireMIDICallbacks() {
        midiManager.onPortsChanged = { [weak self] ports in
            self?.pushPortsToJS(ports.map { $0.toDictionary() })
        }
        midiManager.onMIDIData = { [weak self] portId, bytes in
            guard let self = self, self.pageLoaded else { return }
            let csv = bytes.map(String.init).joined(separator: ",")
            let escapedId = Self.jsStringLiteral(portId)
            self.webView.evaluateJavaScript("window.__nocturneNativeOnMidi && window.__nocturneNativeOnMidi(\(escapedId),[\(csv)]);", completionHandler: nil)
        }
    }

    private func pushPortsToJS(_ ports: [[String: String]]) {
        guard pageLoaded else { return }
        guard let data = try? JSONSerialization.data(withJSONObject: ports, options: []),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        webView.evaluateJavaScript("window.__nocturneNativeOnPorts && window.__nocturneNativeOnPorts(\(json));", completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        midiManager.refreshSources(forceNotify: true)
        pushPortsToJS(midiManager.currentPortDictionaries())
        flushPendingExternalFiles()
    }

    // MARK: - Open External Score Files (WeChat / AirDrop / Files App)

    func handleIncomingFileURL(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer {
            if scoped { url.stopAccessingSecurityScopedResource() }
        }
        guard let data = try? Data(contentsOf: url), !data.isEmpty else { return }
        let fileName = url.lastPathComponent
        let base64 = data.base64EncodedString()
        pendingExternalFiles.append((name: fileName, base64: base64))
        flushPendingExternalFiles()
    }

    private func flushPendingExternalFiles() {
        guard pageLoaded, !pendingExternalFiles.isEmpty else { return }
        let items = pendingExternalFiles
        pendingExternalFiles.removeAll()
        for item in items {
            let nameLit = Self.jsStringLiteral(item.name)
            let b64Lit = Self.jsStringLiteral(item.base64)
            webView.evaluateJavaScript("window.__nocturneNativeOpenExternalFile && window.__nocturneNativeOpenExternalFile(\(nameLit),\(b64Lit));", completionHandler: nil)
        }
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == Self.handlerName,
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else {
            return
        }
        let callId = body["callId"] as? String

        switch action {
        case "openBluetoothPairing":
            midiManager.presentBluetoothPairing(from: self)
            if let callId = callId {
                resolveJS(callId: callId, payload: ["ok": true])
            }

        case "rescanMidi":
            midiManager.refreshSources(forceNotify: true)
            pushPortsToJS(midiManager.currentPortDictionaries())
            if let callId = callId {
                resolveJS(callId: callId, payload: ["ports": midiManager.currentPortDictionaries()])
            }

        case "setKeepScreenOn":
            let enabled = (body["enabled"] as? Bool) ?? true
            UIApplication.shared.isIdleTimerDisabled = enabled
            if let callId = callId {
                resolveJS(callId: callId, payload: ["enabled": enabled])
            }

        case "pickScoreFile":
            guard let callId = callId else { return }
            presentScoreDocumentPicker(callId: callId)

        case "exportFile":
            guard let callId = callId else { return }
            let fileName = (body["filename"] as? String) ?? "score.json"
            let content = (body["content"] as? String) ?? ""
            presentExportShareSheet(fileName: fileName, content: content, callId: callId)

        case "loadCustomScores":
            guard let callId = callId else { return }
            loadCustomScoresFromDisk(callId: callId)

        case "saveCustomScores":
            guard let callId = callId else { return }
            let rawJson = (body["json"] as? String) ?? "[]"
            saveCustomScoresToDisk(rawJson: rawJson, callId: callId)

        case "syncRemoteScores":
            guard let callId = callId else { return }
            let baseUrl = (body["baseUrl"] as? String) ?? "https://y1090026806-eng.github.io/kdp120-nocturne/scores"
            syncRemoteScores(baseUrl: baseUrl, callId: callId)

        default:
            if let callId = callId {
                rejectJS(callId: callId, error: "Unknown native action: \(action)")
            }
        }
    }

    // MARK: - Native Document Picker (.mxl / .musicxml / .xml / .mid / .json)

    private func presentScoreDocumentPicker(callId: String) {
        if let prevId = pendingPickerCallId {
            resolveJS(callId: prevId, payload: ["canceled": true])
        }
        pendingPickerCallId = callId

        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
        picker.allowsMultipleSelection = false
        picker.delegate = self
        picker.overrideUserInterfaceStyle = .dark

        var top: UIViewController = self
        while let next = top.presentedViewController {
            if next.isBeingDismissed { break }
            top = next
        }
        top.present(picker, animated: true)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let callId = pendingPickerCallId else { return }
        pendingPickerCallId = nil

        guard let url = urls.first else {
            resolveJS(callId: callId, payload: ["canceled": true])
            return
        }

        let scoped = url.startAccessingSecurityScopedResource()
        defer {
            if scoped { url.stopAccessingSecurityScopedResource() }
        }

        do {
            let data = try Data(contentsOf: url)
            resolveJS(callId: callId, payload: [
                "canceled": false,
                "name": url.lastPathComponent,
                "base64": data.base64EncodedString()
            ])
        } catch {
            rejectJS(callId: callId, error: "无法读取所选曲谱文件：\(error.localizedDescription)")
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let callId = pendingPickerCallId else { return }
        pendingPickerCallId = nil
        resolveJS(callId: callId, payload: ["canceled": true])
    }

    // MARK: - Native Share Sheet Export (iPad Popover Safe)

    private func presentExportShareSheet(fileName: String, content: String, callId: String) {
        let cleanName = fileName.replacingOccurrences(of: "/", with: "_")
        let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent(cleanName)
        do {
            try Data(content.utf8).write(to: tempURL, options: .atomic)
            let activityVC = UIActivityViewController(activityItems: [tempURL], applicationActivities: nil)
            activityVC.overrideUserInterfaceStyle = .dark
            if let pop = activityVC.popoverPresentationController {
                pop.sourceView = self.view
                pop.sourceRect = CGRect(x: self.view.bounds.midX, y: self.view.bounds.midY, width: 1, height: 1)
                pop.permittedArrowDirections = []
            }
            var top: UIViewController = self
            while let next = top.presentedViewController {
                if next.isBeingDismissed { break }
                top = next
            }
            top.present(activityVC, animated: true) { [weak self] in
                self?.resolveJS(callId: callId, payload: ["ok": true])
            }
        } catch {
            rejectJS(callId: callId, error: "导出曲谱失败：\(error.localizedDescription)")
        }
    }

    // MARK: - Native Persistent Custom Score Storage (Immune to WebKit Storage Eviction)

    private func customScoresFileURL() -> URL {
        return BundleSchemeHandler.customScoresDirectory().appendingPathComponent("custom_scores.json", isDirectory: false)
    }

    private func loadCustomScoresFromDisk(callId: String) {
        let fileURL = customScoresFileURL()
        guard FileManager.default.fileExists(atPath: fileURL.path),
              let data = try? Data(contentsOf: fileURL),
              let raw = String(data: data, encoding: .utf8) else {
            resolveJS(callId: callId, payload: ["json": "[]"])
            return
        }
        resolveJS(callId: callId, payload: ["json": raw])
    }

    private func saveCustomScoresToDisk(rawJson: String, callId: String) {
        let fileURL = customScoresFileURL()
        do {
            try Data(rawJson.utf8).write(to: fileURL, options: .atomic)
            // Also save a backup copy inside Documents/ so the user can see/back up in iPad Files App
            if let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
                let backupURL = docsDir.appendingPathComponent("夜曲本机曲库备份.json", isDirectory: false)
                try? Data(rawJson.utf8).write(to: backupURL, options: .atomic)
            }
            resolveJS(callId: callId, payload: ["ok": true])
        } catch {
            rejectJS(callId: callId, error: "保存曲库失败：\(error.localizedDescription)")
        }
    }

    // MARK: - Wireless Remote Score Sync (GitHub Pages scores/ -> Permanent Offline Disk Cache)

    private func syncRemoteScores(baseUrl: String, callId: String) {
        let trimmedBase = baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let ts = Int(Date().timeIntervalSince1970)
        guard let manifestURL = URL(string: "\(trimmedBase)/manifest.json?t=\(ts)") else {
            rejectJS(callId: callId, error: "无效的同步曲库地址")
            return
        }

        var req = URLRequest(url: manifestURL, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 12)
        req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")

        URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
            guard let self = self else { return }
            if let error = error {
                DispatchQueue.main.async {
                    self.rejectJS(callId: callId, error: "无法连接线上曲库：\(error.localizedDescription)")
                }
                return
            }

            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let data = data,
                  let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let remoteItems = root["items"] as? [[String: Any]] else {
                DispatchQueue.main.async {
                    self.rejectJS(callId: callId, error: "线上曲库清单解析失败")
                }
                return
            }

            let syncDir = BundleSchemeHandler.syncedScoresDirectory()
            let group = DispatchGroup()
            let lock = NSLock()
            var validRemoteItems: [[String: Any]] = []

            for item in remoteItems {
                guard let fileName = item["file"] as? String,
                      !fileName.isEmpty,
                      !fileName.contains("/"),
                      !fileName.contains(".."),
                      let encoded = fileName.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
                      let scoreURL = URL(string: "\(trimmedBase)/\(encoded)?t=\(ts)") else {
                    continue
                }

                group.enter()
                var fileReq = URLRequest(url: scoreURL, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 15)
                fileReq.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
                URLSession.shared.dataTask(with: fileReq) { fileData, fileResp, _ in
                    defer { group.leave() }
                    let dst = syncDir.appendingPathComponent(fileName, isDirectory: false)
                    if let fHttp = fileResp as? HTTPURLResponse, (200...299).contains(fHttp.statusCode),
                       let fileData = fileData, !fileData.isEmpty {
                        try? fileData.write(to: dst, options: .atomic)
                        lock.lock()
                        validRemoteItems.append(item)
                        lock.unlock()
                    } else if FileManager.default.fileExists(atPath: dst.path) {
                        lock.lock()
                        validRemoteItems.append(item)
                        lock.unlock()
                    }
                }.resume()
            }

            group.notify(queue: .main) { [weak self] in
                guard let self = self else { return }
                let mergedItems = self.mergeWithBundledManifest(remoteItems: validRemoteItems)
                let mergedPayload: [String: Any] = [
                    "generatedAt": ISO8601DateFormatter().string(from: Date()),
                    "items": mergedItems
                ]
                if let mergedData = try? JSONSerialization.data(withJSONObject: mergedPayload, options: [.prettyPrinted]) {
                    let manifestDst = syncDir.appendingPathComponent("manifest.json", isDirectory: false)
                    try? mergedData.write(to: manifestDst, options: .atomic)
                }
                self.resolveJS(callId: callId, payload: ["items": mergedItems])
            }
        }.resume()
    }

    private func mergeWithBundledManifest(remoteItems: [[String: Any]]) -> [[String: Any]] {
        var byFile = [String: [String: Any]]()
        var order = [String]()

        for item in remoteItems {
            if let f = item["file"] as? String {
                byFile[f] = item
                order.append(f)
            }
        }

        if let bundledManifestURL = BundleSchemeHandler.bundledWebAssetsDirectory()?.appendingPathComponent("scores/manifest.json"),
           let data = try? Data(contentsOf: bundledManifestURL),
           let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
           let bundledItems = root["items"] as? [[String: Any]] {
            for item in bundledItems {
                if let f = item["file"] as? String, byFile[f] == nil {
                    byFile[f] = item
                    order.append(f)
                }
            }
        }

        return order.compactMap { byFile[$0] }
    }

    // MARK: - JS Callback Helpers

    private func resolveJS(callId: String, payload: [String: Any]) {
        guard pageLoaded,
              let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        let idLit = Self.jsStringLiteral(callId)
        webView.evaluateJavaScript("window.__nocturneNativeResolve && window.__nocturneNativeResolve(\(idLit),\(json));", completionHandler: nil)
    }

    private func rejectJS(callId: String, error: String) {
        guard pageLoaded else { return }
        let idLit = Self.jsStringLiteral(callId)
        let errLit = Self.jsStringLiteral(error)
        webView.evaluateJavaScript("window.__nocturneNativeReject && window.__nocturneNativeReject(\(idLit),\(errLit));", completionHandler: nil)
    }

    private static func jsStringLiteral(_ value: String) -> String {
        if let data = try? JSONEncoder().encode(value),
           let encoded = String(data: data, encoding: .utf8) {
            return encoded
        }
        return "\"\""
    }

    // MARK: - Injected Document-Start Web MIDI & Native Capabilities Polyfill

    private static let injectedBridgeJS = #"""
    (() => {
      if (window.NocturneNative) return;

      const handler = () => window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nocturneNative;
      const pendingCalls = new Map();
      let callSeq = 0;

      function callNative(action, params = {}) {
        return new Promise((resolve, reject) => {
          const h = handler();
          if (!h) {
            reject(new Error("Native bridge unavailable"));
            return;
          }
          const callId = "nc_" + (++callSeq) + "_" + Date.now();
          pendingCalls.set(callId, { resolve, reject });
          h.postMessage(Object.assign({ action, callId }, params));
        });
      }

      window.__nocturneNativeResolve = function(callId, payload) {
        const entry = pendingCalls.get(callId);
        if (!entry) return;
        pendingCalls.delete(callId);
        entry.resolve(payload);
      };

      window.__nocturneNativeReject = function(callId, errMsg) {
        const entry = pendingCalls.get(callId);
        if (!entry) return;
        pendingCalls.delete(callId);
        entry.reject(new Error(errMsg || "Native bridge error"));
      };

      const portsMap = new Map();
      const accessInstances = new Set();

      function createPortObject(meta) {
        return {
          id: String(meta.id),
          name: String(meta.name || "MIDI 输入"),
          manufacturer: String(meta.manufacturer || ""),
          type: "input",
          version: "1.0",
          state: "connected",
          connection: "open",
          onmidimessage: null,
          onstatechange: null,
          open() {
            this.connection = "open";
            return Promise.resolve(this);
          },
          close() {
            this.connection = "closed";
            return Promise.resolve(this);
          },
          addEventListener(type, fn) {
            if (type === "midimessage") this.onmidimessage = fn;
          },
          removeEventListener(type, fn) {
            if (type === "midimessage" && this.onmidimessage === fn) this.onmidimessage = null;
          }
        };
      }

      function notifyStateChange(port) {
        const ev = { port };
        accessInstances.forEach((acc) => {
          if (typeof acc.onstatechange === "function") {
            try { acc.onstatechange(ev); } catch (_) {}
          }
          acc._listeners.forEach((fn) => {
            try { fn(ev); } catch (_) {}
          });
        });
      }

      window.__nocturneNativeOnPorts = function(portList) {
        if (!Array.isArray(portList)) return;
        const incomingIds = new Set();
        const changedPorts = [];

        portList.forEach((meta) => {
          if (!meta || !meta.id) return;
          const id = String(meta.id);
          incomingIds.add(id);
          const existing = portsMap.get(id);
          if (existing) {
            existing.name = String(meta.name || existing.name);
            existing.manufacturer = String(meta.manufacturer || existing.manufacturer);
            if (existing.state !== "connected") {
              existing.state = "connected";
              changedPorts.push(existing);
            }
          } else {
            const created = createPortObject(meta);
            portsMap.set(id, created);
            changedPorts.push(created);
          }
        });

        Array.from(portsMap.keys()).forEach((oldId) => {
          if (!incomingIds.has(oldId)) {
            const oldPort = portsMap.get(oldId);
            portsMap.delete(oldId);
            if (oldPort) {
              oldPort.state = "disconnected";
              oldPort.connection = "closed";
              changedPorts.push(oldPort);
            }
          }
        });

        changedPorts.forEach(notifyStateChange);
      };

      window.__nocturneNativeOnMidi = function(portId, bytes) {
        if (!bytes || !bytes.length) return;
        const id = String(portId || "coremidi-default");
        let port = portsMap.get(id);
        if (!port) {
          port = createPortObject({ id, name: "蓝牙 MIDI", manufacturer: "Kawai" });
          portsMap.set(id, port);
          notifyStateChange(port);
        }
        if (typeof port.onmidimessage === "function") {
          const data = new Uint8Array(bytes);
          port.onmidimessage({
            data,
            target: port,
            currentTarget: port,
            timeStamp: performance.now()
          });
        }
      };

      window.__nocturnePendingExternalFiles = [];
      window.__nocturneNativeOpenExternalFile = function(name, base64) {
        if (typeof window.__nocturneConsumeExternalFile === "function") {
          window.__nocturneConsumeExternalFile(name, base64);
        } else {
          window.__nocturnePendingExternalFiles.push({ name, base64 });
        }
      };

      navigator.requestMIDIAccess = function() {
        const access = {
          inputs: portsMap,
          outputs: new Map(),
          sysexEnabled: false,
          onstatechange: null,
          _listeners: new Set(),
          addEventListener(type, fn) {
            if (type === "statechange" && typeof fn === "function") this._listeners.add(fn);
          },
          removeEventListener(type, fn) {
            if (type === "statechange") this._listeners.delete(fn);
          }
        };
        accessInstances.add(access);
        callNative("rescanMidi").catch(() => {});
        return Promise.resolve(access);
      };

      window.NocturneNative = {
        isNativeApp: true,
        platform: "ipad-ios",
        openBluetoothPairing() {
          return callNative("openBluetoothPairing");
        },
        rescanMidi() {
          return callNative("rescanMidi");
        },
        setKeepScreenOn(enabled) {
          return callNative("setKeepScreenOn", { enabled: Boolean(enabled) });
        },
        pickScoreFile() {
          return callNative("pickScoreFile");
        },
        exportFile(filename, content) {
          return callNative("exportFile", { filename: String(filename), content: String(content) });
        },
        loadCustomScores() {
          return callNative("loadCustomScores").then((res) => {
            try {
              const parsed = JSON.parse((res && res.json) || "[]");
              return Array.isArray(parsed) ? parsed : [];
            } catch (_) {
              return [];
            }
          });
        },
        saveCustomScores(list) {
          return callNative("saveCustomScores", { json: JSON.stringify(Array.isArray(list) ? list : []) });
        },
        syncRemoteScores(baseUrl) {
          return callNative("syncRemoteScores", baseUrl ? { baseUrl: String(baseUrl) } : {});
        }
      };
    })();
    """#
}
