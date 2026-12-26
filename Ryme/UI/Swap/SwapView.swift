import SwiftUI

/// What you pay, what you get, and the button. The open coin's card, icon and name travel here.
/// Once sent, it becomes the place that says how it went.
struct SwapView: View {
    let model: WalletModel
    @Bindable var swap: SwapModel
    let space: Namespace.ID
    let height: Double
    let homeInset: Double
    @Binding var isTyping: Bool
    @State private var showsDetails = false
    @State private var isHere = false
    @State private var isScrolled = false

    private var from: WalletCoin { model.coin(swap.from) ?? swap.coin }
    private var to: WalletCoin? { swap.to.flatMap(model.coin) }

    var body: some View {
        Group {
            if let tracked = swap.tracked { result(tracked).transition(.trade) } else {
                // There at once when it opens, because the icon and the name fly into it. Nothing flies in from the picker.
                form.transition(.asymmetric(insertion: isHere || swap.hasPicked ? .trade : .identity, removal: .quickFade))
            }
        }
        .onAppear { isHere = true }
        .padding(.bottom, isTyping ? Theme.gap : max(homeInset, 8) + 4)
        .sensoryFeedback(.selection, trigger: swap.to)
        .sensoryFeedback(trigger: swap.tracked?.status) { _, status in status == .done ? .success : nil }
        .sheet(isPresented: Binding { swap.before != nil && swap.tracked == nil } set: { if !$0 { swap.keepOld() } }) {
            PriceMoved(model: model, swap: swap, to: to)
        }
    }

    private var form: some View {
        VStack(spacing: 0) {
            ScrollViewReader { scroll in
                ScrollView {
                    VStack(spacing: Theme.gap) {
                        PayCard(model: model, swap: swap, coin: from, space: space, isTight: isTyping && height < 900, isTyping: $isTyping)
                            .zIndex(1)
                        GetCard(swap: swap, from: from, coin: to, problem: problem, since: outage?.since)
                            // Between the two, over the gap: the coins trade places.
                            .overlay(alignment: .top) {
                                FlipButton(isOn: model.canFlipSwap) { model.flipSwap() }
                                    .offset(y: -(Theme.gap / 2 + FlipButton.size / 2))
                            }
                            .modifier(Enters(order: 0, isOn: !swap.hasPicked))
                            // Outside of what moves it in, so that this is where it comes to rest.
                            .guided(.swapping)
                        SwapDetails(swap: swap, from: from, to: to, isOpen: $showsDetails)
                            .modifier(Enters(order: 0, isOn: !swap.hasPicked))
                    }
                }
                .environment(\.reveal) { scroll.scrollTo($0) }
            }
            // At rest the coin's card flies in from outside. Once it is scrolled nothing may cover the title and the way back.
            .scrollClipDisabled(!isScrolled)
            .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 1 } action: { isScrolled = $1 }
            .softTop()
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
            .softBottom()
            Group {
                if from.balance == 0 || swap.problem?.needsMore(of: from, paying: swap.entry.amount) == true {
                    Button { model.sheet = .receive(from.id) } label: { ButtonLabel(title: "Receive \(from.symbol)", icon: .receive) }
                        .buttonStyle(.primary)
                        .accessibilityIdentifier("receive-first")
                } else if let problem, !problem.isPaused {
                    WayOnButton(problem: problem, again: swap.retry, seeActivity: model.seeActivity)
                        .accessibilityIdentifier("swap-retry")
                } else {
                    ApproveBar(title: title, isReady: swap.isReady, subject: swap.ask(of: 0).request, first: "Getting the final price", going: "Swapping") { approval in
                        isTyping = false
                        return await swap.submit(approval, service: model.service)
                    }
                }
            }
            .padding(.top, Theme.gap)
            // Down to the edge of the phone. The cards may draw past their page, and would show under the button.
            .background { Theme.ground.padding(.bottom, -60) }
            .modifier(Enters(order: 0, isOn: !swap.hasPicked))
        }
    }

    private func result(_ activity: WalletActivity) -> some View {
        VStack(spacing: 4) {
            Spacer(minLength: 0)
            OutcomePage(activity: activity) { id in [from, to].compactMap { $0 }.first { $0.id == id } }
            Spacer(minLength: 0)
            if activity.status.isBack {
                Button("Try again", action: swap.again)
                    .buttonStyle(.primary)
                    .accessibilityIdentifier("swap-again")
            }
            Button("Back to wallet") { model.show(.list) }
                .buttonStyle(activity.status.isBack ? .bare : activity.status.isOver ? .primary : .secondary)
                .accessibilityIdentifier("swap-done")
        }
        .padding(.top, -Theme.barHeight)
        .frame(maxHeight: .infinity)
    }

    /// Said before anybody types, and not only once a price fails to come. A price that does come takes its place.
    private var outage: Outage? { swap.quote == nil ? model.outages.stoppingSwaps : nil }
    /// What stands in the way, apart from the amount, which its own card is about.
    private var problem: WalletProblem? {
        if let problem = swap.problem { problem.isAboutAmount ? nil : problem.explained(by: outage) } else { outage?.problem }
    }

    private var title: String {
        // Nothing to tap while NEAR Intents has it closed: the page asks again by itself.
        if problem?.isPaused == true { return String(localized: "Waiting for \("NEAR Intents")") }
        if case .notEnough = swap.problem { return String(localized: "Not enough \(from.symbol)") }
        if case .belowMinimum = swap.problem { return String(localized: "Too small to swap") }
        if swap.to == nil { return String(localized: "Pick a coin") }
        if swap.entry.amount == 0 { return String(localized: "Enter an amount") }
        return String(localized: "Swap")
    }
}

/// Round, ringed in the page's own colour so it sits in the gap between the cards, and it turns half a turn each time.
private struct FlipButton: View {
    static let size = 40.0
    let isOn: Bool
    let flip: () -> Void
    @State private var turns = 0.0

    var body: some View {
        Button {
            withAnimation(Theme.spring) { turns += 1 }
            flip()
        } label: {
            Icon(.swap, size: 18)
                .rotationEffect(.degrees(turns * 180))
                .frame(width: Self.size, height: Self.size)
                .background(Theme.panel, in: .circle)
                .overlay { Circle().strokeBorder(Theme.ground, lineWidth: 4) }
                .contentShape(.circle)
        }
        .buttonStyle(PressStyle())
        .disabled(!isOn)
        .opacity(isOn ? 1 : 0.4)
        .sensoryFeedback(.selection, trigger: turns)
        .accessibilityLabel("Swap the other way")
        .accessibilityIdentifier("swap-flip")
    }
}

private struct PayCard: View {
    let model: WalletModel
    let swap: SwapModel
    let coin: WalletCoin
    let space: Namespace.ID
    let isTight: Bool
    @Binding var isTyping: Bool
    @FocusState private var isFocused: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The card, icon and name arrive from the open coin. Everything else fades in around them.
    @State private var hasArrived = false
    private var isSettled: Bool { hasArrived || swap.hasPicked }

    var body: some View {
        let percent = swap.entry.percent(of: coin.balance)
        VStack(alignment: .leading, spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) {
                    Text("You pay").foregroundStyle(Theme.dim)
                    Spacer(minLength: 0)
                    note
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text("You pay").foregroundStyle(Theme.dim)
                    note
                }
            }
            .geist(15)
            .opacity(isSettled ? 1 : 0)
            // Beside its coin a long amount in large letters would lose its end.
            let row = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
            row {
                AmountInput(entry: swap.entry, label: "Amount of \(coin.name) to pay", isWrong: isOver || swap.entry.unread != nil)
                    .focused($isFocused)
                    .opacity(isSettled ? 1 : 0)
                HStack(spacing: 8) {
                    CoinIcon(coin: coin, size: 28, space: space)
                    Text(coin.symbol)
                        .geist(17, .medium)
                        .fixedSize()
                        .matchedGeometryEffect(id: "name-\(coin.id)", in: space, properties: .position, anchor: .leading)
                }
                .padding(.leading, 6)
                .padding(.trailing, 14)
                .frame(minHeight: 40)
                .background(Theme.top.opacity(isSettled ? 1 : 0), in: .capsule)
                .accessibilityElement(children: .combine)
            }
            .dynamicTypeSize(...Theme.largestAmount)
            Text(((coin.price ?? 0) * swap.entry.amount).formatted(.dollars))
                .geist(15)
                .foregroundStyle(Theme.dim)
                .rolling(swap.entry.amount)
                .opacity(isSettled ? 1 : 0)
            if !isTight {
                VStack(spacing: 8) {
                    AmountSlider(percent: percent) { swap.entry.take(percent: $0, of: coin.balance) }
                    HStack(spacing: 8) {
                        ForEach([25, 50, 100], id: \.self) { share in
                            Button(share == 100 ? String(localized: "Max") : "\(share)%") {
                                withAnimation(Theme.spring) { swap.entry.take(percent: share, of: coin.balance) }
                            }
                            .accessibilityHint("Uses \(coin.amount(coin.balance * Decimal(share) / 100))")
                            .accessibilityIdentifier(share == 100 ? "max" : "take-\(share)")
                        }
                    }
                    .buttonStyle(FlatButtonStyle(fill: Theme.top, held: Theme.pressed, off: Theme.well, height: 40, radius: Theme.innerRadius, size: 15, weight: .medium))
                    .dynamicTypeSize(...Theme.largestAmount)
                }
                .disabled(coin.balance == 0)
                .padding(.top, 6)
                .opacity(isSettled ? 1 : 0)
                .transition(.trade)
            }
        }
        .padding(Theme.inset)
        .background {
            RoundedRectangle(cornerRadius: Theme.radius)
                .fill(Theme.panel)
                .matchedGeometryEffect(id: "card-\(coin.id)", in: space)
                .onTapGesture { isFocused.toggle() }
                .accessibilityHidden(true)
        }
        // Where the words take a line of their own the card grows.
        .animation(Theme.spring, value: swap.entry.unread)
        .onAppear { withAnimation(Theme.follow(0)) { hasArrived = true } }
        .onChange(of: isFocused) { withAnimation(Theme.spring) { isTyping = isFocused } }
        .onChange(of: isTyping) { if !isTyping { isFocused = false } }
    }

    private var isOver: Bool { swap.entry.amount > coin.balance }

    private var note: some View {
        let (text, isBad) = if let unread = swap.entry.unread { (unread.note, true) } else { switch swap.problem {
        case .notEnough: (String(localized: "You only have \(coin.exactAmount(coin.balance))"), true)
        case .belowMinimum(let least?): (String(localized: "Smallest is \(coin.amount(least))"), true)
        case .belowMinimum(nil): (String(localized: "Too small to swap"), true)
        default: (String(localized: "You have \(coin.exactAmount(coin.balance))"), false)
        } }
        return Text(text)
            .foregroundStyle(isBad ? Theme.down : Theme.dim)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .contentTransition(.opacity)
            .accessibilityIdentifier("pay-note")
    }
}

private struct GetCard: View {
    let swap: SwapModel
    let from: WalletCoin
    let coin: WalletCoin?
    let problem: WalletProblem?
    /// From when the way is closed.
    let since: Date?
    @Namespace private var space

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let message {
                // All of the card's width: beside the coin the same words take twice the lines.
                HStack(spacing: 12) {
                    label
                    Spacer(minLength: 0)
                    pill
                }
                .dynamicTypeSize(...Theme.largestAmount)
                Text(message)
                    .geist(15, .medium)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 8)
                    .id(message)
                    .transition(.trade)
                    .accessibilityIdentifier("get-note")
                    // With the keyboard up a small phone has no room for the last line.
                    .comesIntoSight("get-note", message)
                if let since, problem?.isPaused == true {
                    Text("Paused since \(since.dayAndTime)")
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                        .padding(.top, 4)
                        .transition(.trade)
                        .accessibilityIdentifier("paused-since")
                }
            } else {
                label
                price.transition(.trade)
            }
        }
        .padding(Theme.inset)
        .card()
    }

    private var label: some View {
        HStack(spacing: 8) {
            Text("You get").foregroundStyle(Theme.dim)
            if swap.isQuoting {
                Spinner(size: 14)
                    .foregroundStyle(Theme.dim)
                    .accessibilityLabel("Getting a price")
                    .transition(.opacity)
            }
        }
        .geist(15)
        .animation(Theme.fade, value: swap.isQuoting)
        .matchedGeometryEffect(id: "label", in: space, properties: .position, anchor: .leading)
    }

    private var pill: some View {
        Button { swap.show(picker: true) } label: {
            HStack(spacing: 8) {
                if let coin { CoinIcon(coin: coin, size: 28) }
                Text(coin?.symbol ?? String(localized: "Pick a coin"))
                    .geist(17, .medium)
                    .fixedSize()
                Icon(.chevron, size: 16)
                    .foregroundStyle(Theme.dim)
            }
            .padding(.leading, coin == nil ? 14 : 6)
            .padding(.trailing, 12)
            .frame(minHeight: 40)
            .background(Theme.top, in: .capsule)
            .contentShape(.capsule)
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(coin.map { "Into \($0.name)" } ?? "Pick a coin")
        .accessibilityHint("Opens the list of coins")
        .accessibilityIdentifier("swap-into")
        .matchedGeometryEffect(id: "pill", in: space, properties: .position, anchor: .trailing)
    }

    private var price: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                let get = swap.quote?.get
                Text(get?.coins ?? "0")
                    .geist((get?.coins.count ?? 0) > 9 ? 30 : 40, .medium, isTabular: true)
                    .foregroundStyle(get == nil || swap.isQuoting ? Theme.faint : Theme.ink)
                    .animation(Theme.fade, value: swap.isQuoting)
                    .rolling(get ?? 0)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                    .accessibilityIdentifier("get")
                pill
            }
            .dynamicTypeSize(...Theme.largestAmount)
            Text(((coin?.price ?? 0) * (swap.quote?.get ?? 0)).formatted(.dollars))
                .geist(15)
                .foregroundStyle(Theme.dim)
                .rolling(swap.quote?.get ?? 0)
        }
    }

    private var message: String? {
        guard let problem else { return nil }
        return swap.hasTried ? problem.sentence(paying: swap.entry.amount, of: from) : problem.reason(paying: swap.entry.amount, of: from)
    }
}

private struct AmountSlider: View {
    let percent: Int
    let onChange: (Int) -> Void
    @State private var isDragging = false

    private let thumb = 26.0

    var body: some View {
        GeometryReader { geometry in
            let travel = geometry.size.width - thumb
            let x = travel * Double(percent) / 100
            ZStack(alignment: .leading) {
                Capsule().fill(Color(hex: 0xDCDCE1)).frame(height: 4)
                Capsule().fill(Theme.ink).frame(width: x + thumb / 2, height: 4)
                Circle()
                    .fill(Theme.top)
                    .shadow(color: .black.opacity(0.16), radius: 5, y: 2)
                    .frame(width: thumb, height: thumb)
                    .scaleEffect(isDragging ? 1.15 : 1)
                    .offset(x: x)
            }
            .frame(maxHeight: .infinity)
            .contentShape(.rect)
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { drag in
                        isDragging = true
                        onChange(min(100, max(0, Int(((drag.location.x - thumb / 2) / travel * 100).rounded()))))
                    }
                    .onEnded { _ in isDragging = false }
            )
            .animation(Theme.press, value: isDragging)
        }
        .frame(height: 44)
        .sensoryFeedback(.selection, trigger: percent / 25)
        .accessibilityRepresentation {
            Slider(value: Binding(get: { Double(percent) }, set: { onChange(Int($0)) }), in: 0...100, step: 5) {
                Text("Share of what you have")
            }
        }
        .accessibilityIdentifier("slider")
    }
}

/// The price got worse between the look and the approval. Both numbers, and nothing goes out until somebody says so.
private struct PriceMoved: View {
    let model: WalletModel
    let swap: SwapModel
    let to: WalletCoin?

    var body: some View {
        CardSheet {
            Text("The price moved")
                .geist(30, .semibold)
                .accessibilityAddTraits(.isHeader)
            Text("Your money has not moved. The price got worse, so here is the new one.")
                .geist(17)
                .foregroundStyle(Theme.dim)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("approve-trouble")
            VStack(spacing: 0) {
                DetailLine("Before") { Text(amount(swap.before)).foregroundStyle(Theme.dim).strikethrough() }
                DetailLine("Now") { Text(amount(swap.quote?.get)) }
                DetailLine("You'll get at least") { Text(amount(swap.quote?.minimum)) }
            }
            .padding(.vertical, 8)
            .card()
            VStack(spacing: 4) {
                ApproveBar(title: String(localized: "Swap at the new price"), isReady: swap.isReady, id: "approve-new-price", first: "Getting the final price", going: "Swapping") { await swap.submit($0, service: model.service) }
                Button("Cancel", action: swap.keepOld)
                    .buttonStyle(.bare)
            }
            .padding(.top, 8)
        }
        .onChange(of: swap.problem) { if swap.problem != nil { swap.keepOld() } }
    }

    private func amount(_ value: Decimal?) -> String {
        guard let value, let to else { return String(localized: "Asking") }
        return to.amount(value)
    }
}
