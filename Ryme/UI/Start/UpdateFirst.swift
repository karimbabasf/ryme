import SwiftUI

/// Where a seed phrase would be made or typed, on an iPhone with holes that are known. Its wallet stays on it and works, and an update is a tap away.
struct UpdateFirst: View {
    let back: () -> Void

    var body: some View {
        StepPage(title: "Update your iPhone first", note: "An update from Apple closes security holes that could give your seed phrase away. Open Settings, General, Software Update, then come back here.", step: nil, back: back) {
            EmptyView()
        } footer: {
            Button("Back", action: back)
                .buttonStyle(.primary)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("update-first")
    }
}
