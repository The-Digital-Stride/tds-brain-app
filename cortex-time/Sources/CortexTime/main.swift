import AppKit

let args = Array(CommandLine.arguments.dropFirst())
if args.contains("--help") || args.contains("-h") {
    print("""
    Cortex Time: a menu bar timer that shows the timer you started in Cortex.

      CortexTime [--timer-file <path>]

    The timer file is, in order: --timer-file, the CORTEX_TIME_TIMER_FILE variable, then
    ~/Library/Application Support/TDS Brain/data/time/timer.json (the data folder follows TDS_BRAIN_APP_DATA).
    It only reads that file. It takes no screenshots and uses no network.
    """)
    exit(0)
}

let config = Config.resolve(
    arguments: args,
    environment: ProcessInfo.processInfo.environment,
    home: FileManager.default.homeDirectoryForCurrentUser)
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate(config: config)
app.delegate = delegate
app.run()
