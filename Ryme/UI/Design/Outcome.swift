import SwiftUI

/// How a transfer is going. Never says failed while nobody knows.
struct Outcome: View {
    let status: WalletActivity.Status
    let title: LocalizedStringResource
    let message: String

    init(_ activity: WalletActivity, find: (WalletCoin.ID) -> WalletCoin?) {
        status = activity.status
        title = activity.headline
        message = activity.story(find)
    }

    var body: some View {
        VStack(spacing: 20) {
            OutcomeGlyph(status: status)
            VStack(spacing: 10) {
                Text(title)
                    .geist(32, .semibold)
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("outcome")
                Text(message)
                    .geist(17)
                    .foregroundStyle(Theme.dim)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            // New words come in after the old ones have gone, never through them.
            .id(title.inAppLanguage)
            .transition(.trade)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 24)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .animation(Theme.spring, value: title.inAppLanguage)
        .onChange(of: title.inAppLanguage, initial: true) {
            AccessibilityNotification.Announcement("\(title.inAppLanguage). \(message)").post()
        }
    }
}

/// What changes by the clock alone draws again at that moment: the words of a move that got no answer, and the way to support.
/// `TimelineView(.explicit)` is not up to it: tried on 2026-12-25, it drew once at the start and not again when its date came.
struct AsTimePasses<Content: View>: View {
    let moment: Date?
    @ViewBuilder let content: () -> Content
    @State private var draws = 0

    var body: some View {
        // Read here, so that a new number draws all of it again.
        let _ = draws
        // A place of its own, or the clock would hang on nothing while there is nothing to show yet, and never start.
        VStack(spacing: 0) { content() }
            .task(id: moment) {
                guard let wait = moment?.timeIntervalSinceNow, wait > 0, (try? await Task.sleep(for: .seconds(wait + 0.05))) != nil else { return }
                withAnimation(Theme.spring) { draws += 1 }
            }
    }
}

/// The cubes trade places until there is an answer. Then the circle fills and the tick draws itself.
struct OutcomeGlyph: View {
    let status: WalletActivity.Status
    @State private var drawn = 0.0
    @State private var isFilled = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle().fill(Theme.panel)
            Circle()
                .fill(Theme.accent)
                .scaleEffect(isFilled ? 1 : reduceMotion ? 1 : 0.2)
                .opacity(isFilled ? 1 : 0)
            Group {
                switch status {
                case .checking, .moving: Mark(size: 52, isWorking: true).transition(.sign)
                case .held, .short: Icon(.clock, size: 32).transition(.opacity)
                case .done:
                    Tick()
                        .trim(from: 0, to: drawn)
                        .stroke(Theme.ink, style: StrokeStyle(lineWidth: 3.2, lineCap: .round, lineJoin: .round))
                        .frame(width: 30, height: 22)
                case .refunded: Icon(.returned, size: 32).transition(.opacity)
                case .neverLeft: Icon(.stayed, size: 32).transition(.opacity)
                }
            }
            // What leaves falls to the back otherwise, and the circle covers the cubes in one frame.
            .zIndex(1)
        }
        .frame(width: 88, height: 88)
        .accessibilityHidden(true)
        .onChange(of: status, initial: true) {
            guard status == .done, !isFilled else { return }
            withAnimation(reduceMotion ? Theme.fade : Theme.land) { isFilled = true }
            withAnimation(reduceMotion ? nil : Theme.tick) { drawn = 1 }
        }
    }
}

private struct Tick: Shape {
    nonisolated func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.minY + rect.height * 0.55))
            path.addLine(to: CGPoint(x: rect.minX + rect.width * 0.34, y: rect.maxY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        }
    }
}

/// The whole screen while money moves: what happened to it, three steps that tick, and how long it has been.
struct OutcomePage: View {
    let activity: WalletActivity
    /// Knows the reference support needs.
    /// Off where something else has to be in sight. Once it is done all three are ticked and say nothing new.
    var showsSteps = true
    let find: (WalletCoin.ID) -> WalletCoin?
    @Environment(\.openURL) private var openURL

    var body: some View {
        AsTimePasses(moment: activity.wondersAt) { page }
    }

    @ViewBuilder private var page: some View {
        let steps = activity.steps(find)
        VStack(spacing: 0) {
            Outcome(activity, find: find)
            if showsSteps, !steps.isEmpty {
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(steps.indices, id: \.self) { StepLine(text: steps[$0].text, state: steps[$0].state) }
                }
                .padding(Theme.inset)
                .card()
                .transition(.opacity)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("steps")
            }
            if activity.isLive {
                Elapsed(since: activity.date)
                    .padding(.top, 14)
                    .transition(.quickFade)
            }
            if let helpAt = activity.helpAt {
                AsTimePasses(moment: helpAt) {
                    if helpAt <= .now {
                        SupportButton(move: activity)
                            .padding(.top, 14)
                            .transition(.trade)
                    }
                }
            }
            if let link = activity.link, activity.status != .checking {
                Button { openURL(link) } label: {
                    HStack(spacing: 4) {
                        Text("See it on the network")
                        Icon(.send, size: 15)
                    }
                    .geist(15, .medium)
                    .frame(minHeight: 44)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle())
                .padding(.top, 4)
                .accessibilityIdentifier("see-link")
            }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: steps.filter { $0.state == .done }.count) { old, new in new > old }
    }
}

/// Counts up, and says something honest once it takes longer than it should.
private struct Elapsed: View {
    let since: Date

    var body: some View {
        TimelineView(.periodic(from: since, by: 1)) { context in
            let seconds = max(0, context.date.timeIntervalSince(since))
            VStack(spacing: 4) {
                Text(Duration.seconds(seconds).formatted(.time(pattern: .minuteSecond)))
                    .geist(15, .medium, isTabular: true)
                if seconds > 120 {
                    Text("Longer than usual. The app keeps asking, and you can leave. Home shows it until it ends.")
                        .geist(15)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .foregroundStyle(Theme.dim)
        }
        .accessibilityHidden(true)
    }
}

private struct StepLine: View {
    let text: String
    let state: MoveStep.State

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                switch state {
                case .done:
                    Icon(.check, size: 14)
                        .foregroundStyle(Theme.ground)
                        .frame(width: 24, height: 24)
                        .background(Theme.ink, in: .circle)
                        .transition(.sign)
                case .current: Spinner(size: 24)
                case .later: Circle().fill(Color(hex: 0xDCDCE1))
                }
            }
            .frame(width: 24, height: 24)
            Text(text)
                .geist(17, .medium)
                .foregroundStyle(state == .later ? Theme.faint : Theme.ink)
                .contentTransition(.opacity)
        }
        // Moves as one piece. Without it what is new in it shows up at the end of the way and the old on the way there.
        .geometryGroup()
    }
}

extension WalletActivity {
    var headline: LocalizedStringResource {
        switch (status, kind) {
        case (.checking, _) where isNew: "Approved"
        case (.moving, .swap): "Swapping"
        case (.moving, .sent): "Sending"
        case (.moving, .received): isConfirmed ? "Confirmed" : "Found it"
        default: status.title
        }
    }
}
