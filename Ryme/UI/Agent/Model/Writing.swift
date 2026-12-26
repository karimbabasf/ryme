import SwiftUI

/// The words between two cards, as pieces. A word touches the last piece only. The ones before it never change again.
@MainActor
@Observable
final class Writing: Identifiable {
    nonisolated let id = UUID()
    private(set) var blocks: [TextBlock] = []
    /// As it was written, for the clipboard and the search.
    @ObservationIgnored private(set) var source = ""
    @ObservationIgnored private var tail = ""
    @ObservationIgnored private var open: TextBlock?
    @ObservationIgnored private var gap = 0.0

    init() {}

    /// Words that are complete already, with no fade.
    init(_ text: String) {
        source = text
        tail = text
        settle(isOver: true, fades: false)
    }

    func write(_ words: String, fades: Bool) {
        source += words
        tail += words
        settle(isOver: false, fades: fades)
        guard let piece = LiveMarkdown.open(tail) else { return }
        show(piece, fades: fades)
    }

    func finish() { settle(isOver: true, fades: false) }

    private func settle(isOver: Bool, fades: Bool) {
        for piece in LiveMarkdown.close(&tail, isOver: isOver) {
            if piece == .space {
                gap = Self.paragraph
                continue
            }
            show(piece, fades: fades)
            open = nil
        }
    }

    private static let paragraph = 12.0

    private func show(_ piece: LiveMarkdown.Piece, fades: Bool) {
        if let open { return open.show(piece, fades: fades) }
        let above = blocks.isEmpty ? 0 : max(gap, piece.gap(after: blocks.last))
        let block = TextBlock(id: blocks.count, gap: above)
        block.show(piece, fades: fades)
        (open, gap) = (block, 0)
        blocks.append(block)
    }
}

private extension LiveMarkdown.Piece {
    @MainActor func gap(after last: TextBlock?) -> Double {
        switch self {
        case .heading: 18
        case .item: if case .item = last?.look { 6 } else { 8 }
        case .code, .table: 10
        case .words, .space: if case .heading = last?.look { 4 } else { 8 }
        }
    }
}

/// A paragraph, a line of a list, a table or a piece of code.
@MainActor
@Observable
final class TextBlock: Identifiable {
    enum Look: Equatable { case words, heading, item(String), code, table([[AttributedString]]) }

    nonisolated let id: Int
    /// The space over it.
    let gap: Double
    private(set) var look = Look.words
    private(set) var words = AttributedString()
    /// Empty once every word has come in. Then it is plain text again.
    private(set) var births: [WordFade.Birth] = []
    @ObservationIgnored private let start = ContinuousClock.now
    @ObservationIgnored private var length = 0
    @ObservationIgnored private var shown: LiveMarkdown.Piece?
    @ObservationIgnored private var settling: Task<Void, Never>?

    init(id: Int, gap: Double) { (self.id, self.gap) = (id, gap) }

    /// How long it has been here, which is the clock its words fade by.
    var age: Double { (ContinuousClock.now - start) / .seconds(1) }

    fileprivate func show(_ piece: LiveMarkdown.Piece, fades: Bool) {
        guard piece != shown else { return }
        shown = piece
        switch piece {
        case .words(let line): set(.words, Inline.read(line), fades)
        case .heading(let line): set(.heading, Inline.read(line, size: Talk.text + 2, weight: .semibold), fades)
        case .item(let mark, let line): set(.item(mark), Inline.read(line), fades)
        case .code(let lines): set(.code, AttributedString(lines), fades)
        case .table(let rows): set(.table(rows.enumerated().map { index, cells in cells.map { Inline.read($0, size: Talk.small, weight: index == 0 ? .medium : .regular) } }), AttributedString(), false)
        case .space: break
        }
    }

    private func set(_ look: Look, _ words: AttributedString, _ fades: Bool) {
        if self.look != look { self.look = look }
        self.words = words
        let now = words.unicodeScalars.reduce(0) { $0 + $1.utf16.count }
        defer { length = now }
        guard fades, now > length else {
            if !fades { settle() }
            return
        }
        let age = age
        // Only the young ones are drawn one by one.
        births = births.filter { $0.at + WordFade.length > age } + [WordFade.Birth(start: length, at: age)]
        // Plain text again as soon as no word follows, or it would be drawn again with every frame for nothing.
        settling?.cancel()
        settling = Task {
            guard (try? await Task.sleep(for: .seconds(WordFade.length + 0.05))) != nil else { return }
            settle()
        }
    }

    private func settle() {
        settling?.cancel()
        if !births.isEmpty { births = [] }
    }
}

/// Bold and code inside a line, in the weights the app has. Nothing in it can be tapped, and nothing is loaded.
@MainActor
enum Inline {
    static func read(_ line: String, size: Double = Talk.text, weight: Geist.Weight = .regular) -> AttributedString {
        let mended = LiveMarkdown.mend(line)
        guard var words = try? AttributedString(markdown: mended, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else { return AttributedString(line) }
        for run in words.runs {
            if run.link != nil { words[run.range].link = nil }
            guard let intent = run.inlinePresentationIntent else { continue }
            // The bundled weights by name, because a bold made up from the regular one looks smeared. Geist has no italic.
            if intent.contains(.stronglyEmphasized) { words[run.range].font = .custom(Geist.Weight.semibold.rawValue, size: size, relativeTo: .body) }
            if intent.contains(.emphasized), !intent.contains(.stronglyEmphasized) { words[run.range].font = .custom(weight.bolder.rawValue, size: size, relativeTo: .body) }
            if intent.contains(.code) { words[run.range].font = .custom("GeistMono-Regular", size: size - 1, relativeTo: .body) }
            words[run.range].inlinePresentationIntent = intent.intersection(.strikethrough)
        }
        return words
    }
}
