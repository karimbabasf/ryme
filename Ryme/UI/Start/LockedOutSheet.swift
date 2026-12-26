import SwiftUI

/// Two ways on for somebody with neither the face nor the password. The seed phrase of this wallet keeps it and sets a new password. Anybody else can only take it off this phone and start with another one, as in every
/// other wallet, and then the phone asks for its own owner first.
struct LockedOutSheet: View {
    let model: WalletModel
    let recover: () -> Void
    @State private var removes = false
    @State private var isWorking = false
    @State private var problem: WalletProblem?
    @AppStorage(Backup.key) private var isWritten = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        CardSheet {
            VStack(alignment: .leading, spacing: 10) {
                Text(removes ? "Remove this wallet?" : "Can't get in?")
                    .geist(30, .semibold)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("locked-out-title")
                Text(text)
                    .geist(17)
                    .foregroundStyle(Theme.dim)
                    .accessibilityIdentifier("locked-out-text")
            }
            .fixedSize(horizontal: false, vertical: true)
            .id(removes)
            .transition(.trade)
            VStack(spacing: 4) {
                if removes {
                    Button("Keep it") { dismiss() }
                        .buttonStyle(.primary)
                        .accessibilityIdentifier("locked-out-keep")
                    HoldButton(title: "Hold to remove", action: remove)
                        .disabled(isWorking)
                        .accessibilityIdentifier("locked-out-hold")
                        .padding(.top, 4)
                } else {
                    Button("Use my seed phrase", action: recover)
                        .buttonStyle(.primary)
                        .accessibilityIdentifier("locked-out-phrase")
                    Button("Use another wallet") { withAnimation(Theme.spring) { removes = true } }
                        .buttonStyle(.bare)
                        .accessibilityIdentifier("locked-out-other")
                }
            }
            .transition(.trade)
            .padding(.top, 10)
        }
        .sensoryFeedback(.impact(weight: .light), trigger: removes)
    }

    private var text: LocalizedStringResource {
        if problem != nil { return "It's still here. Your phone's Face ID or passcode has to say yes first." }
        if !removes { return "Your seed phrase keeps this wallet and sets a new password." }
        return isWritten ? "Only its own seed phrase can bring it back." : "Its seed phrase was never saved, so the money in it would be gone for good."
    }

    private func remove() {
        guard !isWorking else { return }
        (isWorking, problem) = (true, nil)
        Task {
            let found = await model.startOver()
            isWorking = false
            withAnimation(Theme.spring) { problem = found }
            if found == nil { dismiss() }
        }
    }
}
