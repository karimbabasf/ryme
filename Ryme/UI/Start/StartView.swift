import SwiftUI

/// Create: how it works, a password, three things to know. Restore has the seed phrase in place of the first.
struct StartView: View {
    private enum Step: Int {
        case welcome, update, how, words, password, risks
    }

    let model: WalletModel
    @State private var step = Step.welcome
    @State private var isRestoring = false
    @State private var phrase = ""
    @State private var password = ""
    @State private var problem: WalletProblem?
    @State private var isWorking = false
    @State private var isForward = true
    /// The app was left while a wallet was being brought back. If that fails, nothing of the phrase stays.
    @State private var wasLeft = false
    /// Goes up when the typed words are forgotten, so that the page with their places begins anew.
    @State private var round = 0
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            switch step {
            case .welcome:
                WelcomeStep(model: model, isKeyBehind: model.service.isKeyBehind, create: { begin(restoring: false) }, restore: { begin(restoring: true) })
                    .transition(.trade)
            case .update:
                UpdateFirst { go(.welcome) }
                    .transition(slide)
            case .how:
                HowItWorksStep(back: { go(.welcome) }, next: { go(.password) })
                    .transition(slide)
            case .words:
                WordsStep(phrase: $phrase, problem: problem, note: "The one from Ryme. One from another app opens an empty wallet here.", step: (1, 3),
                          back: { go(.welcome) }, next: { go(.password) })
                    .id(round)
                    .transition(slide)
            case .password:
                PasswordStep(password: $password, step: (2, 3), back: { go(isRestoring ? .words : .how) }, next: { go(.risks) })
                    .transition(slide)
            case .risks:
                RisksStep(step: (3, 3), isRestoring: isRestoring, isWorking: isWorking, problem: problem,
                          countsPoints: model.points.isOpen, back: { go(.password) }, agree: finish)
                    .transition(slide)
            }
        }
        .onChange(of: phrase) { problem = nil }
        .onChange(of: scenePhase) { if scenePhase == .background, isRestoring { if isWorking { wasLeft = true } else { forget() } } }
    }

    private var slide: AnyTransition {
        reduceMotion ? .trade : .trade.combined(with: .offset(x: isForward ? 36 : -36))
    }

    private func begin(restoring: Bool) {
        isRestoring = restoring
        go(PhoneUpdate.isNeeded ? .update : restoring ? .words : .how)
    }

    /// A phrase that was typed does not wait on the phone for whoever opens the app next.
    private func forget() {
        (phrase, password, wasLeft) = ("", "", false)
        round += 1
        if step == .password || step == .risks { go(.words) }
    }

    private func go(_ next: Step) {
        isForward = next.rawValue > step.rawValue
        withAnimation(Theme.spring) { step = next }
    }

    private func finish() {
        isWorking = true
        problem = nil
        Task {
            do throws(WalletProblem) {
                // Said first: if the app dies in between, a new wallet must not look backed up.
                Backup.note(isWritten: false)
                if isRestoring {
                    let words = phrase.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
                    try await model.service.restore(words: words, password: password)
                } else {
                    try await model.service.create(password: password)
                }
                // Whoever typed the words has them.
                Backup.note(isWritten: isRestoring)
                phrase = ""
                password = ""
                // "I understand" was the yes. To a server that isn't there yet it would be a yes to nothing.
                model.points.turn(on: model.points.isOpen)
                model.guide.isDue = true
                model.enter()
            } catch {
                problem = error
                switch error {
                case .unknownWord, .wordsDoNotMatch: go(.words)
                default: break
                }
                if wasLeft { forget() }
            }
            wasLeft = false
            isWorking = false
        }
    }
}
