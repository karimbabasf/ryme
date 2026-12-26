import SwiftUI

/// Nothing that is held is left out in silence. No name is shown: anybody can send a thing with any name.
struct UnlistedNote: View {
    let count: Int

    var body: some View {
        Text(count == 1
            ? "Also here: one thing Ryme does not know. It has no price and is not counted. Anybody can send such a thing."
            : "Also here: \(count) things Ryme does not know. They have no price and are not counted. Anybody can send such a thing.")
            .geist(15)
            .foregroundStyle(Theme.dim)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Theme.inset)
            .padding(.top, 16)
            .accessibilityIdentifier("unlisted")
    }
}
