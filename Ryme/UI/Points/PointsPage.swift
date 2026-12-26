import SwiftUI

/// What you have, what fills by itself, and what earns more. Black on top, so it feels like another room.
struct PointsPage: View {
    let model: WalletModel
    @State private var claimedAt: Date?
    @State private var claims = 0
    @State private var pulling = 0
    @State private var swept = 0.0
    @State private var isClaiming = false
    @State private var showsRules = false
    @State private var showsRest = false
    /// While the rules open. What opens further up pushes the rest down instead.
    @State private var holdsEnd = false
    /// The three tasks on top, picked when the page opens, so a row that gets done stays where it is.
    @State private var first: [String] = []
    @State private var position = ScrollPosition()
    @State private var isScrolled = false
    /// The page goes under the clock, and its title must not.
    @State private var topInset = 0.0
    /// From the upper edge of the phone to the tab bar.
    @State private var inSight = 800.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    private var points: PointsModel { model.points }
    private var state: PointsState? { points.state }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                hero
                earn
            }
        }
        .scrollPosition($position)
        // The last thing on the page opens under the tab bar, so the page goes along, in the same movement. A scroll asked for in that moment would go
        // to the old end: the new one is only known two frames later.
        .defaultScrollAnchor(holdsEnd ? .bottom : nil, for: .sizeChanges)
        .scrollIndicators(.hidden)
        .modifier(SharpTop())
        .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y > 60 } action: { _, now in withAnimation(Theme.fade) { isScrolled = now } }
        .ignoresSafeArea(edges: .top)
        .overlay(alignment: .top) {
            // Black stays behind the clock, whatever scrolls under it.
            Theme.ink
                .frame(height: 0)
                .background(Theme.ink, ignoresSafeAreaEdges: .top)
                .opacity(isScrolled ? 1 : 0)
        }
        .task(id: [points.isOn, scenePhase == .active]) { if scenePhase == .active { await points.visit() } }
        .onChange(of: state?.tasks.map(\.id), initial: true) { if first.isEmpty { first = Array((state?.tasks ?? []).filter { !$0.isDone }.map(\.id).prefix(3)) } }
        .onGeometryChange(for: CGFloat.self, of: \.safeAreaInsets.top) { topInset = $0 }
        .onGeometryChange(for: Double.self) { $0.size.height + $0.safeAreaInsets.top } action: { inSight = $0 }
        .background {
            // Pulled down it stays black above, pulled up it stays white below.
            VStack(spacing: 0) { Theme.ink; Theme.ground }.ignoresSafeArea()
        }
        .sensoryFeedback(.success, trigger: claims)
        .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.8), trigger: pulling > 0) { _, now in now }
        .sensoryFeedback(.success, trigger: state?.tasks.filter(\.isDone).count ?? 0) { old, now in now > old && old > 0 }
    }

    // MARK: On top

    private var hero: some View {
        // The drip moves on while the page is open.
        TimelineView(.periodic(from: .now, by: 5)) { _ in
            VStack(spacing: 0) {
                CubeScene(waiting: pulling > 0 ? pulling : waiting, claimedAt: claimedAt)
                    .frame(height: sceneHeight)
                    .overlay(alignment: .topLeading) {
                        PageTitle(text: "Points")
                            .foregroundStyle(Theme.ground)
                            .padding(.horizontal, Theme.margin)
                            .padding(.top, topInset)
                    }
                VStack(spacing: 24) {
                    if let state, points.isOn { number(state) } else { words }
                    foot
                }
                .padding(.horizontal, Theme.margin)
                .padding(.top, -26)
                .padding(.bottom, 28 + Theme.sheetRadius)
            }
            .frame(maxWidth: .infinity)
            .background(Theme.ink)
        }
    }

    /// Lower on a short phone, so the number, the bar and the yellow button all stand over the tab bar.
    private var sceneHeight: Double { min(390, max(250, inSight - 288)) }

    private func number(_ state: PointsState) -> some View {
        VStack(spacing: 2) {
            Text(state.balance.text)
                .font(.custom("GeistPixel-Square", size: 76, relativeTo: .largeTitle))
                .lineLimit(1)
                .minimumScaleFactor(0.4)
                .foregroundStyle(Theme.ground)
                .rolling(state.balance.decimal)
                .modifier(Sweep(share: swept))
                .accessibilityLabel("\(state.balance.text) points")
                .accessibilityIdentifier("points-balance")
            Text("Your points")
                .geist(17)
                .foregroundStyle(Theme.faint)
                .accessibilityHidden(true)
        }
    }

    /// Where the number would be, when there is none.
    private var words: some View {
        let (title, text): (LocalizedStringResource, LocalizedStringResource) = if !points.isOpen {
            ("Opening soon", "Points aren't open yet. What you swap until then counts too.")
        } else if !points.isOn {
            ("Earn points", PointsModel.consent)
        } else if points.trouble == .refused {
            ("Can't count right now", "Ryme's server doesn't take this wallet at the moment. Your money is fine.")
        } else if points.trouble == .tomorrow {
            ("Try again tomorrow", "This phone has started points for enough new wallets today. Your wallet works as always, and what you swap until then counts too.")
        } else if points.trouble != nil {
            ("No connection", "Your points are safe, and they keep filling.")
        } else {
            ("One moment", "Counting your points.")
        }
        return VStack(spacing: 10) {
            Text(title)
                .geist(32, .semibold)
                .foregroundStyle(Theme.ground)
                .accessibilityAddTraits(.isHeader)
            Text(text)
                .geist(17)
                .foregroundStyle(Theme.faint)
                .fixedSize(horizontal: false, vertical: true)
        }
        .multilineTextAlignment(.center)
        .padding(.top, 26)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("points-note")
    }

    @ViewBuilder private var foot: some View {
        if !points.isOpen {
            EmptyView()
        } else if !points.isOn {
            Button("Start earning") { withAnimation(Theme.spring ?? Theme.fade) { points.turn(on: true) } }
                .buttonStyle(.primary)
                .accessibilityIdentifier("points-start")
        } else if points.trouble == .tomorrow {
            // Nothing to tap. The page asks again by itself whenever it opens.
            EmptyView()
        } else if points.trouble != nil, !isClaiming {
            VStack(spacing: 14) {
                if state != nil { HeroLine(points.trouble == .refused ? "Ryme's server can't count right now." : "No connection. Your points keep filling.", id: "points-trouble") }
                Button { Task { await points.visit() } } label: { if points.isAsking { Spinner() } else { Text("Try again") } }
                    .buttonStyle(FlatButtonStyle(fill: Theme.ground, held: Theme.pressed, off: Theme.ground))
                    .disabled(points.isAsking)
                    .accessibilityIdentifier("points-again")
            }
        } else if !points.isFresh {
            Spinner()
                .foregroundStyle(Theme.faint)
                .frame(height: 56)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Counting your points")
                .accessibilityIdentifier("points-looking")
        } else {
            VStack(spacing: 20) {
                // A frame at a time, so the last digit runs.
                TimelineView(.animation(minimumInterval: 0.1)) { _ in Drip(drip: points.drip(), extra: points.extra) }
                claim
            }
        }
    }

    /// The small cubes: one for something, more for a fuller drip, and more again for what swaps and tasks brought.
    private var waiting: Int {
        guard points.isOn, points.ready() >= .smallest else { return 0 }
        return min(8, 1 + Int(points.drip().units * 3 / (Int64(PointsState.day) * 5)) + Int(log2(points.extra.decimal.asDouble + 1)))
    }

    private var claim: some View {
        let ready = points.ready()
        return ZStack {
            if pulling == 0, ready >= .smallest {
                Button(action: take) {
                    if isClaiming { Spinner() } else { Text("Claim \(ready.text)").contentTransition(.numericText()) }
                }
                .buttonStyle(.primary)
                .accessibilityLabel("Claim \(ready.text) points")
                .accessibilityIdentifier("claim")
                .transition(.asymmetric(insertion: .lateFade, removal: .opacity.combined(with: .scale(scale: 0.9)).animation(.easeIn(duration: 0.16))))
            } else if pulling == 0 {
                HeroLine(nextNote, id: "nothing-to-claim")
                    .transition(.lateFade)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 56)
    }

    /// Obvious to somebody who sees this for the first time: it fills by itself, and there is nothing to do but come back.
    private var nextNote: LocalizedStringResource {
        if let state, state.balance >= .smallest { return "All claimed. Come back in a day for 0.33 more." }
        let seconds = Double(Points.smallest.units - points.drip().units) / 5
        return "It fills by itself. The first 0.01 is ready in \(Int((seconds / 60).rounded(.up))) min."
    }

    /// The server first. Then the small cubes go in, and the number only moves once they have landed.
    private func take() {
        guard !isClaiming, pulling == 0 else { return }
        let count = waiting
        isClaiming = true
        Task {
            let claimed = await points.claim()
            isClaiming = false
            guard let claimed else { return }
            withAnimation(Theme.spring ?? Theme.fade) { pulling = count }
            claimedAt = .now
            if !reduceMotion { try? await Task.sleep(for: .seconds(CubeScene.landing)) }
            claims += 1
            withAnimation(Theme.spring) { points.show(claimed) }
            swept = 0
            if !reduceMotion { withAnimation(.easeInOut(duration: 1)) { swept = 1 } }
            if !reduceMotion { try? await Task.sleep(for: .seconds(1.2)) }
            withAnimation(Theme.spring ?? Theme.fade) { pulling = 0 }
            claimedAt = nil
        }
    }

    // MARK: Below

    private var earn: some View {
        let tasks = (state?.tasks ?? []).filter { TaskWords($0) != nil }, shown = tasks.filter { first.contains($0.id) }
        // What can still be done before what is done.
        let rest = tasks.filter { !first.contains($0.id) }, folded = rest.filter { !$0.isDone } + rest.filter(\.isDone)
        return VStack(alignment: .leading, spacing: 0) {
            Text("Earn more")
                .geist(20, .semibold)
                .padding(.bottom, 8)
                .accessibilityAddTraits(.isHeader)
            EarnRow(icon: .swap, title: "Every dollar you swap", note: state.flatMap { $0.swapped > 0 ? String(localized: "\($0.swapped.dollarsAndCents) so far") : nil } ?? String(localized: "Any coin, any amount"),
                    points: Points(units: Points.one / 10), rules: ["0.1 point for every dollar you swap, every time.", TaskWords.swapCounts], go: model.startSwap)
            ForEach(shown) { row($0) }
            if !folded.isEmpty {
                Fold(title: "\(folded.count) more ways", isOpen: Binding { showsRest } set: { (showsRest, holdsEnd) = ($0, false) }) { VStack(spacing: 0) { ForEach(folded) { row($0, isOnCard: true) } } }
                    .padding(.top, 12)
                    .accessibilityIdentifier("more-tasks")
            }
            Fold(title: "How points work", isOpen: Binding { showsRules } set: { (showsRules, holdsEnd) = ($0, $0) }, id: "points-rules") {
                Text("One third of a point fills up in a day, then it waits until you claim. Swaps add 0.1 for every dollar, once they are done.\n\nRyme's server counts, with its own clock, from what really happened on NEAR Intents. Your seed phrase brings the same points back on any phone.\n\nPoints are not money, and Ryme promises nothing for them.")
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.top, 12)
        }
        .padding(.horizontal, Theme.margin)
        .padding(.top, 26)
        .padding(.bottom, 20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ground, in: .rect(topLeadingRadius: Theme.sheetRadius, topTrailingRadius: Theme.sheetRadius))
        .padding(.top, -Theme.sheetRadius)
    }

    @ViewBuilder private func row(_ task: PointsState.Task, isOnCard: Bool = false) -> some View {
        if let words = TaskWords(task, wasChecked: points.checked.contains(task.id)) {
            EarnRow(
                icon: words.icon, title: words.title, note: words.note, points: task.points, parts: words.parts, progress: (task.reached / task.goal).asDouble, isDone: task.isDone,
                isChecking: points.checking.contains(task.id), isOnCard: isOnCard, id: task.id, rules: words.rules, goTitle: words.goTitle, go: { go(words.way) }, check: points.isFresh && points.trouble == nil ? { Task { await points.check(task.id) } } : nil
            )
        }
    }

    private func go(_ way: TaskWords.Way) {
        switch way {
        case .swap: model.startSwap()
        case .receive: model.sheet = .receive(nil)
        case .send: model.sheet = .send(nil)
        case .top: withAnimation(Theme.spring) { position.scrollTo(edge: .top) }
        }
    }
}

/// One quiet line on the black.
private struct HeroLine: View {
    let text: LocalizedStringResource
    let id: String

    init(_ text: LocalizedStringResource, id: String) { (self.text, self.id) = (text, id) }

    var body: some View {
        Text(text)
            .geist(17)
            .foregroundStyle(Theme.faint)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(id)
    }
}

/// How full the day is. It only shows what the server's clock says.
private struct Drip: View {
    let drip: Points
    let extra: Points

    private static let full = Points(units: Int64(PointsState.day) * 5)
    private var share: Double { Double(drip.units) / Double(Self.full.units) }

    private var left: LocalizedStringResource {
        let minutes = Int((PointsState.day * (1 - share) / 60).rounded(.up))
        if minutes <= 0 { return "Full" }
        return minutes < 60 ? "Full in \(minutes) min" : "Full in \(Int((Double(minutes) / 60).rounded())) h"
    }

    var body: some View {
        VStack(spacing: 10) {
            Capsule()
                .fill(Theme.ground.opacity(0.16))
                .frame(height: 12)
                .overlay(alignment: .leading) {
                    GeometryReader { Capsule().fill(Theme.accent).frame(width: drip.units > 0 ? max(12, $0.size.width * share) : 0) }
                }
                .clipShape(.capsule)
            HStack {
                Text("\(drip.fine) of \(Self.full.fine)")
                Spacer()
                Text(left)
            }
            .foregroundStyle(Theme.ground)
            if extra >= .smallest {
                HStack {
                    Text("From swaps and tasks")
                    Spacer()
                    Text(verbatim: "+\(extra.text)")
                }
                .foregroundStyle(Theme.ground)
                .transition(.opacity)
            }
        }
        .geist(15, .medium)
        .monospacedDigit()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("drip")
    }
}

/// No blur under the clock: the scene goes all the way up.
private struct SharpTop: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26, *) { content.scrollEdgeEffectHidden(true, for: .top) } else { content }
    }
}
