import Foundation

/// Finds the installed browser web app (Chrome, Edge or Brave "Install app") that opens this Cortex, so Open and
/// Stop bring the running app window forward instead of a new browser tab. Pure: the app reads the bundles.
public enum WebAppMatch {
    /// True when the web app's start address is this Cortex: plain http on 127.0.0.1 or localhost, on `port`.
    public static func isCortex(shortcutURL: String?, port: Int) -> Bool {
        guard let raw = shortcutURL, let url = URL(string: raw), url.scheme == "http",
              let host = url.host, host == "127.0.0.1" || host == "localhost" else { return false }
        return url.port == port
    }

    /// The first app, in the order given, whose start address is this Cortex.
    public static func pick(_ apps: [(path: String, shortcutURL: String?)], port: Int) -> String? {
        apps.first { isCortex(shortcutURL: $0.shortcutURL, port: port) }?.path
    }
}
