import Foundation

/// What the icon shows. Worked time is in whole seconds.
public enum TimerState: Equatable, Sendable {
    case idle
    case running(workedSeconds: Int)
    case paused(workedSeconds: Int)
    case asking
}

/// One read of the file: a state, or "could not be read" (the app keeps its last state for a few seconds).
public enum TimerReading: Equatable, Sendable {
    case state(TimerState)
    case unreadable
}

/// Turns timer.json bytes plus "now" into a state. Pure: no file access, no logging. The rules mirror
/// `shared/cortex-time-contract.ts` (section 2). Labels and project names are never read here at all.
public enum TimerReader {
    /// How long the app keeps the previous state after an unreadable read (contract: TIMER_STALE_KEEP_SECONDS).
    public static let staleKeepSeconds: TimeInterval = 10

    /// Missing or unreadable means idle.
    public static func state(from data: Data?, now: Date) -> TimerState {
        switch reading(from: data, now: now) {
        case .state(let s): return s
        case .unreadable: return .idle
        }
    }

    public static func reading(from data: Data?, now: Date) -> TimerReading {
        guard let data else { return .state(.idle) }  // no file
        guard let object = try? JSONSerialization.jsonObject(with: data),
              let file = object as? [String: Any],
              isNumber(file["version"])  // any number: the server only adds fields
        else { return .unreadable }

        let running = (file["running"] as? Bool) ?? false
        if !running {
            // Stopped. Waiting for an answer is `asking`; otherwise nothing is running.
            // Only when `ask.reasons` is a non-empty array and `stoppedAt` is set: a plain stop briefly saves
            // `ask: { reasons: [] }`, and that is not a question.
            if let ask = file["ask"] as? [String: Any], let reasons = ask["reasons"] as? [Any], !reasons.isEmpty,
               let stopped = file["stoppedAt"] as? String, !stopped.isEmpty { return .state(.asking) }
            return .state(.idle)
        }

        guard let startedText = file["startedAt"] as? String, let started = parseDate(startedText)
        else { return .unreadable }

        var worked = now.timeIntervalSince(started)
        for case let pause as [String: Any] in (file["pauses"] as? [Any]) ?? [] {
            guard let from = (pause["from"] as? String).flatMap(parseDate),
                  let to = (pause["to"] as? String).flatMap(parseDate)
            else { continue }
            worked -= max(0, to.timeIntervalSince(from))
        }

        if let pausedText = file["pausedAt"] as? String, !pausedText.isEmpty {
            guard let pausedAt = parseDate(pausedText) else { return .unreadable }
            worked -= max(0, now.timeIntervalSince(pausedAt))
            return .state(.paused(workedSeconds: seconds(worked)))
        }
        return .state(.running(workedSeconds: seconds(worked)))
    }

    private static func seconds(_ worked: TimeInterval) -> Int { Int(max(0, worked).rounded(.down)) }

    private static func isNumber(_ value: Any?) -> Bool {
        guard let n = value as? NSNumber else { return false }
        return CFGetTypeID(n) != CFBooleanGetTypeID()
    }

    /// ISO 8601, with or without fractional seconds.
    static func parseDate(_ text: String) -> Date? {
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        if let d = plain.date(from: text) { return d }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: text)
    }
}
