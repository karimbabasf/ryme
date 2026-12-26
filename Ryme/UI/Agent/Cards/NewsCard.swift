import SwiftUI

/// Three headlines. One opens to what it says, and from there to the page it is from.
struct NewsCard: View {
    let items: [NewsItem]
    @State private var open: NewsItem.ID?
    @Environment(\.openURL) private var openURL

    var body: some View {
        CardBox(spacing: 4) {
            if items.isEmpty { CardNote(text: String(localized: "No news about this right now.")).accessibilityIdentifier("news-none") }
            ForEach(items.prefix(3)) { item in
                VStack(alignment: .leading, spacing: 6) {
                    Button { withAnimation(Theme.spring ?? Theme.fade) { open = open == item.id ? nil : item.id } } label: {
                        HStack(alignment: .top, spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.title)
                                    .talk(.medium)
                                    .multilineTextAlignment(.leading)
                                    .lineLimit(open == item.id ? nil : 2)
                                    .fixedSize(horizontal: false, vertical: true)
                                Text("\(item.source), \(item.date.formatted(.relative(presentation: .named)))")
                                    .geist(Talk.caption)
                                    .foregroundStyle(Theme.dim)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            Icon(.chevron, size: 16)
                                .foregroundStyle(Theme.dim)
                                .rotationEffect(.degrees(open == item.id ? 180 : 0))
                                .padding(.top, 3)
                        }
                        .padding(.vertical, 6)
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                    }
                    .buttonStyle(PressStyle(scale: 0.98))
                    .accessibilityValue(open == item.id ? "Open" : "Closed")
                    .accessibilityIdentifier("news-item")
                    if open == item.id {
                        VStack(alignment: .leading, spacing: 10) {
                            if let summary = item.summary { CardNote(text: summary) }
                            if item.page.scheme == "https" {
                                Button { openURL(item.page) } label: { ButtonLabel(title: "Read it on \(item.source)", icon: .send, iconSize: 16) }
                                    .buttonStyle(.inCard)
                                    .accessibilityIdentifier("news-open")
                            }
                        }
                        .padding(.bottom, 6)
                        .transition(.opacity)
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("news-card")
    }
}
