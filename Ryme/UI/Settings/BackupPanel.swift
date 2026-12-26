import SwiftUI

struct BackupPanel: View {
    let backup: BackupModel
    @AppStorage(Backup.key) private var isWritten = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack(alignment: .top) {
            switch backup.step {
            case .closed where PhoneUpdate.isNeeded:
                BackupNote(
                    title: "Update your iPhone first",
                    text: "You can use your wallet as always. Your seed phrase shows after an update from Apple that closes security holes: open Settings, General, Software Update."
                ) {
                    Icon(.key, size: 34).frame(width: 88, height: 88).background(Theme.panel, in: .circle)
                }
                .padding(.top, 90)
                .accessibilityIdentifier("update-first")
            case .closed: closed.transition(.trade)
            case .words: words.transition(.trade)
            case .ask:
                if let question = backup.question {
                    CheckQuestion(backup: backup, question: question)
                        .id(question.number)
                        .transition(.trade)
                }
            case .wrong(let number):
                BackupNote(title: "That's not word \(number)", text: "Look at your seed phrase again and fix your paper. Then we ask once more.") {
                    Icon(.returned, size: 32).frame(width: 88, height: 88).background(Theme.panel, in: .circle)
                }
                .padding(.top, 90)
                .accessibilityIdentifier("backup-wrong")
                .transition(.trade)
            case .done:
                BackupNote(title: "You're backed up", text: "Keep the paper where only you can find it.") { OutcomeGlyph(status: .done) }
                    .padding(.top, 90)
                    .accessibilityIdentifier("backup-done")
                    .transition(.trade)
            }
        }
        .frame(maxWidth: .infinity)
        // Whoever comes back asks for them again. The phone may be in other hands by then.
        .onChange(of: scenePhase) { if scenePhase == .background, backup.step != .done { backup.close() } }
        .sensoryFeedback(trigger: backup.step) { _, step in
            switch step {
            case .wrong: .error
            case .done: .success
            default: nil
            }
        }
        .sensoryFeedback(.selection, trigger: backup.found) { _, now in now != nil }
    }

    private var closed: some View {
        VStack(spacing: 20) {
            BackupNote(
                title: isWritten ? "Your seed phrase is on paper" : "Back up your seed phrase",
                text: isWritten ? "Look at it again any time." : "If you lose this phone, it brings your money back. All you need is a pen and paper."
            ) {
                Icon(isWritten ? .check : .key, size: 34).frame(width: 88, height: 88).background(Theme.accent, in: .circle)
            }
            .padding(.top, 90)
            GoodToKnow()
        }
    }

    private var words: some View {
        VStack(spacing: 14) {
            Text("Write the words on paper, in this order. Anyone who sees them can take your money.")
                .geist(17)
                .foregroundStyle(Theme.dim)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            WordGrid(words: backup.words)
                .coveredWhenSeen()
            Text("Paper, not a photo or a note on your phone. Those get copied to other places.")
                .geist(15)
                .foregroundStyle(Theme.dim)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// The one button of each step.
struct BackupFooter: View {
    let backup: BackupModel
    let model: WalletModel
    let leave: () -> Void
    @AppStorage(Backup.key) private var isWritten = false

    var body: some View {
        Group {
            switch backup.step {
            case .closed where PhoneUpdate.isNeeded: EmptyView()
            case .closed:
                ApproveBar(title: String(localized: "Show seed phrase"), safe: "Your seed phrase is still hidden.", id: "show-words", takesPassword: model.service.lacksFace && !Biometrics.isSetUp, verb: "Show it", approve: open)
            case .ask: EmptyView()
            case .words, .wrong, .done: next
            }
        }
        .buttonStyle(.primary)
        .transition(.trade)
    }

    /// One button whose words change, so it stays yellow while they do.
    private var next: some View {
        let (title, id, action): (LocalizedStringResource, String, () -> Void) = switch backup.step {
        case .words where isWritten: ("Done", "words-seen", leave)
        case .words: ("I wrote it down", "words-written", backup.check)
        case .wrong: ("See the seed phrase again", "words-again", backup.seeAgain)
        default: ("Done", "backup-leave", leave)
        }
        return Button(action: action) { Text(title).id(id).transition(.trade) }
            .accessibilityIdentifier(id)
    }

    private func open(_ approval: WalletApproval) async -> WalletProblem? {
        do throws(WalletProblem) {
            let words = try await model.service.backupWords(approval)
            // Put away right after the face: nothing opens behind its owner's back.
            if UIApplication.shared.applicationState != .background { backup.show(words) }
            return nil
        } catch {
            return error
        }
    }
}

/// A picture, a line and what to do: the same shape as how a move went.
private struct BackupNote<Picture: View>: View {
    let title: LocalizedStringResource
    let text: LocalizedStringResource
    @ViewBuilder let picture: Picture

    var body: some View {
        VStack(spacing: 20) {
            picture
                .accessibilityHidden(true)
            VStack(spacing: 10) {
                Text(title)
                    .geist(32, .semibold)
                    .accessibilityAddTraits(.isHeader)
                Text(text)
                    .geist(17)
                    .foregroundStyle(Theme.dim)
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// Everything that can wait, behind one line.
private struct GoodToKnow: View {
    @State private var isOpen = false

    private let lines: [LocalizedStringResource] = [
        "Nobody from Ryme will ever ask for it. If somebody does, it's a scam.",
        "Lose the phone and the paper, and the money is gone. Nobody can reset it.",
    ]

    var body: some View {
        Folding(isOpen: $isOpen, closed: Theme.ground, id: "good-to-know") {
            HStack(spacing: 6) {
                Text("Good to know")
                    .geist(15, .medium)
                Chevron(isOpen: isOpen, size: 16)
            }
            .foregroundStyle(isOpen ? Theme.ink : Theme.dim)
            .frame(maxWidth: .infinity, minHeight: 44)
        } content: {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(lines.indices, id: \.self) { Text(lines[$0]) }
            }
            .geist(15)
            .foregroundStyle(Theme.dim)
            .fixedSize(horizontal: false, vertical: true)
            .padding([.horizontal, .bottom], Theme.inset)
        }
    }
}

/// "What is word 4?" and four words to tap. Nothing to type.
private struct CheckQuestion: View {
    let backup: BackupModel
    let question: BackupModel.Question

    /// Of this question, not of the step: that moves on while this one is still leaving.
    private var index: Int { backup.questions.firstIndex(of: question) ?? 0 }

    var body: some View {
        VStack(spacing: 28) {
            VStack(spacing: 10) {
                Text("What is word \(question.number)?")
                    .geist(32, .semibold)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("question")
                Text("Look at your paper. \(index + 1) of \(backup.questions.count)")
                    .geist(17)
                    .foregroundStyle(Theme.dim)
            }
            .multilineTextAlignment(.center)
            VStack(spacing: 10) {
                ForEach(question.choices, id: \.self) { word in
                    let isRight = backup.found == word
                    Button { Task { await backup.pick(word) } } label: {
                        HStack(spacing: 8) {
                            Text(word)
                            if isRight { Icon(.check, size: 20).transition(.sign) }
                        }
                    }
                    .buttonStyle(FlatButtonStyle(fill: isRight ? Theme.accent : Theme.panel, held: Theme.pressed, height: 60, weight: .medium))
                    .accessibilityIdentifier("pick-\(word)")
                }
            }
            .coveredWhenSeen()
        }
        // In the middle of the page, a touch higher, where the eye puts the middle.
        .containerRelativeFrame(.vertical) { height, _ in height * 0.9 }
    }
}

/// Two across, read like a page.
private struct WordGrid: View {
    let words: [String]
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let column = GridItem(.flexible(), spacing: 8, alignment: .leading)
        LazyVGrid(columns: typeSize.isAccessibilitySize ? [column] : [column, column], spacing: 0) {
            ForEach(Array(words.enumerated()), id: \.offset) { offset, word in
                HStack(spacing: 12) {
                    Text(offset + 1, format: .number)
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                        .frame(minWidth: 20, alignment: .leading)
                    Text(word)
                        .geist(17, .medium)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 10)
        .card()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("words")
    }
}
