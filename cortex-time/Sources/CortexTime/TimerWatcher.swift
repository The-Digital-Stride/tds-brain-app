import Foundation

/// Calls `onChange` (on the main queue) whenever the timer file's folder changes, and every `pollSeconds` as a
/// fallback. Copes with the folder not existing yet: the poll keeps trying to open it. Read-only: it never writes.
final class TimerWatcher {
    private let file: URL
    private let onChange: () -> Void
    private var source: DispatchSourceFileSystemObject?
    private var poll: Timer?

    init(file: URL, pollSeconds: TimeInterval, onChange: @escaping () -> Void) {
        self.file = file
        self.onChange = onChange
        armSource()
        let timer = Timer(timeInterval: pollSeconds, repeats: true) { [weak self] _ in
            guard let self else { return }
            if self.source == nil { self.armSource() }
            self.onChange()
        }
        timer.tolerance = 1
        RunLoop.main.add(timer, forMode: .common)
        poll = timer
    }

    deinit {
        poll?.invalidate()
        source?.cancel()
    }

    private func armSource() {
        let folder = file.deletingLastPathComponent().path
        let fd = open(folder, O_EVTONLY)
        guard fd >= 0 else { return }  // folder not there yet; the poll retries
        let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete, .extend], queue: .main)
        s.setEventHandler { [weak self] in
            guard let self else { return }
            let gone = !(self.source?.data.intersection([.rename, .delete]).isEmpty ?? true)
            if gone { self.source?.cancel(); self.source = nil }  // folder moved or removed: re-arm on the next poll
            self.onChange()
        }
        s.setCancelHandler { close(fd) }
        s.resume()
        source = s
    }
}
