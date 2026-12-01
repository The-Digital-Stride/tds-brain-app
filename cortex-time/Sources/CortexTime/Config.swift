import Foundation

/// Where things are, resolved the same way the Cortex server resolves them (server/settings.ts `resolveDataDir`,
/// shared/time-contract.ts `TIMER_FILE`, server/config.ts port, shared/contract.ts `DEFAULT_PORT`).
struct Config {
    static let displayName = "Cortex Time"
    /// The sign-in app the server installs (shared/install-contract.ts `SIGNIN_APP_BUNDLE_ID`).
    static let signInBundleID = "uk.co.thedigitalstride.tds-brain.signin"
    static let defaultPort = 3877
    static let pollSeconds: TimeInterval = 5

    let timerFile: URL
    let port: Int

    /// Order: `--timer-file <path>`, then `CORTEX_TIME_TIMER_FILE`, then `<data folder>/time/timer.json`, where the
    /// data folder is `TDS_BRAIN_APP_DATA` (absolute path) or `~/Library/Application Support/TDS Brain/data`.
    static func resolve(arguments: [String], environment: [String: String], home: URL) -> Config {
        var explicit: String?
        if let i = arguments.firstIndex(of: "--timer-file"), arguments.indices.contains(i + 1) {
            explicit = arguments[i + 1]
        } else if let value = environment["CORTEX_TIME_TIMER_FILE"], !value.trimmingCharacters(in: .whitespaces).isEmpty {
            explicit = value
        }
        let file: URL
        if let explicit {
            file = URL(fileURLWithPath: (explicit as NSString).expandingTildeInPath)
        } else {
            file = dataDir(environment: environment, home: home).appendingPathComponent("time/timer.json")
        }
        let port = Int(environment["TDS_BRAIN_APP_PORT"] ?? "").flatMap { (1..<65536).contains($0) ? $0 : nil } ?? defaultPort
        return Config(timerFile: file, port: port)
    }

    static func dataDir(environment: [String: String], home: URL) -> URL {
        if let raw = environment["TDS_BRAIN_APP_DATA"]?.trimmingCharacters(in: .whitespaces), !raw.isEmpty {
            let expanded = (raw as NSString).expandingTildeInPath
            if expanded.hasPrefix("/") { return URL(fileURLWithPath: expanded) }
        }
        return home.appendingPathComponent("Library/Application Support/TDS Brain/data")
    }

    var cortexURL: URL { URL(string: "http://127.0.0.1:\(port)")! }
}
