import SwiftUI

/// Two white pills from margin to margin: home with its name, and the three other places as icons. Nothing in it
/// changes place, only the yellow puck travels.
struct TabBar: View {
    /// What a page leaves free at its end, above the home indicator.
    static let room = 72.0
    private static let height = 62.0, inset = 5.0
    private nonisolated static let space = "tab bar"
    private static var circle: Double { height - inset * 2 }

    let tab: WalletModel.Tab
    /// Points wait to be claimed.
    let hasNews: Bool
    let pick: (WalletModel.Tab) -> Void
    /// Where each circle starts, as laid out.
    @State private var starts: [WalletModel.Tab: CGFloat] = [:]
    /// The two edges of the puck, each on a spring of its own.
    @State private var left: Double?
    @State private var right = 0.0
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        pills { item, content in
            Button { pick(item) } label: { content.contentShape(.rect) }
                // On the button and not on the icon: the large content viewer puts that in a place of its own, where the bar isn't known.
                .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .named(Self.space)) }) { frame in
                    starts[item] = switch item {
                    case .wallet: frame.minX + Self.inset
                    case .agent: frame.minX
                    case .activity: frame.midX - Self.circle / 2
                    case .points: frame.maxX - Self.circle
                    }
                }
                // No change of size while held, or it would leave the copy that lies on it.
                .buttonStyle(PressStyle(scale: 1))
                .accessibilityLabel(Text(item.title))
                .accessibilityAddTraits(item == tab ? .isSelected : [])
                .accessibilityIdentifier("tab-\(item.rawValue)")
                .accessibilityShowsLargeContentViewer {
                    Icon(item.icon)
                    Text(item.title)
                }
        }
        .foregroundStyle(Theme.ink)
        .overlay {
            if let left {
                let puck = Puck(left: left, right: right, size: Self.circle, ends: (starts.values.min() ?? 0)...(starts.values.max() ?? 0) + Self.circle)
                puck.foregroundStyle(Theme.accent)
                    .allowsHitTesting(false)
                // The signs once more, because the puck goes over the pills and under them.
                pills(isCopy: true) { _, content in content }
                    .foregroundStyle(Theme.ink)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .coordinateSpace(.named(Self.space))
        .onChange(of: tab) { old, now in move(from: old, to: now) }
        .onChange(of: starts) { if let start = starts[tab] { (left, right) = (start, start + Self.circle) } }
        .sensoryFeedback(.selection, trigger: tab)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isTabBar)
    }

    private func pills(isCopy: Bool = false, @ViewBuilder _ wrap: @escaping (WalletModel.Tab, AnyView) -> some View) -> some View {
        HStack(spacing: 10) {
            wrap(.wallet, AnyView(
                HStack(spacing: 10) {
                    icon(.wallet, isCopy: isCopy)
                    if !typeSize.isAccessibilitySize {
                        Text(WalletModel.Tab.wallet.title)
                            .geist(17, .medium)
                            .lineLimit(1)
                            .fixedSize()
                            .padding(.trailing, 18)
                    }
                }
                .padding(Self.inset)
            ))
            .modifier(Pill(isOn: !isCopy))
            HStack(spacing: 0) {
                ForEach(WalletModel.Tab.allCases.filter { $0 != .wallet }) { item in
                    // The outer two sit in the round ends. Each takes a third to tap.
                    wrap(item, AnyView(icon(item, isCopy: isCopy).frame(maxWidth: .infinity, alignment: item == .agent ? .leading : item == .points ? .trailing : .center)))
                }
            }
            .padding(Self.inset)
            .frame(maxWidth: .infinity)
            .modifier(Pill(isOn: !isCopy))
            .guided(.pages, isOn: !isCopy)
        }
    }

    private func icon(_ item: WalletModel.Tab, isCopy: Bool) -> some View {
        Icon(item.icon, size: 22)
            // Lucide draws the wallet half a point to the right of its middle.
            .offset(x: item == .wallet ? -0.5 : 0)
            .overlay(alignment: .topTrailing) {
                if item == .points, hasNews, !isCopy {
                    Circle().fill(Theme.accent).frame(width: 8, height: 8).offset(x: 5, y: -3)
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .frame(width: Self.circle, height: Self.circle)
    }

    /// The edge in front gets there first and the one behind catches up. Both land without a bounce, and a new tap turns
    /// them around from wherever they are.
    private func move(from old: WalletModel.Tab, to now: WalletModel.Tab) {
        guard let start = starts[now], let last = starts[old] else { return }
        let isStill = Theme.spring == nil
        withAnimation(isStill ? nil : start > last ? Theme.back : Theme.front) { left = start }
        withAnimation(isStill ? nil : start > last ? Theme.front : Theme.back) { right = start + Self.circle }
    }
}

/// A circle at rest. On its way it is as long as its two edges are apart, and a little flatter for it.
/// One view for each edge, because SwiftUI gives all the numbers of one view the same spring.
private struct Puck: View, Animatable {
    var left: Double
    let right: Double
    let size: Double
    /// It never leaves these, also when a quick second tap turns it around at full speed.
    let ends: ClosedRange<Double>

    nonisolated var animatableData: Double {
        get { left }
        set { left = newValue }
    }

    var body: some View { Filled(left: left, right: right, size: size, ends: ends) }

    private struct Filled: View, Animatable {
        let left: Double
        var right: Double
        let size: Double
        let ends: ClosedRange<Double>

        nonisolated var animatableData: Double {
            get { right }
            set { right = newValue }
        }

        var body: some View {
            let width = max(right - left, size), height = size - min((width - size) * 0.07, 8)
            Capsule(style: .circular)
                .frame(width: width, height: height)
                .offset(x: max(ends.lowerBound, min((left + right - width) / 2, ends.upperBound - width)))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }
}

/// White, with no line around it. One soft shadow lifts it off a white page. Not Apple's glass: that swells under a finger, and the puck and the signs on it come apart.
private struct Pill: ViewModifier {
    /// Half circles at the ends. The usual capsule has flatter ones, and the gap around the puck would not be even.
    private static let shape = Capsule(style: .circular)
    /// Off for the copy, which is only signs.
    let isOn: Bool

    @ViewBuilder func body(content: Content) -> some View {
        if isOn {
            content.background {
                Self.shape
                    .fill(Theme.top)
                    .shadow(color: .black.opacity(0.13), radius: 16, y: 5)
            }
        } else {
            content
        }
    }
}

extension WalletModel.Tab {
    var icon: Icon.Name {
        switch self {
        case .wallet: .wallet
        case .activity: .activity
        case .agent: .bot
        case .points: .points
        }
    }

    var title: LocalizedStringResource {
        switch self {
        case .wallet: "Wallet"
        case .activity: "Activity"
        case .agent: "Agent"
        case .points: "Points"
        }
    }
}
