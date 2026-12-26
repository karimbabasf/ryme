import SwiftUI

/// One way to earn. A tap brings up what counts for it, and the small button asks the server to count again.
struct EarnRow: View {
    let icon: Icon.Name
    let title: LocalizedStringResource
    let note: String
    let points: Points
    var parts = 0
    var progress = 0.0
    var isDone = false
    var isChecking = false
    /// On a grey card its controls are white.
    var isOnCard = false
    var id: String?
    /// What counts, in the server's own rules.
    var rules: [LocalizedStringResource] = []
    /// The button in the sheet that leads to where it is done.
    var goTitle: LocalizedStringResource = "Swap"
    let go: () -> Void
    var check: (() -> Void)?
    @State private var showsMore = false
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isLarge: Bool { typeSize.isAccessibilitySize }

    var body: some View {
        // In large letters there is no room beside the words, and they would break in the middle.
        let layout = isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 10))
        layout {
            Button { showsMore = true } label: { what }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(id.map { "task-\($0)" } ?? "every-dollar")
            if let check, !isDone {
                Button(action: check) {
                    ZStack {
                        // Keeps the width while it turns.
                        Text("Check").opacity(isChecking ? 0 : 1)
                        if isChecking { Spinner() }
                    }
                    .geist(15, .medium)
                    .padding(.horizontal, 14)
                    .frame(height: 36)
                    .background(isOnCard ? Theme.top : Theme.panel, in: .rect(cornerRadius: Theme.innerRadius))
                    .frame(minHeight: 44)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle())
                .disabled(isChecking)
                .accessibilityLabel(isChecking ? Text("Checking") : Text("Check \(title.inAppLanguage)"))
                .accessibilityIdentifier("check-\(id ?? "")")
                .transition(.opacity)
                // Under the words, past the icon.
                .padding(.leading, isLarge ? 58 : 0)
                .padding(.bottom, isLarge ? 10 : 0)
            }
        }
        .animation(Theme.spring ?? Theme.fade, value: isDone)
        .sheet(isPresented: $showsMore) { more }
    }

    /// The task up close: what it gives, how far along it is, what counts, and the check.
    private var more: some View {
        CardSheet {
            HStack(spacing: 14) {
                Icon(isDone ? .check : icon, size: 22)
                    .frame(width: 52, height: 52)
                    .background(isDone ? Theme.accent : Theme.panel, in: .circle)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .geist(22, .semibold)
                        .accessibilityAddTraits(.isHeader)
                    Text("+\(points.text) points")
                        .geist(17)
                        .foregroundStyle(Theme.dim)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            if parts > 0 || isDone {
                VStack(alignment: .leading, spacing: 8) {
                    Text(note)
                        .geist(17, .medium)
                        .contentTransition(.numericText())
                        .accessibilityIdentifier("task-sheet-progress")
                    Capsule()
                        .fill(Theme.well)
                        .overlay(alignment: .leading) {
                            GeometryReader { Capsule().fill(Theme.ink).frame(width: $0.size.width * (isDone ? 1 : min(1, max(0, progress)))) }
                        }
                        .frame(height: 6)
                }
                .padding(.top, 6)
            } else {
                Text(note).geist(17, .medium)
            }
            if !rules.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(rules.indices, id: \.self) { index in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Circle().fill(Theme.faint).frame(width: 5, height: 5).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                            Text(rules[index])
                                .geist(15)
                                .foregroundStyle(Theme.dim)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .padding(.top, 6)
            }
        } footer: {
            VStack(spacing: 4) {
                if let check, !isDone {
                    // Until something is done there is nothing to check, and the thing to do comes first.
                    if !hasBegun { goButton.buttonStyle(.primary) }
                    Button(action: check) {
                        ZStack {
                            Text("Check").opacity(isChecking ? 0 : 1)
                            if isChecking { Spinner() }
                        }
                    }
                    .buttonStyle(hasBegun ? .primary : .bare)
                    .disabled(isChecking)
                    .accessibilityIdentifier("task-sheet-check")
                    if hasBegun { goButton.buttonStyle(.bare) }
                } else if !isDone {
                    goButton.buttonStyle(.primary)
                }
            }
        }
    }

    private var hasBegun: Bool { progress > 0 }

    private var goButton: some View {
        Button(goTitle) {
            showsMore = false
            go()
        }
        .accessibilityIdentifier("task-sheet-go")
    }

    private var what: some View {
        HStack(spacing: 14) {
            Icon(isDone ? .check : icon, size: 20)
                .frame(width: 44, height: 44)
                .background(isDone ? Theme.accent : isOnCard ? Theme.top : Theme.panel, in: .circle)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .geist(17, .medium)
                Text(note)
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .contentTransition(.numericText())
                if isLarge { worth }
                if parts > 0, !isDone, progress > 0 {
                    HStack(spacing: 4) {
                        ForEach(0..<parts, id: \.self) { part in
                            let share = min(1, max(0, progress * Double(parts) - Double(part)))
                            Capsule()
                                .fill(Theme.well)
                                .overlay(alignment: .leading) {
                                    GeometryReader { Capsule().fill(Theme.ink).frame(width: $0.size.width * share) }
                                }
                                .frame(height: 5)
                        }
                    }
                    .frame(maxWidth: 160)
                    .padding(.top, 6)
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            if !isLarge { worth }
        }
        .padding(.vertical, 10)
        .frame(minHeight: 68)
        .contentShape(.rect)
    }

    private var worth: some View {
        Text(verbatim: "+\(points.text)")
            .geist(17, .medium)
            .foregroundStyle(isDone ? Theme.dim : Theme.ink)
    }
}

/// What a task is called and where it leads. The server knows how many there are, so one this app has no words for stays out of sight.
struct TaskWords {
    enum Way { case swap, receive, send, top }

    let icon: Icon.Name
    let title: LocalizedStringResource
    let note: String
    let way: Way
    /// How the bar is cut.
    let parts: Int
    /// What counts, as the server counts it.
    let rules: [LocalizedStringResource]
    var goTitle: LocalizedStringResource {
        switch way {
        case .swap: "Swap"
        case .receive: "Receive"
        case .send: "Send"
        case .top: "Claim"
        }
    }

    /// The same for every swap that earns.
    static let swapCounts: LocalizedStringResource = "A swap counts when it paid Ryme's fee."
    static let once: LocalizedStringResource = "Done once is done for good."

    /// `wasChecked` says the count also when it is nothing, because somebody asked.
    init?(_ task: PointsState.Task, wasChecked: Bool = false) {
        let hint: LocalizedStringResource
        switch task.id {
        case "receive": (icon, title, hint, way) = (.receive, "Receive your first $5", "Any coin", .receive)
        case "swap": (icon, title, hint, way) = (.swap, "Swap your first $5", "Any coin", .swap)
        case "send": (icon, title, hint, way) = (.send, "Send $10 to another network", "Any coin", .send)
        case "coins": (icon, title, hint, way) = (.coins, "Swap into 3 different coins", "$5 or more each time", .swap)
        case "claims": (icon, title, hint, way) = (.points, "Claim 7 times in 2 weeks", "Any 7 days", .top)
        case "weeks": (icon, title, hint, way) = (.weeks, "Swap in 4 different weeks", "$5 or more each time", .swap)
        case "hold": (icon, title, hint, way) = (.wallet, "Hold $25 for 30 days", "Any coins", .receive)
        case "volume": (icon, title, hint, way) = (.swap, "Swap $500 in total", "Any coin", .swap)
        default: return nil
        }
        rules = switch task.id {
        case "receive": ["Deposits count, and so does plain NEAR sent to your wallet.", "$5 or more in all, of any coin.", Self.once]
        case "swap": ["$5 or more in all, into any coin.", Self.swapCounts, Self.once]
        case "send": ["$10 or more in all, to addresses on other networks.", Self.once]
        case "coins": ["Each swap $5 or more, into a coin you haven't swapped into before.", Self.swapCounts, Self.once]
        case "claims": ["A claim on 7 of the last 14 days. The days don't have to be in a row.", Self.once]
        case "weeks": ["A swap of $5 or more in 4 different weeks.", Self.swapCounts, Self.once]
        case "hold": ["At least $25 in your wallet, every day for 30 days.", Self.once]
        case "volume": ["All your swaps together reach $500.", Self.swapCounts, Self.once]
        default: []
        }
        parts = [.coins, .weeks].contains(task.measure) ? Int(task.goal.asDouble) : 1
        note = task.isDone ? String(localized: "Done") : task.reached > 0 || wasChecked ? Self.progress(task) : hint.inAppLanguage
    }

    /// "$3.20 of $5", "2 of 3", "12 of 30 days".
    private static func progress(_ task: PointsState.Task) -> String {
        let goal = task.goal.formatted(.number)
        return switch task.measure {
        case .dollars: String(localized: "\(task.reached > 0 ? task.reached.dollarsAndCents : "$0") of $\(goal)")
        case .coins, .weeks: String(localized: "\(task.reached.formatted(.number)) of \(goal)")
        case .days: String(localized: "\(task.reached.formatted(.number)) of \(goal) days")
        }
    }
}
