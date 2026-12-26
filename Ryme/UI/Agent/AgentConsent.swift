import SwiftUI

/// Asked once, before the first word leaves the phone: what goes out, to whom, and who can't read it on the way. It says
/// nothing that can't be held, so not that nobody could ever read it: the model has to. Settings takes the yes back. The yes itself
/// is `AgentAgree`, where the message field will be.
struct AgentConsent: View {
    /// The same words on the card, in Settings and, longer, in the terms.
    static let summary: LocalizedStringResource = "Your messages, balances, recent moves and what it remembers go to an AI model run by NEAR AI. They are encrypted on this phone, and Ryme's server can't read them."

    private let lines: [(icon: Icon.Name, title: LocalizedStringResource, text: LocalizedStringResource)] = [
        (.up, "What it gets", "Your messages, your balances, your recent moves, and what you ask it to remember."),
        (.bot, "Who answers", "An AI model run by NEAR AI."),
        (.lock, "On the way", "Encrypted on this phone. Ryme's server passes it on and can't read it."),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Before you start")
                .geist(18, .semibold)
                .accessibilityAddTraits(.isHeader)
            ForEach(lines.indices, id: \.self) { index in
                HStack(alignment: .top, spacing: 12) {
                    Icon(lines[index].icon, size: 16)
                        .frame(width: 32, height: 32)
                        .background(Theme.top, in: .circle)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(lines[index].title).geist(Talk.text, .medium)
                        Text(lines[index].text)
                            .geist(15)
                            .foregroundStyle(Theme.dim)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            Text("You can turn it off in Settings at any time.")
                .geist(Talk.small)
                .foregroundStyle(Theme.dim)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
        }
        .padding(Theme.inset)
        .card()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("agent-consent")
    }
}

/// Under the card and never behind the edge, on the smallest phone too.
struct AgentAgree: View {
    let agree: () -> Void

    var body: some View {
        Button("Agree and start", action: agree)
            .buttonStyle(FlatButtonStyle(height: Composer.height, size: Talk.text))
            .accessibilityIdentifier("agent-agree")
    }
}
