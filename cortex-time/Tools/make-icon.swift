// Renders the Cortex Time app icon (a stopwatch on a macOS-style rounded square) as an .iconset folder.
// Usage: swift Tools/make-icon.swift <output.iconset>   then   iconutil -c icns <output.iconset>
import AppKit

let out = CommandLine.arguments.dropFirst().first ?? "AppIcon.iconset"
try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)

func render(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = NSSize(width: px, height: px)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px)

    // macOS icon grid: the squircle fills ~80% of the canvas with a transparent margin.
    let inset = s * 0.10
    let rect = NSRect(x: inset, y: inset, width: s - 2 * inset, height: s - 2 * inset)
    let radius = rect.width * 0.225
    let squircle = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)

    // Soft drop shadow, then a teal gradient background.
    let shadow = NSShadow()
    shadow.shadowColor = NSColor.black.withAlphaComponent(0.35)
    shadow.shadowBlurRadius = s * 0.03
    shadow.shadowOffset = NSSize(width: 0, height: -s * 0.012)
    NSGraphicsContext.saveGraphicsState()
    shadow.set()
    NSColor(calibratedRed: 0.09, green: 0.36, blue: 0.40, alpha: 1).setFill()
    squircle.fill()
    NSGraphicsContext.restoreGraphicsState()
    NSGradient(colors: [NSColor(calibratedRed: 0.16, green: 0.55, blue: 0.58, alpha: 1),
                        NSColor(calibratedRed: 0.05, green: 0.24, blue: 0.28, alpha: 1)])!
        .draw(in: squircle, angle: -90)

    // Subtle top highlight for depth.
    NSGraphicsContext.saveGraphicsState()
    squircle.addClip()
    NSGradient(colors: [NSColor.white.withAlphaComponent(0.16), NSColor.white.withAlphaComponent(0)])!
        .draw(in: rect, angle: -90)   // colours[0] at the top: a sheen that fades out towards the bottom
    NSGraphicsContext.restoreGraphicsState()

    // The stopwatch, white.
    let config = NSImage.SymbolConfiguration(pointSize: rect.height * 0.58, weight: .medium)
        .applying(NSImage.SymbolConfiguration(paletteColors: [.white]))
    if let symbol = NSImage(systemSymbolName: "stopwatch.fill", accessibilityDescription: nil)?
        .withSymbolConfiguration(config) {
        let size = symbol.size
        let scale = min(rect.width * 0.56 / size.width, rect.height * 0.62 / size.height)
        let w = size.width * scale, h = size.height * scale
        let glyph = NSRect(x: rect.midX - w / 2, y: rect.midY - h / 2, width: w, height: h)
        let glyphShadow = NSShadow()
        glyphShadow.shadowColor = NSColor.black.withAlphaComponent(0.25)
        glyphShadow.shadowBlurRadius = s * 0.015
        glyphShadow.shadowOffset = NSSize(width: 0, height: -s * 0.008)
        glyphShadow.set()
        symbol.draw(in: glyph, from: .zero, operation: .sourceOver, fraction: 1)
    }

    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

for (name, px) in [("icon_16x16", 16), ("icon_16x16@2x", 32), ("icon_32x32", 32), ("icon_32x32@2x", 64),
                   ("icon_128x128", 128), ("icon_128x128@2x", 256), ("icon_256x256", 256), ("icon_256x256@2x", 512),
                   ("icon_512x512", 512), ("icon_512x512@2x", 1024)] {
    try! render(px).write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
}
print("wrote \(out)")
