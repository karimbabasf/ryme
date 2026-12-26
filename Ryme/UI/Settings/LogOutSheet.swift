import SwiftUI

/// One question when the seed phrase is on paper. Three when it is not and the wallet may hold money, each asked in
/// another way, so nobody gets through by tapping the same spot. Either way Face ID has the last word.
struct LogOutSheet: View {
    struct Care: Identifiable, Hashable {
        let isWritten: Bool
        let wasUsed: Bool
        var id: Self { self }

        @MainActor static func needed(_ model: WalletModel) async -> Care {
            Care(isWritten: UserDefaults.standard.bool(forKey: Backup.key), wasUsed: await model.wasUsed())
        }
    }

    private enum Step {
        case only, first, second, last
        /// Held, and now the face.
        case approve
    }

    let model: WalletModel
    let care: Care
    /// Leads to the seed phrase.
    var save: () -> Void = {}
    @State private var step: Step
    /// The log out under way. It ends with this sheet, whatever closes it.
    @State private var leaving: Task<WalletProblem?, Never>?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    init(model: WalletModel, care: Care, save: @escaping () -> Void = {}) {
        self.model = model
        self.care = care
        self.save = save
        _step = State(initialValue: care.isWritten || !care.wasUsed ? .only : .first)
    }

    var body: some View {
        CardSheet {
            VStack(alignment: .leading, spacing: 10) {
                Text(title)
                    .geist(30, .semibold)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("log-out-title")
                Text(text)
                    .geist(17)
                    .foregroundStyle(Theme.dim)
                    .accessibilityIdentifier("log-out-text")
            }
            .fixedSize(horizontal: false, vertical: true)
            .id(step)
            .transition(.trade)
            VStack(spacing: 4) { buttons.transition(.trade) }
                .padding(.top, 10)
        }
        .sensoryFeedback(.impact(weight: .light), trigger: step)
        .onDisappear { leaving?.cancel() }
        .onChange(of: scenePhase) { if scenePhase == .background { leaving?.cancel() } }
    }

    /// The first two stay where they are and only their words change, so the yellow one never blinks.
    @ViewBuilder private var buttons: some View {
        switch step {
        case .only, .approve:
            approval(startsAlone: step == .approve)
            stay(step == .only ? "Stay" : "Keep my wallet").buttonStyle(.bare)
        case .first, .second, .last:
            Button(action: step == .first ? save : leave) { words(step == .first ? "Back up my seed phrase" : "Keep my wallet") }
                .buttonStyle(.primary)
                .accessibilityIdentifier(step == .first ? "log-out-save" : "log-out-stay")
            if step == .last {
                HoldButton(title: "Hold to log out") { go(.approve) }
                    .accessibilityIdentifier("log-out-hold")
                    .padding(.top, 4)
                    .transition(.trade)
            } else {
                Button { go(step == .first ? .second : .last) } label: { words(step == .first ? "Log out" : "I'm sure") }
                    .buttonStyle(.bare)
                    .accessibilityIdentifier(step == .first ? "log-out-anyway" : "log-out-sure")
                    .transition(.trade)
            }
        }
    }

    private func words(_ text: LocalizedStringResource) -> some View { Text(text).id(text.key).transition(.trade) }

    private func approval(startsAlone: Bool) -> some View {
        ApproveBar(title: String(localized: "Log out"), safe: "You are still logged in.", startsAlone: startsAlone, id: "log-out", verb: "Log out") { approval in
            let task = Task { await model.logOut(approval) }
            leaving = task
            return await task.value
        }
    }

    private func stay(_ title: LocalizedStringResource) -> some View {
        Button(action: leave) { Text(title) }
            .accessibilityIdentifier("log-out-stay")
    }

    private func leave() {
        leaving?.cancel()
        dismiss()
    }

    private var title: LocalizedStringResource {
        switch step {
        case .only: "Log out?"
        case .first: "Back up your seed phrase first"
        case .second:
            if let total = model.total, total > 0 { "You'd lose \(total.dollarsAndCents)" } else { "You'd lose this wallet" }
        case .last, .approve: "Last chance"
        }
    }

    private var text: LocalizedStringResource {
        switch step {
        case .only where care.isWritten: "Your seed phrase is the only way back in. Have the paper with you?"
        case .only: "This wallet is empty and its seed phrase isn't saved. Once you log out, it's gone."
        case .first: "It's the only way back to this wallet, and you haven't saved it yet. It takes two minutes."
        case .second where model.moves.contains { !$0.status.isOver }: "Without the seed phrase nobody can bring it back, not even us. Money is still on its way here too."
        case .second: "Without the seed phrase nobody can bring it back, not even us."
        case .last, .approve: "This deletes the wallet from this phone for good."
        }
    }

    private func go(_ next: Step) { withAnimation(Theme.spring) { step = next } }
}

/// Fills while it is held, and lets go when the finger does.
struct HoldButton: View {
    let title: LocalizedStringResource
    let action: () -> Void
    @State private var isHeld = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Text(title).geist(17, .semibold)
        }
        .foregroundStyle(Theme.down)
        .frame(maxWidth: .infinity, minHeight: 56)
        .background {
            GeometryReader { geometry in
                Color(hex: 0xFBD3CF)
                    .frame(width: isHeld ? geometry.size.width : 0)
            }
            .background(Theme.panel)
        }
        .clipShape(.rect(cornerRadius: Theme.buttonRadius))
        .contentShape(.rect(cornerRadius: Theme.buttonRadius))
        .scaleEffect(isHeld && !reduceMotion ? 0.97 : 1)
        .onLongPressGesture(minimumDuration: Theme.hold, maximumDistance: 60, perform: action) { now in
            withAnimation(now ? .linear(duration: Theme.hold) : Theme.fade) { isHeld = now }
        }
        .sensoryFeedback(.impact(flexibility: .soft), trigger: isHeld) { _, now in now }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(.default, action)
    }
}
