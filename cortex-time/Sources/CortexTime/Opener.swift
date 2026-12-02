import AppKit
import CortexTimeCore

/// Opens Cortex. In order:
/// 1. An installed browser web app (Chrome, Edge or Brave "Install app") whose start address is this Cortex:
///    opening it brings the running Cortex window forward instead of a new browser tab. It shares the browser's
///    sign-in, so no token is needed here.
/// 2. The sign-in app the server installs (it signs the person in, then opens the browser).
/// 3. The Cortex address.
/// No network calls from here and no token.
enum Opener {
    /// Where Chromium browsers put the apps people install from a site, in the order they are tried.
    static let webAppFolders = [
        "Applications/Chrome Apps.localized",
        "Applications/Microsoft Edge Apps.localized",
        "Applications/Edge Apps.localized",
        "Applications/Brave Browser Apps.localized",
    ]

    static func openCortex(_ config: Config) {
        if let webApp = installedCortexWebApp(port: config.port) {
            NSWorkspace.shared.openApplication(at: webApp, configuration: NSWorkspace.OpenConfiguration()) { _, error in
                if error != nil { DispatchQueue.main.async { openWithoutWebApp(config) } }
            }
            return
        }
        openWithoutWebApp(config)
    }

    private static func openWithoutWebApp(_ config: Config) {
        let workspace = NSWorkspace.shared
        if let app = workspace.urlForApplication(withBundleIdentifier: Config.signInBundleID) {
            workspace.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration()) { _, error in
                if error != nil { DispatchQueue.main.async { _ = workspace.open(config.cortexURL) } }
            }
        } else {
            workspace.open(config.cortexURL)
        }
    }

    /// Reads each installed web app's start address from its Info.plist (`CrAppModeShortcutURL`). Read fresh on
    /// every press, so an app installed or removed later is picked up.
    static func installedCortexWebApp(port: Int) -> URL? {
        let home = FileManager.default.homeDirectoryForCurrentUser
        var apps: [(path: String, shortcutURL: String?)] = []
        for folder in webAppFolders {
            let dir = home.appendingPathComponent(folder)
            let names = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
            for name in names.sorted() where name.hasSuffix(".app") {
                let app = dir.appendingPathComponent(name)
                let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist"))
                apps.append((app.path, info?["CrAppModeShortcutURL"] as? String))
            }
        }
        return WebAppMatch.pick(apps, port: port).map { URL(fileURLWithPath: $0) }
    }
}
