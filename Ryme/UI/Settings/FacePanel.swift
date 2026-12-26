import SwiftUI

/// Gives the faces on this phone the key again. Only here, and only with the password.
struct FacePanel: View {
    let model: WalletModel
    @State private var password = ""
    @State private var problem: WalletProblem?
    @State private var isWorking = false
    @State private var isDone = false
    @FocusState private var isFocused: Bool

    var body: some View {
        if isDone {
            Text("Done. \(Biometrics.name) opens your wallet again.")
                .geist(17)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("face-on")
                .transition(.trade)
        } else {
            VStack(alignment: .leading, spacing: 14) {
                Text("Everyone whose \(Biometrics.name) is set up on this phone can then open your wallet and send your money. If you did not change it, check the Settings app first.")
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .fixedSize(horizontal: false, vertical: true)
                PasswordField(title: "Your password", text: $password, isFocused: $isFocused, submit: turnOn)
                if let problem {
                    Text(problem == .faceIDRefused ? String(localized: "This phone has no \(Biometrics.name) set up. Do that in the Settings app first.") : problem.reason)
                        .geist(15, .medium)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("face-note")
                }
                Button(action: turnOn) {
                    WorkingLabel(isWorking: isWorking, text: Text("Turn on \(Biometrics.name)"))
                }
                .buttonStyle(.primary)
                .disabled(password.isEmpty || isWorking)
                .accessibilityIdentifier("turn-on-face")
            }
            .transition(.trade)
        }
    }

    private func turnOn() {
        guard !password.isEmpty, !isWorking else { return }
        isWorking = true
        isFocused = false
        Task {
            do throws(WalletProblem) {
                try await model.service.turnOnFace(password: password)
                withAnimation(Theme.spring) { isDone = true }
            } catch {
                withAnimation(Theme.spring) { problem = error }
                isFocused = true
            }
            password = ""
            isWorking = false
        }
    }
}
