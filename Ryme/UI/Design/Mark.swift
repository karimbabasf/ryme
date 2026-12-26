import SwiftUI

/// The three cubes. They drop into place when the app says hello, and trade places while something is on its way.
struct Mark: View {
    var size = 32.0
    var isWorking = false
    var dropsIn = false
    /// Set while a finger pulls them in, from nothing to 1.
    var progress: Double?
    @State private var turn = 0.0
    @State private var landed = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            ForEach(0..<3, id: \.self) { index in
                // The two at the bottom first, then the one that rests on them.
                let order = (index + 2) % 3, isLanded = !dropsIn || landed > order
                let pulled = progress.map { min(1, max(0, $0 * 1.8 - Double(order) * 0.4)) } ?? 1
                Cube()
                    .frame(width: size * 0.41, height: size * 0.462)
                    .modifier(Orbit(angle: -90 + (Double(index) + turn) * 120, radius: size * 0.26))
                    .offset(y: size * 0.065)
                    .offset(y: isLanded || reduceMotion ? 0 : -size * 0.5)
                    .offset(y: reduceMotion ? 0 : (pulled - 1) * size * 0.6)
                    .opacity(isLanded ? pulled : 0)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
        .task(id: isWorking) {
            while isWorking, !reduceMotion, !Task.isCancelled {
                withAnimation(Theme.cubeTurn) { turn += 1 }
                try? await Task.sleep(for: .milliseconds(880))
            }
        }
        .task {
            guard dropsIn else { return }
            while landed < 3 {
                withAnimation(Theme.cubeFall) { landed += 1 }
                try? await Task.sleep(for: .milliseconds(110))
            }
        }
    }
}

/// Keeps a cube on the circle while it travels, so two of them never cross.
private struct Orbit: ViewModifier, Animatable {
    var angle: Double
    let radius: Double

    nonisolated var animatableData: Double {
        get { angle }
        set { angle = newValue }
    }

    func body(content: Content) -> some View {
        let turn = angle * .pi / 180
        content.offset(x: cos(turn) * radius, y: sin(turn) * radius)
    }
}

private struct Cube: View {
    var body: some View {
        ZStack {
            Face(points: [(0.498, 0), (0.983, 0.234), (0.498, 0.473), (0.017, 0.234)]).fill(Color(hex: 0xFFE36A))
            Face(points: [(0, 0.260), (0.473, 0.513), (0.485, 1), (0.012, 0.747)]).fill(Color(hex: 0xFFD12A))
            Face(points: [(0.523, 0.513), (1, 0.260), (0.988, 0.747), (0.515, 1)]).fill(Color(hex: 0xF2B706))
        }
    }
}

private struct Face: Shape {
    let points: [(Double, Double)]

    nonisolated func path(in rect: CGRect) -> Path {
        Path { path in
            path.addLines(points.map { CGPoint(x: rect.minX + $0.0 * rect.width, y: rect.minY + $0.1 * rect.height) })
            path.closeSubpath()
        }
    }
}

/// Cubes and name. The name is Kripa SemiBold, outlined.
struct Lockup: View {
    var height = 32.0
    var isWorking = false
    var dropsIn = false

    var body: some View {
        HStack(spacing: height * 0.18) {
            Mark(size: height, isWorking: isWorking, dropsIn: dropsIn)
                // The cubes are narrower than their square. With that gap on one side the whole thing looks off to the right.
                .padding(.leading, height * -0.07)
            Image(decorative: "wordmark")
                .resizable()
                .scaledToFit()
                .frame(height: height * 0.7)
                .offset(y: height * 0.07)
        }
        .accessibilityElement()
        .accessibilityLabel(Text(verbatim: "Ryme"))
        .accessibilityAddTraits(.isHeader)
    }
}
