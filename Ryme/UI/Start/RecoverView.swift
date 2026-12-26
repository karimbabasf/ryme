import SwiftUI

/// The way back in for somebody with neither the face nor the password: the seed phrase, then a new password. The wallet
/// stays on the phone all the time, so nobody can swap it for one of their own here.
struct RecoverView: View {
    let model: WalletModel
    /// The password is set, also when opening the wallet with it did not work.
    let passwordIsSet: () -> Void
    @State private var phrase = ""
    @State private var password = ""
    @State private var problem: WalletProblem?
    @State private var isProven = false
    @State private var isWorking = false
    /// The app was left in the middle of something. Once that is over, the page goes and nothing opens.
    @State private var wasLeft = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    private var words: [String] { phrase.lowercased().split(whereSeparator: \.isWhitespace).map(String.init) }

    var body: some View {
        ZStack {
            if PhoneUpdate.isNeeded {
                UpdateFirst(back: leave)
            } else if isProven {
                PasswordStep(password: $password, title: "Pick a new password", isWorking: isWorking, step: (2, 2), back: { go(proven: false) }, next: setPassword)
                    .transition(.trade)
            } else {
                WordsStep(phrase: $phrase, problem: problem, note: "The one for this wallet. Then you pick a new password.", step: (1, 2), isWorking: isWorking, back: leave, next: check)
                    .transition(.trade)
            }
        }
        .background(Theme.ground)
        .foregroundStyle(Theme.ink)
        .tint(Theme.ink)
        .preferredColorScheme(.light)
        .onChange(of: phrase) { problem = nil }
        .onChange(of: scenePhase) { if scenePhase == .background { if isWorking { wasLeft = true } else { leave() } } }
    }

    private func go(proven: Bool) {
        guard !isWorking else { return }
        withAnimation(Theme.fade) { isProven = proven }
    }

    private func leave() {
        guard !isWorking else { return }
        (phrase, password) = ("", "")
        dismiss()
    }

    private func check() {
        work { () async throws(WalletProblem) -> () -> Void in
            try await model.service.check(words: words)
            return { go(proven: true) }
        }
    }

    private func setPassword() {
        work { () async throws(WalletProblem) -> () -> Void in
            let new = password
            try await model.service.changePassword(to: new, proof: .words(words))
            // From here on only the new one works, whatever comes next. And whoever typed the words has them.
            passwordIsSet()
            Backup.note(isWritten: true)
            let isOpen: Bool
            do throws(WalletProblem) {
                try await model.service.unlock(.password(new))
                isOpen = true
            } catch { isOpen = false }
            return {
                leave()
                if isOpen { model.enter() }
            }
        }
    }

    private func work(_ step: @escaping () async throws(WalletProblem) -> () -> Void) {
        guard !isWorking else { return }
        (isWorking, problem) = (true, nil)
        Task {
            var next: () -> Void = {}
            do throws(WalletProblem) { next = try await step() } catch {
                problem = error
                // What went wrong shows on the page with the words.
                next = { go(proven: false) }
            }
            isWorking = false
            if wasLeft { leave() } else { next() }
        }
    }
}
