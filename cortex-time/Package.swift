// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "CortexTime",
    platforms: [.macOS(.v14)],
    targets: [
        // Pure reader: timer.json bytes plus "now" in, a state out. No AppKit, no I/O.
        .target(name: "CortexTimeCore", path: "Sources/CortexTimeCore"),
        .executableTarget(
            name: "CortexTime",
            dependencies: ["CortexTimeCore"],
            path: "Sources/CortexTime"
        ),
        .testTarget(
            name: "CortexTimeCoreTests",
            dependencies: ["CortexTimeCore"],
            path: "Tests/CortexTimeCoreTests"
        ),
    ]
)
