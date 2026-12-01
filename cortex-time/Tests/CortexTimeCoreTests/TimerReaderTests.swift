import Foundation
import Testing
@testable import CortexTimeCore

private let fixtures = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("fixtures")

private struct Expected: Decodable {
    struct Case: Decodable { let state: String; let workedSeconds: Int? }
    let now: String
    let cases: [String: Case]
}

private func iso(_ s: String) -> Date { TimerReader.parseDate(s)! }

private func describe(_ s: TimerState) -> (String, Int?) {
    switch s {
    case .idle: return ("idle", nil)
    case .running(let w): return ("running", w)
    case .paused(let w): return ("paused", w)
    case .asking: return ("asking", nil)
    }
}

@Suite struct SharedFixtures {
    @Test func everyFixtureReadsAsExpected() throws {
        let expected = try JSONDecoder().decode(Expected.self, from: Data(contentsOf: fixtures.appendingPathComponent("expected.json")))
        let now = iso(expected.now)
        #expect(expected.cases.count >= 10)
        for (name, want) in expected.cases {
            let data = try? Data(contentsOf: fixtures.appendingPathComponent(name))
            let (state, worked) = describe(TimerReader.state(from: data, now: now))
            #expect(state == want.state, "state for \(name)")
            #expect(worked == want.workedSeconds, "worked seconds for \(name)")
        }
    }

    @Test func everyFixtureFileIsListedInTheSidecar() throws {
        let expected = try JSONDecoder().decode(Expected.self, from: Data(contentsOf: fixtures.appendingPathComponent("expected.json")))
        let files = try FileManager.default.contentsOfDirectory(atPath: fixtures.path).filter { $0.hasSuffix(".json") && $0 != "expected.json" }
        for f in files { #expect(expected.cases[f] != nil, "\(f) has no expected entry") }
    }
}

@Suite struct Rules {
    let now = iso("2026-12-01T12:00:00Z")

    private func read(_ json: String) -> TimerState { TimerReader.state(from: Data(json.utf8), now: now) }

    @Test func missingFileIsIdle() { #expect(TimerReader.state(from: nil, now: now) == .idle) }

    @Test func pausedTimerHoldsStill() {
        let json = #"{"version":1,"running":true,"startedAt":"2026-12-01T10:00:00Z","pausedAt":"2026-12-01T11:00:00Z","pauses":[],"ask":null}"#
        #expect(read(json) == .paused(workedSeconds: 3600))
        let later = TimerReader.state(from: Data(json.utf8), now: now.addingTimeInterval(600))
        #expect(later == .paused(workedSeconds: 3600))
    }

    @Test func emptyPausedAtStringIsNotPaused() {
        let json = #"{"version":1,"running":true,"startedAt":"2026-12-01T11:00:00Z","pausedAt":"","ask":null}"#
        #expect(read(json) == .running(workedSeconds: 3600))
    }

    @Test func pausesNeverMakeTimeNegative() {
        let json = #"{"version":1,"running":true,"startedAt":"2026-12-01T11:50:00Z","pauses":[{"from":"2026-12-01T11:00:00Z","to":"2026-12-01T11:59:00Z"}],"ask":null}"#
        #expect(read(json) == .running(workedSeconds: 0))
    }

    @Test func askingShowsNoClockEvenWhenRunningFalseHasAsk() {
        let json = #"{"version":1,"running":false,"startedAt":"2026-12-01T08:00:00Z","stoppedAt":"2026-12-01T09:00:00Z","ask":{"reasons":["slept"]}}"#
        #expect(read(json) == .asking)
    }

    @Test func booleanVersionIsNotANumber() {
        let json = #"{"version":true,"running":true,"startedAt":"2026-12-01T11:00:00Z","ask":null}"#
        #expect(read(json) == .idle)
    }

    @Test func unreadableIsDistinguishableFromIdle() {
        #expect(TimerReader.reading(from: Data("{".utf8), now: now) == .unreadable)
        #expect(TimerReader.reading(from: nil, now: now) == .state(.idle))
    }
}
