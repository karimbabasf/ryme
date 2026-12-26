import SwiftUI

struct HoldAction: Identifiable {
    let title: LocalizedStringResource
    let icon: Icon.Name
    var isBad = false
    let run: () -> Void
    var id: String { title.key }
}

/// What a finger is holding, and what can be done with it.
struct Held<ID: Hashable> {
    let id: ID
    let actions: [HoldAction]
}

private struct HoldPlaces: PreferenceKey {
    static var defaultValue: [AnyHashable: Anchor<CGRect>] { [:] }
    static func reduce(value: inout [AnyHashable: Anchor<CGRect>], nextValue: () -> [AnyHashable: Anchor<CGRect>]) { value.merge(nextValue()) { $1 } }
}

extension View {
    /// Press and hold for the actions. VoiceOver gets them by name.
    func holds<ID: Hashable>(_ id: ID, in held: Binding<Held<ID>?>, actions: @escaping () -> [HoldAction]) -> some View {
        let other = held.wrappedValue.map { $0.id != id } ?? false
        return self
            .anchorPreference(key: HoldPlaces.self, value: .bounds) { [AnyHashable(id): $0] }
            .opacity(other ? 0.35 : 1)
            .simultaneousGesture(LongPressGesture(minimumDuration: 0.35).onEnded { _ in
                withAnimation(Theme.spring ?? Theme.fade) { held.wrappedValue = Held(id: id, actions: actions()) }
            })
            .accessibilityActions { ForEach(actions()) { action in Button(action: action.run) { Text(action.title) } } }
    }

    /// Draws the menu of whatever is held in here. It grows out of that row, under it, or over it near the end of the page.
    func holdMenu<ID: Hashable>(_ held: Binding<Held<ID>?>, trailing: Bool = false) -> some View {
        overlayPreferenceValue(HoldPlaces.self) { places in
            GeometryReader { geometry in
                if let now = held.wrappedValue, let place = places[AnyHashable(now.id)].map({ geometry[$0] }) {
                    let tall = Double(now.actions.count) * HoldCard.row + HoldCard.inset * 2
                    let isUnder = place.maxY + 6 + tall < geometry.size.height
                    Color.clear
                        .contentShape(.rect)
                        .onTapGesture { close(held) }
                        .accessibilityHidden(true)
                    HoldCard(actions: now.actions) { action in
                        close(held)
                        action.run()
                    }
                    // Laid out at its place and not moved there, or it would grow out of the corner of the page.
                    .padding(.leading, max(0, trailing ? place.maxX - HoldCard.width : place.minX))
                    .padding(.top, max(0, isUnder ? place.maxY + 6 : place.minY - 6 - tall))
                    .frame(width: geometry.size.width, height: geometry.size.height, alignment: .topLeading)
                    // Solid almost at once, or the rows under it show through while it grows.
                    .transition(Theme.spring == nil ? .quickFade : .scale(scale: 0.7, anchor: anchor(of: place, isUnder: isUnder, trailing: trailing, in: geometry.size)).combined(with: .quickFade))
                }
            }
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: held.wrappedValue != nil) { _, now in now }
    }

    private func close<ID: Hashable>(_ held: Binding<Held<ID>?>) { withAnimation(Theme.spring ?? Theme.fade) { held.wrappedValue = nil } }

    /// The corner of the row that the menu hangs from, as a share of the page it is drawn on.
    private func anchor(of place: CGRect, isUnder: Bool, trailing: Bool, in size: CGSize) -> UnitPoint {
        UnitPoint(x: (trailing ? place.maxX : place.minX) / max(1, size.width), y: (isUnder ? place.maxY : place.minY) / max(1, size.height))
    }
}

private struct HoldCard: View {
    static let row = 48.0, inset = 6.0, width = 190.0

    let actions: [HoldAction]
    let pick: (HoldAction) -> Void

    var body: some View {
        VStack(spacing: 0) {
            ForEach(actions) { action in
                Button { pick(action) } label: {
                    HStack(spacing: 12) {
                        Icon(action.icon, size: 18)
                        Text(action.title).geist(17)
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(action.isBad ? Theme.down : Theme.ink)
                    .padding(.horizontal, 14)
                    .frame(height: Self.row)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle())
            }
        }
        .padding(Self.inset)
        .frame(width: Self.width)
        .background {
            RoundedRectangle(cornerRadius: Theme.radius)
                .fill(Theme.top)
                .shadow(color: .black.opacity(0.14), radius: 20, y: 8)
        }
    }
}
