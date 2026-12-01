import AppKit

/// Opens Cortex through the sign-in app the server installs (it signs the person in, then opens the browser).
/// Not installed: opens the Cortex address. No network calls from here and no token.
enum Opener {
    static func openCortex(_ config: Config) {
        let workspace = NSWorkspace.shared
        if let app = workspace.urlForApplication(withBundleIdentifier: Config.signInBundleID) {
            workspace.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration()) { _, error in
                if error != nil { DispatchQueue.main.async { _ = workspace.open(config.cortexURL) } }
            }
        } else {
            workspace.open(config.cortexURL)
        }
    }
}
