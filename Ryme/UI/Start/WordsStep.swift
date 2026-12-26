import SwiftUI

/// Twelve places for a seed phrase. One field does the typing, so a whole one can be typed or pasted in one go.
struct WordsStep: View {
    @Binding var phrase: String
    /// What came back from further on.
    let problem: WalletProblem?
    let note: LocalizedStringResource
    let step: (Int, Int)?
    let isWorking: Bool
    let back: () -> Void
    let next: () -> Void
    @State private var entry: WordsEntry
    @FocusState private var isFocused: Bool

    init(
        phrase: Binding<String>, problem: WalletProblem?, note: LocalizedStringResource, step: (Int, Int)?, isWorking: Bool = false,
        back: @escaping () -> Void, next: @escaping () -> Void
    ) {
        _phrase = phrase
        (self.problem, self.note, self.step, self.isWorking) = (problem, note, step, isWorking)
        (self.back, self.next) = (back, next)
        _entry = State(initialValue: WordsEntry(phrase: phrase.wrappedValue, problem: problem))
    }

    private var trouble: WalletProblem? { entry.problem ?? problem }
    /// Only other words get past these. After anything else the same ones can go again.
    private var isWrong: Bool {
        if entry.isTooLong { return true }
        return switch trouble {
        case .unknownWord, .wordsDoNotMatch, .wordsOfAnother: true
        default: false
        }
    }
    private var isBad: Bool { trouble != nil || entry.isTooLong }
    private var hints: [String] {
        let found = WordList.finish(entry.typed)
        return found == [entry.typed] ? [] : found
    }

    var body: some View {
        StepPage(title: "Enter your seed phrase", note: note, step: step, back: back) {
            WordsBody(entry: entry, hints: hints, trouble: trouble, isBad: isBad, message: message, isFocused: $isFocused)
                .coveredWhenSeen(isEmpty: entry.phrase.isEmpty)
        } footer: {
            Button(action: goOn) { WorkingLabel(isWorking: isWorking, text: Text("Continue")) }
                .buttonStyle(.primary)
                .disabled(entry.left > 0 || isWrong || isWorking)
                .accessibilityIdentifier("words-continue")
        }
        .onChange(of: entry.phrase) { phrase = entry.phrase }
        .onAppear { isFocused = true }
        .sensoryFeedback(.selection, trigger: entry.active)
    }

    /// A word that is wrong is said here, and not after a password.
    private func goOn() {
        guard entry.isGood() else { return isFocused = true }
        phrase = entry.phrase
        next()
    }

    private var message: String {
        if entry.isTooLong { return String(localized: "A Ryme seed phrase has 12 words, and this has more. It may be from another app.") }
        return switch trouble {
        case let trouble?: trouble.reason
        case nil where entry.missing > 0: String(localized: "\(entry.missing) words to go")
        case nil: entry.wasPasted ? String(localized: "Your whole seed phrase is in, and your clipboard is clear.") : String(localized: "Your whole seed phrase is in.")
        }
    }
}

/// What is wrong or how many are left with the way to paste, the places, and under them the words it could be.
private struct WordsBody: View {
    private enum Part { static let message = "message", hints = "hints" }

    let entry: WordsEntry
    let hints: [String]
    let trouble: WalletProblem?
    let isBad: Bool
    let message: String
    @FocusState.Binding var isFocused: Bool
    @Environment(\.reveal) private var reveal
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            // On top, where neither the button nor the keyboard covers it.
            HStack(spacing: 12) {
                Text(message)
                    .geist(15, isBad ? .medium : .regular)
                    .foregroundStyle(isBad ? Theme.down : Theme.dim)
                    .fixedSize(horizontal: false, vertical: true)
                    .contentTransition(.opacity)
                    .animation(Theme.fade, value: isBad)
                    .accessibilityIdentifier("phrase-note")
                Spacer(minLength: 0)
                if entry.phrase.isEmpty || isBad { paste }
            }
            .frame(minHeight: 34)
            .id(Part.message)
            grid
            under
                .frame(minHeight: 40)
                .id(Part.hints)
        }
        .onChange(of: entry.active) { show() }
        .onChange(of: message) {
            show()
            if isBad { AccessibilityNotification.Announcement(message).post() }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in show() }
    }

    /// The word being typed, and what goes with it, is never behind the keyboard. Before the first letter the page stays where it
    /// says which phrase it wants.
    private func show() {
        guard isBad || !entry.phrase.isEmpty else { return }
        withAnimation(Theme.spring) { reveal(typeSize.isAccessibilitySize ? "word-\(entry.active)" : isBad ? Part.message : Part.hints) }
    }

    /// Apple's own, so the phone doesn't ask, and nothing is read before the tap.
    private var paste: some View {
        PasteButton(payloadType: String.self) { found in
            guard let text = found.first else { return }
            Task { @MainActor in entry.paste(text) }
        }
        .labelStyle(.titleAndIcon)
        .buttonBorderShape(.capsule)
        .controlSize(.small)
        .tint(Theme.ink)
    }

    private var under: some View {
        HStack(spacing: 8) {
            ForEach(hints, id: \.self) { word in
                Button { entry.take(word) } label: {
                    Text(word)
                        .geist(15, .medium)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 40)
                        .background(Theme.panel, in: .rect(cornerRadius: Theme.innerRadius))
                }
                .buttonStyle(PressStyle())
                .accessibilityIdentifier("hint-\(word)")
            }
        }
    }

    private var grid: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 8) {
            ForEach(0..<WordsEntry.count, id: \.self) { index in
                Button {
                    entry.open(index)
                    isFocused = true
                } label: { cell(index) }
                    .buttonStyle(PressStyle())
                    .id("word-\(index)")
                    .accessibilityLabel("Word \(index + 1)")
                    .accessibilityValue(entry.words[index])
                    .accessibilityIdentifier("word-\(index + 1)")
            }
        }
        .background {
            TextField("Your seed phrase", text: Bindable(entry).draft)
                .keyboardType(.asciiCapable)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.next)
                .focused($isFocused)
                .foregroundStyle(.clear)
                .tint(.clear)
                .opacity(0.02)
                .accessibilityIdentifier("phrase")
                .onSubmit {
                    entry.read(entry.draft + " ")
                    isFocused = true
                }
                .onChange(of: entry.draft) { _, new in entry.read(new) }
        }
    }

    /// A word nobody uses, once its owner is done with it. While it is typed it can still become one.
    private func isStrange(_ index: Int, isActive: Bool) -> Bool {
        let word = entry.words[index].lowercased()
        if case .unknownWord(let odd) = trouble, word == odd.lowercased() { return true }
        return !isActive && !word.isEmpty && !WordList.has(word)
    }

    private func cell(_ index: Int) -> some View {
        let isActive = index == entry.active && isFocused
        return HStack(spacing: 6) {
            Text(index + 1, format: .number)
                .geist(13)
                .foregroundStyle(Theme.dim)
            Text(entry.words[index])
                .geist(17, .medium)
                .foregroundStyle(isStrange(index, isActive: isActive) ? Theme.down : Theme.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            if isActive { Caret() }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 48)
        .background(Theme.panel, in: .rect(cornerRadius: 14))
        .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.ink, lineWidth: 2).opacity(isActive ? 1 : 0) }
        .animation(Theme.fade, value: isActive)
    }
}

private struct Caret: View {
    @State private var isOn = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        RoundedRectangle(cornerRadius: 1)
            .fill(Theme.ink)
            .frame(width: 2, height: 20)
            .opacity(isOn ? 1 : 0)
            .accessibilityHidden(true)
            .task {
                while !reduceMotion, (try? await Task.sleep(for: .milliseconds(530))) != nil { isOn.toggle() }
            }
    }
}
