import AppKit
import CortexTimeCore

/// Four template images with four different shapes, so the state never depends on colour:
/// idle = ring, running = ring with a play triangle, paused = ring with two bars, asking = ring with "!".
enum Icons {
    static func image(for state: TimerState) -> NSImage {
        let image: NSImage
        switch state {
        case .idle: image = draw { _ in }
        case .running: image = draw { c in
            let p = NSBezierPath()
            p.move(to: NSPoint(x: c.x - 2, y: c.y - 3.5))
            p.line(to: NSPoint(x: c.x - 2, y: c.y + 3.5))
            p.line(to: NSPoint(x: c.x + 3.5, y: c.y))
            p.close()
            p.fill()
        }
        case .paused: image = draw { c in
            NSBezierPath(roundedRect: NSRect(x: c.x - 3, y: c.y - 3.5, width: 2, height: 7), xRadius: 0.5, yRadius: 0.5).fill()
            NSBezierPath(roundedRect: NSRect(x: c.x + 1, y: c.y - 3.5, width: 2, height: 7), xRadius: 0.5, yRadius: 0.5).fill()
        }
        case .asking: image = draw { c in
            NSBezierPath(roundedRect: NSRect(x: c.x - 1, y: c.y - 0.5, width: 2, height: 4.5), xRadius: 1, yRadius: 1).fill()
            NSBezierPath(ovalIn: NSRect(x: c.x - 1.1, y: c.y - 3.8, width: 2.2, height: 2.2)).fill()
        }
        }
        image.isTemplate = true
        image.accessibilityDescription = description(for: state)
        return image
    }

    static func description(for state: TimerState) -> String {
        switch state {
        case .idle: return "Cortex Time, no timer running"
        case .running: return "Cortex Time, timer running"
        case .paused: return "Cortex Time, timer paused"
        case .asking: return "Cortex Time, timer stopped, waiting for your answer"
        }
    }

    private static func draw(_ inner: @escaping (NSPoint) -> Void) -> NSImage {
        NSImage(size: NSSize(width: 18, height: 18), flipped: false) { rect in
            NSColor.black.set()
            let ring = NSBezierPath(ovalIn: rect.insetBy(dx: 1.75, dy: 1.75))
            ring.lineWidth = 1.5
            ring.stroke()
            inner(NSPoint(x: rect.midX, y: rect.midY))
            return true
        }
    }
}
