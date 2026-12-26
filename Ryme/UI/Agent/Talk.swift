import SwiftUI

/// The chat has a scale of its own, one step under the other pages, because a chat is read and not tapped through.
enum Talk {
    /// 16 on a line of 22.
    static let text = isLarger ? 17.0 : 16.0, line = isLarger ? 23.0 : 22.0
    static let small = 14.0, caption = 13.0, amount = 20.0
    /// A coin, in a card and in a list.
    static let logo = 32.0
    static let inset = 14.0, button = 44.0
    /// Between a question and its answer, and between an answer and what is asked next.
    static let gap = 20.0

    /// What has to come between two lines, over what the typeface takes by itself.
    static let spacing = max(0, line - (UIFont(name: Geist.Weight.regular.rawValue, size: text).map { Double($0.lineHeight) } ?? line))

    /// To put 17 on 23 beside it on a phone.
    private static let isLarger: Bool = {
        #if DEBUG
        CommandLine.arguments.contains("-chat-17")
        #else
        false
        #endif
    }()
}

extension View {
    func talk(_ weight: Geist.Weight = .regular) -> some View { geist(Talk.text, weight).lineSpacing(Talk.spacing) }
}
