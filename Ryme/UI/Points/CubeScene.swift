import CoreMotion
import SwiftUI

/// The three cubes as an object you can turn. Small ones float around them while points wait to be claimed.
struct CubeScene: View {
    let waiting: Int
    /// When the claim was tapped. The scene plays it from there.
    let claimedAt: Date?
    @State private var yaw = 0.0
    @State private var born = Date.now
    @State private var lean = Lean()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// From the tap until the small cubes have gone in.
    static let landing = 0.6

    /// Compiles both shaders before Points is first opened. Otherwise its first frame waits for the compiler.
    static func prepare() async {
        try? await ShaderLibrary.cubes(
            .float2(CGSize.zero), .float(0), .float(0), .float(0), .float(0), .float(0), .float2(CGSize.zero), .float(0), .float(0), .float(0), .float(0)
        ).compile(as: .colorEffect)
        try? await ShaderLibrary.sweep(.float2(CGSize.zero), .float(0), .float(0)).compile(as: .colorEffect)
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 60, paused: reduceMotion)) { context in
            Cubes(
                yaw: yaw, time: reduceMotion ? 0 : context.date.timeIntervalSince(born), lean: lean.now, waiting: waiting,
                since: reduceMotion ? nil : claimedAt.map { context.date.timeIntervalSince($0) }
            )
        }
        .contentShape(.rect)
        .gesture(BackSwipe(bothWays: true) { yaw = $0 / 90 } onEnd: { _ in
            // It always comes back to the mark.
            withAnimation(reduceMotion ? nil : .spring(duration: 0.9, bounce: 0.35)) { yaw = 0 }
        })
        .accessibilityHidden(true)
        .onAppear { if !reduceMotion { lean.start() } }
        .onDisappear { lean.stop() }
    }
}

private struct Cubes: View, Animatable {
    var yaw: Double
    let time: Double
    let lean: CGPoint
    let waiting: Int
    let since: Double?

    nonisolated var animatableData: Double {
        get { yaw }
        set { yaw = newValue }
    }

    var body: some View {
        let landing = CubeScene.landing, after = since.map { $0 - landing } ?? -1
        let pull = since.map { min(1, max(0, $0 / landing)) } ?? 0
        let turned = since.map { min(1, max(0, $0 / 1.7)) } ?? 0
        Rectangle()
            .fill(Theme.ink)
            .visualEffect { [yaw, time, lean, waiting] content, geometry in
                content.colorEffect(ShaderLibrary.cubes(
                    .float2(geometry.size), .float(3), .float(geometry.size.height / 5.9), .float(time),
                    // Never still, and never so far that it stops being the mark.
                    .float(yaw + sin(time * 0.5) * 0.3),
                    .float((1 - pow(1 - turned, 4)) * 2 * .pi / 3 * 2),
                    .float2(lean.x, lean.y), .float(pull >= 1 ? 0 : Double(waiting)), .float(pull * pull * pull),
                    .float(after > 0 ? exp(-after * 3.5) : 0), .float(after > 0 ? min(1, after / 1.1) : 0)
                ))
            }
    }
}

/// How the phone is held, so the light moves with the hand. Measured from how it was held at first.
@MainActor
private final class Lean {
    /// Only once it starts. `@State` makes a new `Lean` each time the scene is made, and keeps the first.
    private lazy var motion = CMMotionManager()
    private var rest: CGPoint?

    func start() {
        guard motion.isDeviceMotionAvailable else { return }
        motion.deviceMotionUpdateInterval = 1 / 30
        motion.startDeviceMotionUpdates()
    }

    func stop() {
        motion.stopDeviceMotionUpdates()
        rest = nil
    }

    var now: CGPoint {
        guard let gravity = motion.deviceMotion?.gravity else { return .zero }
        let point = CGPoint(x: gravity.x, y: gravity.y), start = rest ?? point
        rest = start
        return CGPoint(x: min(0.6, max(-0.6, point.x - start.x)), y: min(0.6, max(-0.6, point.y - start.y)))
    }
}

/// Colors the number once, from left to right.
struct Sweep: ViewModifier, Animatable {
    var share: Double

    nonisolated var animatableData: Double {
        get { share }
        set { share = newValue }
    }

    func body(content: Content) -> some View {
        content.visualEffect { [share] view, geometry in
            view.colorEffect(ShaderLibrary.sweep(.float2(geometry.size), .float(3), .float(share)), isEnabled: share > 0 && share < 1)
        }
    }
}
