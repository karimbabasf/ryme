import SwiftUI

/// Three short lines, before anybody is asked for anything.
struct HowItWorksStep: View {
    let back: () -> Void
    let next: () -> Void

    private let lines: [(Icon.Name, LocalizedStringResource, LocalizedStringResource)] = [
        (.lock, "Only you can open it", "No account and no email. Your key stays on this phone."),
        (.receive, "Add money in a tap", "Get your address and send coins to it from anywhere."),
        (.swap, "Swap any coin", "Turn one coin into another, right in the list."),
    ]

    var body: some View {
        StepPage(title: "Your money, on your phone", step: (1, 3), back: back) {
            VStack(alignment: .leading, spacing: 22) {
                ForEach(lines.indices, id: \.self) { index in
                    HStack(alignment: .top, spacing: 16) {
                        Icon(lines[index].0, size: 22)
                            .frame(width: 48, height: 48)
                            .background(Theme.accent, in: .rect(cornerRadius: 16))
                        VStack(alignment: .leading, spacing: 4) {
                            Text(lines[index].1)
                                .geist(17, .medium)
                            Text(lines[index].2)
                                .geist(17)
                                .foregroundStyle(Theme.dim)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.top, 2)
                    }
                    .accessibilityElement(children: .combine)
                    .modifier(Enters(order: index))
                }
            }
        } footer: {
            Button("Continue", action: next)
                .buttonStyle(.primary)
                .accessibilityIdentifier("how-continue")
        }
    }
}
