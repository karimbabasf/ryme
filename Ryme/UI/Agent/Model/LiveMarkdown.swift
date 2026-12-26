// The table and code fence reading is from AI Elements Swift 0.3 by Muesli-HQ (Apache License 2.0),
// github.com/Muesli-HQ/ai-elements-swift. Changed for Ryme: it reads text that is still being written, so a piece that
// can't change any more is taken off the front, and no raw sign ever shows. See Resources/Icon-Licenses.txt.
import Foundation

enum LiveMarkdown {
    enum Piece: Equatable, Sendable {
        case words(String), heading(String), item(mark: String, String), code(String), table([[String]]), space
    }

    /// Takes everything off the front that the next word can't change.
    static func close(_ text: inout String, isOver: Bool = false) -> [Piece] {
        var pieces: [Piece] = []
        while let piece = next(&text, isOver: isOver) { pieces.append(piece) }
        return pieces
    }

    /// What can be shown of a piece that is still being written. Nil while nobody can say what it will be.
    static func open(_ text: String) -> Piece? {
        var lines = text.components(separatedBy: "\n")
        guard let first = lines.first, !first.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        if let fence = openingFence(first) {
            lines.removeFirst()
            if let last = lines.last, isPartOfFence(last, fence.character) { lines.removeLast() }
            return lines.isEmpty ? nil : .code(lines.joined(separator: "\n"))
        }
        if first.contains("|") {
            let whole = Array(lines.dropLast())
            if whole.count > 1, let rows = table(whole).rows { return .table(rows) }
            if first.trimmingCharacters(in: .whitespaces).hasPrefix("|") { return nil }
        }
        // "#", "-", "1." and "``" are nothing to look at yet.
        guard first.wholeMatch(of: /\s*(#{1,6}|[-*+_~>]{1,3}|\d{1,3}[.)]|`{1,3})\s*/) == nil else { return nil }
        return read(first)
    }

    private static func next(_ text: inout String, isOver: Bool) -> Piece? {
        guard !text.isEmpty else { return nil }
        var lines = text.components(separatedBy: "\n")
        // The last one may still grow.
        let rest = isOver ? nil : lines.removeLast()
        guard let first = lines.first else { return nil }
        func take(_ count: Int) { text = (lines.dropFirst(count) + [rest].compactMap(\.self)).joined(separator: "\n") }

        if let fence = openingFence(first) {
            guard let end = lines.dropFirst().firstIndex(where: { closesFence($0, character: fence.character, length: fence.length) }) else {
                guard isOver else { return nil }
                take(lines.count)
                return .code(lines.dropFirst().joined(separator: "\n"))
            }
            take(end + 1)
            return .code(lines[1..<end].joined(separator: "\n"))
        }
        if first.contains("|") {
            // The first letter of the next line is enough to know that it is not one of a table.
            let next = rest?.first { $0 != " " }
            guard lines.count > 1 || isOver || next.map({ !"|:-".contains($0) }) == true else { return nil }
            let found = table(lines)
            if let rows = found.rows {
                let isPast = next.map { $0 != "|" && first.drop(while: \.isWhitespace).hasPrefix("|") } == true
                guard found.count < lines.count || isOver || isPast else { return nil }
                take(found.count)
                return .table(rows)
            }
        }
        take(1)
        return read(first)
    }

    private static func read(_ raw: String) -> Piece {
        let line = raw.trimmingCharacters(in: .whitespaces)
        if line.isEmpty || line.wholeMatch(of: /[-*_]{3,}/) != nil { return .space }
        // The end of the line stays as it is, so a space shows before the next word comes.
        let whole = String(raw.drop(while: \.isWhitespace))
        if let sign = whole.prefixMatch(of: /#{1,6}\s+/) { return .heading(String(whole[sign.range.upperBound...])) }
        if let sign = whole.prefixMatch(of: /([-*+]|\d{1,3}[.)])\s+/) {
            return .item(mark: sign.1.count == 1 ? "\u{2022}" : String(sign.1), String(whole[sign.range.upperBound...]))
        }
        if let sign = whole.prefixMatch(of: /(>\s*)+/) { return .words(String(whole[sign.range.upperBound...])) }
        return .words(whole)
    }

    /// The rows of the table these lines start with, and how many lines it takes.
    private static func table(_ lines: [String]) -> (rows: [[String]]?, count: Int) {
        guard lines.count > 1, let header = tableCells(lines[0]), let separators = tableCells(lines[1]), header.count == separators.count,
              separators.allSatisfy({ $0.wholeMatch(of: /:?-{3,}:?/) != nil }) else { return (nil, 0) }
        var rows = [header], count = 2
        while count < lines.count, lines[count].contains("|"), let cells = tableCells(lines[count]), cells.count == header.count {
            rows.append(cells)
            count += 1
        }
        return (rows, count)
    }

    // MARK: Inside a line

    /// Closes what is still open, so "**bold" is bold at once and no star is ever seen. Links become their words: an
    /// address that came out of a model is nothing to tap on in an app that holds money.
    static func mend(_ line: String) -> String {
        let letters = Array(line)
        var out: [Character] = [], open: [String] = [], index = 0
        while index < letters.count {
            let letter = letters[index]
            switch letter {
            case "\\" where index + 1 < letters.count:
                out += [letter, letters[index + 1]]
                index += 2
            case "`":
                let count = run(of: letter, in: letters, at: index), sign = String(repeating: "`", count: count)
                var end = index + count
                while end < letters.count, !(letters[end] == "`" && run(of: "`", in: letters, at: end) == count) { end += letters[end] == "`" ? run(of: "`", in: letters, at: end) : 1 }
                let inside = String(letters[min(index + count, letters.count)..<min(end, letters.count)])
                if end < letters.count { out += sign + inside + sign } else { out += closed(inside, with: sign) }
                index = min(end + count, letters.count)
            case "[",
                 "!" where letters[min(index + 1, letters.count - 1)] == "[":
                let start = letter == "[" ? index + 1 : index + 2
                guard let end = closing(letters, from: start) else {
                    index = start
                    continue
                }
                let inside = String(letters[start..<end])
                if end + 1 < letters.count, letters[end + 1] == "(" {
                    out += mend(inside)
                    index = (letters[end...].firstIndex(of: ")") ?? letters.count - 1) + 1
                } else {
                    out += "[" + mend(inside) + "]"
                    index = end + 1
                }
            case "*", "_", "~":
                let count = run(of: letter, in: letters, at: index), sign = String(repeating: letter, count: count)
                let before = out.last, after = index + count < letters.count ? letters[index + count] : nil
                index += count
                if letter == "~", count != 2 { out += sign; continue }
                if let last = open.last, last == sign, let before, !before.isWhitespace {
                    open.removeLast()
                    out += sign
                } else if let after, !after.isWhitespace, letter != "_" || before.map({ $0.isLetter || $0.isNumber }) != true {
                    open.append(sign)
                    out += sign
                } else if after != nil {
                    out += letter == "*" ? sign.map { "\\\($0)" }.joined() : sign
                }
            default:
                out.append(letter)
                index += 1
            }
        }
        var text = String(out)
        for sign in open.reversed() {
            if text.hasSuffix(sign) { text.removeLast(sign.count) } else { text = closed(text, with: sign, opens: false) }
        }
        return text
    }

    /// The sign goes before the spaces at the end, or it would not close anything.
    private static func closed(_ text: String, with sign: String, opens: Bool = true) -> String {
        let words = text.replacing(/\s+$/, with: "")
        guard !words.isEmpty else { return "" }
        return (opens ? sign : "") + words + sign + text.dropFirst(words.count)
    }

    private static func run(of letter: Character, in letters: [Character], at index: Int) -> Int { letters[index...].prefix { $0 == letter }.count }

    private static func closing(_ letters: [Character], from start: Int) -> Int? {
        var depth = 1
        for index in start..<letters.count {
            if letters[index] == "[" { depth += 1 } else if letters[index] == "]" { depth -= 1 }
            if depth == 0 { return index }
        }
        return nil
    }

    // MARK: Fences and tables

    private static func openingFence(_ line: String) -> (character: Character, length: Int)? {
        let text = line.trimmingCharacters(in: .whitespaces)
        guard let first = text.first, first == "`" || first == "~" else { return nil }
        let length = text.prefix(while: { $0 == first }).count
        guard length >= 3 else { return nil }
        return (first, length)
    }

    private static func closesFence(_ line: String, character: Character, length: Int) -> Bool {
        let text = line.trimmingCharacters(in: .whitespaces)
        let count = text.prefix(while: { $0 == character }).count
        return count >= length && text.dropFirst(count).trimmingCharacters(in: .whitespaces).isEmpty
    }

    private static func isPartOfFence(_ line: String, _ character: Character) -> Bool {
        let text = line.trimmingCharacters(in: .whitespaces)
        return text.allSatisfy { $0 == character }
    }

    private static func tableCells(_ line: String) -> [String]? {
        let text = line.trimmingCharacters(in: .whitespaces)
        let characters = Array(text)
        var cells: [String] = []; var cell = ""; var index = 0
        var inlineFence: Int?; var delimiters = 0
        while index < characters.count {
            let character = characters[index]
            if character == "\\", index + 1 < characters.count {
                let next = characters[index + 1]
                if next != "|" { cell.append("\\") }
                cell.append(next); index += 2; continue
            }
            if character == "`" {
                var count = 1
                while index + count < characters.count && characters[index + count] == "`" { count += 1 }
                if inlineFence == count { inlineFence = nil }
                else if inlineFence == nil { inlineFence = count }
                cell += String(repeating: "`", count: count); index += count; continue
            }
            if character == "|", inlineFence == nil {
                cells.append(cell.trimmingCharacters(in: .whitespaces)); cell = ""; delimiters += 1
            } else { cell.append(character) }
            index += 1
        }
        cells.append(cell.trimmingCharacters(in: .whitespaces))
        guard delimiters > 0 else { return nil }
        if text.hasPrefix("|"), cells.first == "" { cells.removeFirst() }
        if text.hasSuffix("|"), cells.last == "", cells.count > 1 { cells.removeLast() }
        return cells.isEmpty ? nil : cells
    }
}
