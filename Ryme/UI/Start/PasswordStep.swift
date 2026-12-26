import SwiftUI

/// Typed twice, because nobody can look it up later.
struct PasswordStep: View {
    @Binding var password: String
    var title: LocalizedStringResource = "Create a password"
    var isWorking = false
    let step: (Int, Int)
    let back: () -> Void
    let next: () -> Void
    @State private var again = ""
    @FocusState private var isFirst: Bool
    @FocusState private var isSecond: Bool

    private var problem: PasswordRule.Problem? { PasswordRule.problem(password) }
    private var isLong: Bool { problem == nil }
    private var isMatched: Bool { isLong && again == password }

    var body: some View {
        StepPage(title: title, note: "You'll use it when \(Biometrics.name) doesn't work. Only \(Biometrics.name) or your seed phrase can change it.", step: step, back: back) {
            PasswordStepBody(note: note, isAgain: isSecond) {
                PasswordField(title: "Password", text: $password, isFocused: $isFirst, isNew: true) { if isLong { isSecond = true } }
                PasswordField(title: "Type it again", text: $again, isFocused: $isSecond, isNew: true, isMatched: isMatched, id: "password-again", submit: submit)
                HStack(spacing: 6) {
                    if isMatched { Icon(.checked, size: 16).transition(.sign) }
                    Text(note)
                        .geist(15)
                        .fixedSize(horizontal: false, vertical: true)
                        .contentTransition(.opacity)
                }
                .foregroundStyle(isMatched ? Theme.up : isWrong || problem == .easy ? Theme.down : Theme.dim)
                .padding(.top, 6)
                .animation(Theme.fade, value: note)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("password-note")
                .id("note")
            }
        } footer: {
            Button(action: submit) { WorkingLabel(isWorking: isWorking, text: Text("Continue")) }
                .buttonStyle(.primary)
                .disabled(!isMatched || isWorking)
                .accessibilityIdentifier("continue")
        }
        .onAppear { isFirst = true }
    }

    /// Only once the second one can no longer turn into the first.
    private var isWrong: Bool { isLong && !again.isEmpty && !password.hasPrefix(again) }

    private var note: String {
        if isMatched { return String(localized: "They match") }
        if isWrong { return String(localized: "These two are not the same.") }
        return switch problem {
        case .short: String(localized: "At least \(PasswordRule.least) characters. Three or four words that don't belong together work well.")
        case .easy: String(localized: "That one is too easy to guess. Try three or four words that don't belong together.")
        case nil: String(localized: "Now type it once more.")
        }
    }

    private func submit() {
        guard isMatched else { return }
        isFirst = false
        isSecond = false
        next()
    }
}

/// The two fields and the line under them, which says why Continue is off. On a small phone the page moves until it is over the keyboard.
private struct PasswordStepBody<Content: View>: View {
    let note: String
    let isAgain: Bool
    @ViewBuilder let content: Content
    @Environment(\.reveal) private var reveal

    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .onChange(of: note, show)
            .onChange(of: isAgain, show)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in show() }
    }

    private func show() { withAnimation(Theme.spring) { reveal("note") } }
}
