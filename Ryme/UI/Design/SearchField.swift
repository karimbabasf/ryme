import SwiftUI

/// The one search field: coins, chats and activity.
struct SearchField: View {
    @Binding var text: String
    let prompt: LocalizedStringResource
    /// White on a grey page, grey on a white one.
    var fill = Theme.panel
    var id = "search"
    /// Off where something beside it clears the words already.
    var clears = true

    var body: some View {
        HStack(spacing: 10) {
            Icon(.search, size: 18)
                .foregroundStyle(Theme.dim)
            TextField("Search", text: $text, prompt: Text(prompt).foregroundStyle(Theme.dim))
                .geist(17)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .accessibilityIdentifier(id)
            if clears, !text.isEmpty {
                CircleButton(title: "Clear the search", icon: .close, fill: .clear, size: 32) { text = "" }
            }
        }
        .padding(.horizontal, Theme.inset)
        .frame(minHeight: 48)
        .background(fill, in: .rect(cornerRadius: Theme.buttonRadius))
    }
}

/// A few words next to each other, one of them picked. The white under it travels to the next.
struct Segments<Option: Hashable>: View {
    let options: [Option]
    @Binding var picked: Option
    /// The gap around the white one.
    var inset = EdgeInsets(top: 6, leading: 10, bottom: 6, trailing: 10)
    var spoken: (Option) -> LocalizedStringResource
    var id: (Option) -> String
    let label: (Option) -> Text
    @Namespace private var space

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.self) { option in
                Button { withAnimation(Theme.spring) { picked = option } } label: {
                    label(option)
                        .geist(15, option == picked ? .medium : .regular)
                        .foregroundStyle(option == picked ? Theme.ink : Theme.dim)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background {
                            if option == picked {
                                RoundedRectangle(cornerRadius: 10)
                                    .fill(Theme.top)
                                    .padding(inset)
                                    .matchedGeometryEffect(id: "picked", in: space)
                            }
                        }
                        .contentShape(.rect)
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel(Text(spoken(option)))
                .accessibilityAddTraits(option == picked ? .isSelected : [])
                .accessibilityIdentifier(id(option))
            }
        }
        .sensoryFeedback(.selection, trigger: picked)
    }
}
