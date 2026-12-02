import Foundation
import Testing
@testable import CortexTimeCore

@Suite("Installed web app")
struct WebAppMatchTests {
    @Test func matchesTheCortexAddressOnItsPort() {
        #expect(WebAppMatch.isCortex(shortcutURL: "http://127.0.0.1:3877/", port: 3877))
        #expect(WebAppMatch.isCortex(shortcutURL: "http://localhost:3877/today", port: 3877))
        #expect(WebAppMatch.isCortex(shortcutURL: "http://127.0.0.1:3877", port: 3877))
    }

    @Test func refusesOtherPortsHostsAndSchemes() {
        #expect(!WebAppMatch.isCortex(shortcutURL: "http://127.0.0.1:3878/", port: 3877))
        #expect(!WebAppMatch.isCortex(shortcutURL: "https://127.0.0.1:3877/", port: 3877))
        #expect(!WebAppMatch.isCortex(shortcutURL: "http://example.com:3877/", port: 3877))
        #expect(!WebAppMatch.isCortex(shortcutURL: "http://127.0.0.1/", port: 3877))
        #expect(!WebAppMatch.isCortex(shortcutURL: "not a url", port: 3877))
        #expect(!WebAppMatch.isCortex(shortcutURL: nil, port: 3877))
    }

    @Test func picksTheFirstMatchInFolderOrder() {
        let apps: [(path: String, shortcutURL: String?)] = [
            ("/a/Gmail.app", "https://mail.google.com/"),
            ("/a/Other Cortex.app", "http://127.0.0.1:3878/"),
            ("/a/TDS Cortex.app", "http://127.0.0.1:3877/"),
            ("/b/TDS Cortex.app", "http://localhost:3877/"),
        ]
        #expect(WebAppMatch.pick(apps, port: 3877) == "/a/TDS Cortex.app")
        #expect(WebAppMatch.pick(apps, port: 4000) == nil)
    }
}
