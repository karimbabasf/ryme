import Network
import Synchronization

/// Whether the phone itself says that it has no network. It hears so by itself, once somebody listens, and until then nobody is told that the phone is to blame.
enum PhoneLine {
    private static let down = Mutex(false)
    private static let monitor = NWPathMonitor()

    static var isDown: Bool { down.withLock { $0 } }

    static func listen() {
        guard monitor.queue == nil else { return }
        monitor.pathUpdateHandler = { path in down.withLock { $0 = path.status == .unsatisfied } }
        monitor.start(queue: .global(qos: .utility))
    }
}
