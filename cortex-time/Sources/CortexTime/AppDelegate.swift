import AppKit
import CortexTimeCore

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let config: Config
    private var statusItem: NSStatusItem!
    private var watcher: TimerWatcher?
    private let stateItem = NSMenuItem(title: "No timer running", action: nil, keyEquivalent: "")
    private let stopItem = NSMenuItem(title: "Stop in Cortex", action: #selector(openCortex), keyEquivalent: "")

    private var lastData: Data?
    private var lastGood: (state: TimerState, at: Date)?
    private var current: TimerState = .idle
    private var tick: Timer?

    init(config: Config) {
        self.config = config
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.wantsLayer = true

        let menu = NSMenu()
        menu.delegate = self
        stateItem.isEnabled = false
        menu.addItem(stateItem)
        menu.addItem(.separator())
        let open = NSMenuItem(title: "Open Cortex", action: #selector(openCortex), keyEquivalent: "")
        open.target = self
        menu.addItem(open)
        stopItem.target = self
        menu.addItem(stopItem)
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Quit Cortex Time", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        statusItem.menu = menu

        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(motionSettingChanged),
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)

        refresh()
        watcher = TimerWatcher(file: config.timerFile, pollSeconds: Config.pollSeconds) { [weak self] in self?.refresh() }
    }

    // MARK: Reading

    /// Re-reads the file. An unreadable read keeps the last good state for a few seconds, then falls to idle.
    private func refresh() {
        lastData = try? Data(contentsOf: config.timerFile)
        let now = Date()
        switch TimerReader.reading(from: lastData, now: now) {
        case .state(let s):
            lastGood = (s, now)
            apply(s)
        case .unreadable:
            if let good = lastGood, now.timeIntervalSince(good.at) < TimerReader.staleKeepSeconds {
                apply(good.state)
            } else {
                apply(.idle)
            }
        }
    }

    private func apply(_ state: TimerState) {
        let shapeChanged = !sameShape(state, current)
        let startedAsking: Bool = { if case .asking = state, shapeChanged { return true }; return false }()
        current = state
        if shapeChanged || statusItem.button?.image == nil {
            statusItem.button?.image = Icons.image(for: state)
            statusItem.button?.setAccessibilityLabel(Icons.description(for: state))
            updateMotion()
        }
        statusItem.button?.toolTip = Icons.description(for: state)
        updateMenuText()
        if startedAsking {
            NSAccessibility.post(
                element: NSApp as Any, notification: .announcementRequested,
                userInfo: [
                    .announcement: "Cortex Time: your timer is waiting for you in Cortex",
                    .priority: NSAccessibilityPriorityLevel.high.rawValue,
                ])
        }
    }

    private func sameShape(_ a: TimerState, _ b: TimerState) -> Bool {
        switch (a, b) {
        case (.idle, .idle), (.running, .running), (.paused, .paused), (.asking, .asking): return true
        default: return false
        }
    }

    // MARK: Motion

    private static let pulseKey = "cortex-time-pulse"

    /// Running pulses slowly (a Core Animation opacity animation). Reduce Motion, or any other state: still.
    private func updateMotion() {
        guard let layer = statusItem.button?.layer else { return }
        layer.removeAnimation(forKey: Self.pulseKey)
        layer.opacity = 1
        guard case .running = current, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
        let pulse = CABasicAnimation(keyPath: "opacity")
        pulse.fromValue = 1.0
        pulse.toValue = 0.55
        pulse.duration = 1.2  // with autoreverse, one full pulse every 2.4 s
        pulse.autoreverses = true
        pulse.repeatCount = .infinity
        pulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        layer.add(pulse, forKey: Self.pulseKey)
    }

    @objc private func motionSettingChanged() { updateMotion() }

    // MARK: Menu

    func menuWillOpen(_ menu: NSMenu) {
        refresh()
        let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.updateMenuText() }
        RunLoop.main.add(t, forMode: .common)  // .common so it ticks while the menu tracks
        tick = t
    }

    func menuDidClose(_ menu: NSMenu) {
        tick?.invalidate()
        tick = nil
    }

    /// Re-derives from the last bytes, so the clock keeps counting between file changes.
    private func updateMenuText() {
        let state = TimerReader.state(from: lastData, now: Date())
        let shown: TimerState = { if case .idle = state, !sameShape(current, .idle) { return current }; return state }()
        switch shown {
        case .idle:
            stateItem.title = "No timer running"
            stopItem.isHidden = true
        case .running(let s):
            stateItem.title = "Timer running · \(Self.format(s))"
            stopItem.isHidden = false
        case .paused(let s):
            stateItem.title = "Timer paused · \(Self.format(s))"
            stopItem.isHidden = false
        case .asking:
            stateItem.title = "Timer stopped: waiting for you in Cortex"
            stopItem.isHidden = false
        }
    }

    private static let elapsedFormatter: DateComponentsFormatter = {
        let f = DateComponentsFormatter()
        f.unitsStyle = .abbreviated
        f.allowedUnits = [.hour, .minute]
        f.zeroFormattingBehavior = .dropAll
        return f
    }()

    static func format(_ seconds: Int) -> String {
        if seconds < 60 { return "under 1 min" }
        return elapsedFormatter.string(from: TimeInterval(seconds)) ?? "\(seconds / 60) min"
    }

    @objc private func openCortex() { Opener.openCortex(config) }
}
