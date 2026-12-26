import SwiftUI

/// Where people write to when they are stuck.
enum Support {
    static let address = "help@rymewallet.com"

    /// What support needs to find a move at the swap service. In English, because we read it.
    static func note(_ references: [String]) -> String { references.map { "Reference: \($0)" }.joined(separator: "\n") }

    static func mail(_ references: [String] = []) -> URL {
        var link = URLComponents()
        (link.scheme, link.path) = ("mailto", address)
        link.queryItems = [URLQueryItem(name: "subject", value: "Ryme support")]
        // Room to write above it.
        if !references.isEmpty { link.queryItems?.append(URLQueryItem(name: "body", value: "\n\n\(note(references))")) }
        return link.url!
    }
}

/// Under money that is stuck. It opens a mail to us in their own mail app, with the reference in it. Where there is none, both are
/// copied, and the button says so.
struct SupportButton: View {
    let move: WalletActivity
    @State private var isCopied = false
    @Environment(\.openURL) private var openURL
    @Environment(\.isOnCard) private var isOnCard

    var body: some View {
        Button(action: write) {
            ButtonLabel(title: isCopied ? "Mail address and reference copied" : "Contact support", icon: isCopied ? .check : .mail, iconSize: 18)
        }
        .buttonStyle(isOnCard ? .inCard : .secondary)
        .accessibilityIdentifier("contact-support")
    }

    private func write() {
        let references = move.references
        openURL(Support.mail(references)) { opened in
            guard !opened else { return }
            UIPasteboard.general.string = ([Support.address] + (references.isEmpty ? [] : [Support.note(references)])).joined(separator: "\n")
            withAnimation(Theme.fade) { isCopied = true }
        }
    }
}
