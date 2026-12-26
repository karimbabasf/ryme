import SwiftUI

/// The page goes dark but for the one part that is spoken of, and a card says what it is. Nothing under it can be pressed meanwhile.
struct GuideView: View {
    let model: WalletModel
    @State private var ring: GuideRing?
    @State private var words = 0.0
    @State private var foot = 0.0
    @AppStorage(Backup.key) private var isWritten = false
    @AccessibilityFocusState private var isOnTitle: Bool

    var body: some View {
        if let stop = model.guide.stop {
            GeometryReader { space in
                let top = space.safeAreaInsets.top + 8, full = space.safeAreaInsets.top + space.size.height + space.safeAreaInsets.bottom
                let end = full - max(space.safeAreaInsets.bottom, 12), bottom = end - TabBar.room
                let edge = GuideRing.cardBottom(ring: goal, height: words + foot, top: top, bottom: bottom, end: end)
                ZStack(alignment: .bottom) {
                    Shade(ring: ring ?? GuideRing(box: .zero, radius: 0), hasDark: true)
                        .fill(Theme.ink.opacity(0.62), style: FillStyle(eoFill: true))
                        .contentShape(.rect)
                        .onTapGesture { if stop != .phrase { model.guide(by: 1) } }
                        .accessibilityHidden(true)
                    if let ring {
                        Shade(ring: ring, hasDark: false)
                            .stroke(Theme.accent, lineWidth: 3.5)
                            .allowsHitTesting(false)
                            .transition(.opacity)
                    }
                    card(stop, limit: edge - top - foot)
                        .padding(.horizontal, 12)
                        .padding(.bottom, full - edge)
                        .animation(Theme.spring, value: edge)
                }
                .frame(height: full)
                .ignoresSafeArea()
            }
            .onChange(of: goal, initial: true) { follow() }
            .onChange(of: stop, initial: true) { isOnTitle = true }
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape) { model.endGuide() }
            .transition(.opacity.animation(Theme.fade))
        }
    }

    private var goal: GuideRing? {
        guard let stop = model.guide.stop, let part = model.guide.part else { return nil }
        return stop.ring(around: part)
    }

    /// From one part to the next on the app's one spring. The first ring closes in on its part.
    private func follow() {
        guard let goal else { return withAnimation(Theme.fade) { ring = nil } }
        if ring == nil, Theme.spring != nil { ring = GuideRing(box: goal.box.insetBy(dx: -40, dy: -40), radius: goal.radius + 40) }
        withAnimation(Theme.spring) { ring = goal }
    }

    private func card(_ stop: GuideStop, limit: Double) -> some View {
        VStack(spacing: 0) {
            ScrollView {
                GuideWords(stop: stop)
                    .accessibilityFocused($isOnTitle)
                    .id(stop)
                    .transition(.trade)
                    .padding(EdgeInsets(top: 22, leading: 24, bottom: 18, trailing: 24))
                    .onGeometryChange(for: CGFloat.self, of: \.size.height) { now in
                        withAnimation(words == 0 ? nil : Theme.spring) { words = now }
                    }
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollIndicators(.hidden)
            .frame(height: max(0, min(words, limit)))
            buttons(stop)
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
                .onGeometryChange(for: CGFloat.self, of: \.size.height) { foot = $0 }
        }
        .frame(maxWidth: 456)
        // Its corners go around those of the buttons.
        .background(Theme.ground, in: .rect(cornerRadius: Theme.buttonRadius + 16))
        .clipShape(.rect(cornerRadius: Theme.buttonRadius + 16))
    }

    private func buttons(_ stop: GuideStop) -> some View {
        HStack(spacing: 8) {
            if stop == .phrase, isWritten {
                Button("Done") { model.endGuide() }
                    .buttonStyle(.primary)
                    .accessibilityIdentifier("guide-done")
            } else {
                Button { model.endGuide() } label: { Text(stop == .phrase ? "Later" : "Skip").padding(.horizontal, 10) }
                    .buttonStyle(.secondary)
                    .fixedSize(horizontal: true, vertical: false)
                    .accessibilityIdentifier("guide-skip")
                if stop == .phrase {
                    Button("Back up now") { model.endGuide(backsUp: true) }
                        .buttonStyle(.primary)
                        .accessibilityIdentifier("guide-back-up")
                } else {
                    Button("Next") { model.guide(by: 1) }
                        .buttonStyle(.primary)
                        .accessibilityIdentifier("guide-next")
                }
            }
        }
        .dynamicTypeSize(...Theme.largestAmount)
    }
}

private struct GuideWords: View {
    let stop: GuideStop

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 16) {
                Text(stop.title)
                    .geist(22, .semibold)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("guide-title")
                Spacer(minLength: 0)
                steps
            }
            if let text = stop.text {
                Text(text)
                    .geist(17)
                    .foregroundStyle(Theme.dim)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("guide-text")
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    page(.agent, "Answers your questions and prepares swaps and sends.")
                    page(.activity, "Lists everything you received, sent and swapped.")
                    page(.points, "You earn them when you use Ryme.")
                }
                .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var steps: some View {
        HStack(spacing: 4) {
            ForEach(GuideStop.allCases, id: \.self) { one in
                Capsule()
                    .fill(one.rawValue <= stop.rawValue ? Theme.ink : Theme.pressed)
                    .frame(width: one == stop ? 18 : 6, height: 6)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Step \(stop.rawValue + 1) of \(GuideStop.allCases.count)")
    }

    private func page(_ tab: WalletModel.Tab, _ text: LocalizedStringResource) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Icon(tab.icon, size: 20)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 0) {
                Text(tab.title)
                    .geist(17, .medium)
                Text(text)
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// The ring's own line, or the dark around it.
private struct Shade: Shape {
    var ring: GuideRing
    let hasDark: Bool

    nonisolated var animatableData: AnimatablePair<CGRect.AnimatableData, Double> {
        get { AnimatablePair(ring.box.animatableData, ring.radius) }
        set { (ring.box.animatableData, ring.radius) = (newValue.first, newValue.second) }
    }

    nonisolated func path(in rect: CGRect) -> Path {
        var path = hasDark ? Path(rect) : Path()
        guard ring.box.width > 0 else { return path }
        path.addRoundedRect(in: ring.box, cornerSize: CGSize(width: min(ring.radius, ring.box.width / 2, ring.box.height / 2), height: min(ring.radius, ring.box.width / 2, ring.box.height / 2)), style: .circular)
        return path
    }
}
