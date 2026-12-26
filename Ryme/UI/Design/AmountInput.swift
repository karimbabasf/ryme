import SwiftUI

/// The number is the field: tap it and type.
struct AmountInput: View {
    let entry: AmountEntry
    let label: LocalizedStringResource
    var isWrong = false
    /// On a card in the chat: only as wide as the number, and narrower when the row is full.
    var isSmall = false
    @State private var text = ""

    var body: some View {
        if isSmall {
            // The number as text gives the field its width in the same pass, so it hugs what is typed and still gives way to the row.
            Text(verbatim: text.isEmpty ? "0" : text)
                .geist(smallSize, .semibold, isTabular: true)
                .lineLimit(1)
                .hidden()
                .overlay(alignment: .leading) { field }
                .frame(minHeight: 40)
        } else {
            // The height of the biggest size, so the card holds still when a longer number gets smaller.
            field.frame(minHeight: 52)
        }
    }

    private var field: some View {
        TextField("Amount", text: $text, prompt: Text(verbatim: "0").foregroundStyle(Theme.faint))
            .geist(isSmall ? smallSize : size, isSmall ? .semibold : .medium, isTabular: true)
            .foregroundStyle(isWrong ? Theme.down : Theme.ink)
            .keyboardType(.decimalPad)
            .lineLimit(1)
            .accessibilityLabel(Text(label))
            .accessibilityIdentifier("amount")
            .onChange(of: text) {
                entry.type(text)
                if text != entry.text { text = entry.text }
            }
            .onChange(of: entry.text, initial: true) { if text != entry.text { text = entry.text } }
            .animation(Theme.fade, value: isWrong)
            .onChange(of: entry.unread) { _, unread in if let unread { AccessibilityNotification.Announcement(unread.note).post() } }
    }

    /// One step under the chat's amount at a time, as the page does with its own.
    private var smallSize: Double {
        switch text.count {
        case ..<12: Talk.amount
        case ..<15: 17
        case ..<17: 15
        default: 13
        }
    }

    private var size: Double {
        switch text.count {
        case ..<9: 40
        case ..<12: 32
        default: 24
        }
    }
}
