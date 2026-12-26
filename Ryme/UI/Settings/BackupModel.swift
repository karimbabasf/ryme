import SwiftUI

/// Whether the seed phrase is on paper. Only somebody who found three of its words on that paper, or typed all of them, gets
/// a yes. It decides how hard it is to log out.
enum Backup {
    static let key = "wordsAreChecked"
    static func note(isWritten: Bool) { UserDefaults.standard.set(isWritten, forKey: key) }
}

/// Show the words, write them down, find three of them again. One thing on each page.
@MainActor
@Observable
final class BackupModel {
    enum Step: Equatable {
        case closed, words
        case ask(Int)
        /// The number of the word that was not found.
        case wrong(Int)
        case done
    }

    struct Question: Equatable {
        /// Counted from 1, as on the paper.
        let number: Int
        let answer: String
        let choices: [String]
    }

    private(set) var step = Step.closed
    private(set) var words: [String] = []
    private(set) var questions: [Question] = []
    /// Just tapped, and right.
    private(set) var found: String?

    var question: Question? { if case .ask(let index) = step { questions[index] } else { nil } }

    func show(_ words: [String]) {
        withAnimation(Theme.spring) {
            self.words = words
            step = .words
        }
    }

    func seeAgain() { withAnimation(Theme.spring) { step = .words } }

    func check() {
        questions = Self.questions(about: words)
        withAnimation(Theme.spring) { step = .ask(0) }
    }

    /// A wrong one ends it, with new questions after another look. Guessing all three is one chance in 64.
    func pick(_ word: String) async {
        guard let question, found == nil else { return }
        guard word == question.answer else {
            withAnimation(Theme.spring) { step = .wrong(question.number) }
            return
        }
        withAnimation(Theme.fade) { found = word }
        try? await Task.sleep(for: .milliseconds(450))
        // Left in the meantime.
        guard found == word, case .ask(let index) = step else { return }
        if index + 1 == questions.count { Backup.note(isWritten: true) }
        withAnimation(Theme.spring) {
            found = nil
            step = index + 1 < questions.count ? .ask(index + 1) : .done
        }
    }

    func close() { (step, words, questions, found) = (.closed, [], [], nil) }

    /// Three places in the order of the paper. The other choices are words from it too, so only the right place tells them apart.
    static func questions(about words: [String]) -> [Question] {
        words.indices.shuffled().prefix(3).sorted().map { index in
            let others = Set(words).subtracting([words[index]]).shuffled().prefix(3)
            return Question(number: index + 1, answer: words[index], choices: (others + [words[index]]).shuffled())
        }
    }
}
