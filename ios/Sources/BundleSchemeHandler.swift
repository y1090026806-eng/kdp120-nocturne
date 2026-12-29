import Foundation
import WebKit

final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "nocturne"
    static let host = "localhost"

    private static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "application/javascript; charset=utf-8",
        "mjs": "application/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json; charset=utf-8",
        "webmanifest": "application/manifest+json; charset=utf-8",
        "xml": "application/xml; charset=utf-8",
        "musicxml": "application/vnd.recordare.musicxml+xml; charset=utf-8",
        "mxl": "application/vnd.recordare.musicxml",
        "mid": "audio/midi",
        "midi": "audio/midi",
        "svg": "image/svg+xml",
        "png": "image/png",
        "jpg": "image/jpeg",
        "txt": "text/plain; charset=utf-8"
    ]

    static func appSupportSubdirectory(_ name: String) -> URL {
        let fm = FileManager.default
        let base = (try? fm.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )) ?? fm.temporaryDirectory
        let dir = base.appendingPathComponent(name, isDirectory: true)
        if !fm.fileExists(atPath: dir.path) {
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    static func syncedScoresDirectory() -> URL {
        return appSupportSubdirectory("SyncedScores")
    }

    static func customScoresDirectory() -> URL {
        return appSupportSubdirectory("CustomScores")
    }

    static func bundledWebAssetsDirectory() -> URL? {
        return Bundle.main.resourceURL?.appendingPathComponent("WebAssets", isDirectory: true)
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            respond(task: urlSchemeTask, url: URL(string: "nocturne://localhost/")!, status: 400, mime: "text/plain; charset=utf-8", data: Data("Bad Request".utf8))
            return
        }

        var rawPath = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if rawPath.isEmpty {
            rawPath = "index.html"
        }

        let parts = rawPath.split(separator: "/").map(String.init)
        if parts.contains("..") || parts.contains(".") {
            respond(task: urlSchemeTask, url: url, status: 403, mime: "text/plain; charset=utf-8", data: Data("Forbidden".utf8))
            return
        }

        let cleanRelPath = parts.joined(separator: "/")
        guard let fileURL = resolveFileURL(for: cleanRelPath),
              let data = try? Data(contentsOf: fileURL) else {
            respond(task: urlSchemeTask, url: url, status: 404, mime: "text/plain; charset=utf-8", data: Data("Not Found".utf8))
            return
        }

        let ext = fileURL.pathExtension.lowercased()
        let mime = Self.mimeTypes[ext] ?? "application/octet-stream"
        respond(task: urlSchemeTask, url: url, status: 200, mime: mime, data: data)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Synchronous responses finish immediately during start.
    }

    private func resolveFileURL(for relPath: String) -> URL? {
        let fm = FileManager.default

        // Prefer cloud-synced score updates stored in Application Support/SyncedScores
        if relPath.hasPrefix("scores/") {
            let subName = String(relPath.dropFirst("scores/".count))
            if !subName.isEmpty && !subName.contains("/") {
                let syncedCandidate = Self.syncedScoresDirectory().appendingPathComponent(subName, isDirectory: false)
                if fm.fileExists(atPath: syncedCandidate.path) {
                    return syncedCandidate
                }
            }
        }

        if let webRoot = Self.bundledWebAssetsDirectory() {
            let bundledCandidate = webRoot.appendingPathComponent(relPath, isDirectory: false)
            if fm.fileExists(atPath: bundledCandidate.path) {
                return bundledCandidate
            }
        }

        return nil
    }

    private func respond(task: WKURLSchemeTask, url: URL, status: Int, mime: String, data: Data) {
        let headers: [String: String] = [
            "Content-Type": mime,
            "Content-Length": "\(data.count)",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*"
        ]
        if let httpResponse = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) {
            task.didReceive(httpResponse)
        } else {
            let fallback = URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: "utf-8")
            task.didReceive(fallback)
        }
        task.didReceive(data)
        task.didFinish()
    }
}
