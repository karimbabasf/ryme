import SwiftUI

extension EnvironmentValues {
    /// Shared by the home page and the pages that grow out of its buttons.
    @Entry var zoomSpace: Namespace.ID?
}

extension View {
    /// The page for `sheet` grows out of this view, and shrinks back into it.
    func opens(_ sheet: WalletModel.Sheet, radius: Double) -> some View { modifier(ZoomSource(sheet: sheet, radius: radius)) }
}

private struct ZoomSource: ViewModifier {
    let sheet: WalletModel.Sheet
    let radius: Double
    @Environment(\.zoomSpace) private var space

    func body(content: Content) -> some View {
        if let space {
            content.matchedTransitionSource(id: sheet, in: space) { $0.clipShape(.rect(cornerRadius: radius)) }
        } else {
            content
        }
    }
}
