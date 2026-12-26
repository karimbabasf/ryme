import os
import UIKit

/// What one change costs the main thread: from the change until everything it caused is worked out, laid out and handed
/// to the screen. Instruments shows it as an interval. With `-measure` a debug build also writes every number down.
@MainActor
final class Meter {
    static let word = Meter("word"), frame = Meter("chart frame")

    private static let signposts = OSSignposter(subsystem: "com.rymewallet.app", category: "screens")
    private let name: StaticString
    private var isRunning = false

    init(_ name: StaticString) { self.name = name }

    func measure() {
        guard !isRunning, Self.signposts.isEnabled || Self.writes else { return }
        isRunning = true
        let interval = Self.signposts.beginInterval(name), start = CACurrentMediaTime()
        // After Core Animation's own turn at the end of the run loop, which comes at 2,000,000.
        let observer = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, false, .max) { _, _ in
            MainActor.assumeIsolated {
                Self.signposts.endInterval(self.name, interval)
                self.isRunning = false
                self.note(CACurrentMediaTime() - start)
            }
        }
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
    }

    #if DEBUG
    private static let writes = CommandLine.arguments.contains("-measure")
    private var numbers: [Double] = []

    private func note(_ seconds: Double) {
        guard Self.writes else { return }
        numbers.append(seconds * 1000)
        guard numbers.count % 20 == 0 else { return }
        let text = numbers.map { String(format: "%.3f", $0) }.joined(separator: "\n")
        try? text.write(to: .documentsDirectory.appending(path: "\(name).txt".replacing(" ", with: "-")), atomically: true, encoding: .utf8)
    }
    #else
    private static let writes = false
    private func note(_ seconds: Double) {}
    #endif
}
