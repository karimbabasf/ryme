import SwiftUI

/// The agent's words: paragraphs, lists, headings, tables and code, in the app's own type. Loads nothing from outside.
struct WritingView: View {
    let writing: Writing

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(writing.blocks) { block in
                BlockView(block: block).padding(.top, block.gap)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct BlockView: View {
    let block: TextBlock

    var body: some View {
        switch block.look {
        case .words: BlockWords(block: block).talk()
        case .heading: BlockWords(block: block).geist(Talk.text + 2, .semibold).accessibilityAddTraits(.isHeader)
        case .item(let mark):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(mark)
                    .geist(Talk.text, isTabular: true)
                    .foregroundStyle(Theme.dim)
                    .frame(minWidth: 14, alignment: .leading)
                BlockWords(block: block).talk()
            }
            .accessibilityElement(children: .combine)
        case .code:
            // Drags sideways on its own. The page's swipe waits for it.
            ScrollView(.horizontal) { BlockWords(block: block, wraps: false).geistMono(Talk.small).padding(Talk.inset) }
                .scrollIndicators(.hidden)
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                .card()
                .accessibilityIdentifier("code")
        case .table(let rows): BlockTable(rows: rows)
        }
    }
}

/// The words of one piece. While they come in they fade one by one, and after that it is plain text again.
private struct BlockWords: View {
    let block: TextBlock
    var wraps = true
    @State private var clock = 0.0

    var body: some View {
        Group {
            if block.births.isEmpty {
                Text(block.words).textSelection(.enabled)
            } else {
                Text(block.words)
                    .textRenderer(WordFade(clock: clock, births: block.births))
                    .onAppear {
                        // One clock that runs at the speed of time, for as long as this piece is being written.
                        clock = block.age
                        withAnimation(.linear(duration: 3600)) { clock = block.age + 3600 }
                    }
            }
        }
        .transition(.identity)
        .fixedSize(horizontal: !wraps, vertical: true)
        .frame(maxWidth: wraps ? .infinity : nil, alignment: .leading)
    }
}

private struct BlockTable: View {
    let rows: [[AttributedString]]

    var body: some View {
        Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 10) {
            ForEach(rows.indices, id: \.self) { index in
                GridRow {
                    ForEach(rows[index].indices, id: \.self) { column in
                        Text(rows[index][column])
                            .geist(Talk.small, index == 0 ? .medium : .regular, isTabular: true)
                            .foregroundStyle(index == 0 ? Theme.dim : Theme.ink)
                            .frame(maxWidth: .infinity, alignment: column == 0 ? .leading : .trailing)
                            .lineLimit(2)
                            .minimumScaleFactor(0.8)
                    }
                }
                .transition(.opacity.animation(Theme.fade))
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
    }
}
