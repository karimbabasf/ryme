import SwiftUI

/// Face ID or the seed phrase sets a new password. The old one is not asked for, because it is not enough.
struct ChangePasswordPanel: View {
    let model: WalletModel
    @State private var password = ""
    @State private var isDone = false
    @State private var typesWords = false
    @State private var phrase = ""
    @State private var problem: WalletProblem?
    @State private var isWorking = false
    /// The app was left while the words were being checked. Then they go whatever the answer is.
    @State private var wasLeft = false
    @FocusState private var isFocused: Bool
    @Environment(\.scenePhase) private var scenePhase

    private var isReady: Bool { PasswordRule.problem(password) == nil }

    var body: some View {
        if isDone {
            Text("Done. Your new password works from now on.")
                .geist(17)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("password-changed")
                .transition(.trade)
        } else {
            VStack(alignment: .leading, spacing: 14) {
                PasswordField(title: "New password", text: $password, isFocused: $isFocused, isNew: true, startsShown: true) { isFocused = false }
                Text(PasswordRule.problem(password) == .easy
                    ? "That one is too easy to guess. Try three or four words that don't belong together."
                    : "At least \(PasswordRule.least) characters. Only \(Biometrics.name) or your seed phrase can change it.")
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(spacing: 4) {
                    ApproveBar(title: String(localized: "Change password"), isReady: isReady, safe: "Your old password still works.", takesPassword: false) { _ in
                        await change(.faceID)
                    }
                    Button("Use my seed phrase") { typesWords = true }
                        .buttonStyle(.bare)
                        .disabled(!isReady)
                        .accessibilityIdentifier("use-words")
                }
            }
            .transition(.trade)
            .fullScreenCover(isPresented: $typesWords) {
                ZStack {
                    if PhoneUpdate.isNeeded { UpdateFirst(back: closeWords) } else {
                        WordsStep(phrase: $phrase, problem: problem, note: "It proves that the wallet is yours.", step: nil, isWorking: isWorking, back: closeWords, next: useWords)
                    }
                }
                    .background(Theme.ground)
                    .foregroundStyle(Theme.ink)
                    .tint(Theme.ink)
                    .onChange(of: phrase) { problem = nil }
                    // Nobody finds them typed in when the app is opened again.
                    .onChange(of: scenePhase) { if scenePhase == .background { if isWorking { wasLeft = true } else { closeWords() } } }
                    .preferredColorScheme(.light)
            }
        }
    }

    /// The words go with the page. Not halfway through, or the password would change behind its owner's back.
    private func closeWords() {
        guard !isWorking else { return }
        (typesWords, phrase, problem) = (false, "", nil)
    }

    private func useWords() {
        guard !isWorking else { return }
        isWorking = true
        Task {
            let words = phrase.lowercased().split(whereSeparator: \.isWhitespace).map(String.init), found = await change(.words(words))
            (problem, isWorking) = (found, false)
            if found == nil || wasLeft { closeWords() }
            wasLeft = false
        }
    }

    private func change(_ proof: WalletProof) async -> WalletProblem? {
        do throws(WalletProblem) {
            try await model.service.changePassword(to: password, proof: proof)
            password = ""
            // Or the keyboard goes with its field, in one frame.
            isFocused = false
            withAnimation(Theme.spring) { isDone = true }
            return nil
        } catch {
            return error
        }
    }
}
