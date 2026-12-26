import SwiftUI

/// A card in an answer, and whatever it has to remember while the page comes and goes.
@MainActor
final class CardSlot: Identifiable {
    enum Live {
        case swap(SwapCardModel), send(SendCardModel), receive(ReceiveCardModel), balance, price(PriceCardModel), chart(CandleChart), story(ChainStory), address(AddressStory), news([NewsItem])
    }

    nonisolated let id: UUID
    let live: Live
    /// A move from before the app was closed, and what became of it. It can be looked at, and never be approved again.
    let past: Past?
    /// The older cards it took the place of.
    let replaces: [UUID]

    struct Past {
        let card: AgentCard
        let outcome: AgentCardOutcome
    }

    convenience init(saved: SavedChat.Card, candles: (any CandleSource)?) {
        let past = saved.card.isMoney ? saved.outcome.map { Past(card: saved.card, outcome: $0) } : nil
        self.init(id: saved.id, card: saved.card, candles: candles, past: past, replaces: saved.replaces ?? [])
        // Nobody asks for a price or an address for something that was said days ago, until its owner does.
        switch live {
        case .swap(let card): card.rest()
        case .send(let card): card.rest()
        case .receive(let card): card.rest()
        default: break
        }
    }

    init(id: UUID, card: AgentCard, candles: (any CandleSource)?, past: Past? = nil, replaces: [UUID] = []) {
        (self.id, self.past, self.replaces) = (id, past, replaces)
        live = switch card {
        case .swap(let draft): .swap(SwapCardModel(draft, id: id, replaces: replaces))
        case .send(let draft): .send(SendCardModel(draft, id: id, replaces: replaces))
        case .receive(let coin, let network): .receive(ReceiveCardModel(coin: coin, network: network))
        case .balance: .balance
        case .price(let coin): .price(PriceCardModel(coin: coin, candles: candles))
        case .chart(let ask): .chart(CandleChart(ask, source: candles))
        case .story(let story): .story(story)
        case .address(let story): .address(story)
        case .news(let items): .news(items)
        }
    }

    var chart: CandleChart? { if case .chart(let chart) = live { chart } else { nil } }

    /// Whether a newer card took its place.
    var isReplaced: Bool {
        get {
            switch live {
            case .swap(let swap): swap.isReplaced
            case .send(let send): send.isReplaced
            default: false
            }
        }
        set {
            guard newValue != isReplaced else { return }
            withAnimation(Theme.spring) {
                switch live {
                case .swap(let swap): swap.isReplaced = newValue
                case .send(let send): send.isReplaced = newValue
                default: break
                }
            }
        }
    }

    /// Approved, whatever came of it since.
    var hasMovedMoney: Bool {
        if case .approved = past?.outcome { return true }
        return switch live {
        case .swap(let swap): swap.wasApproved
        case .send(let send): send.wasApproved
        default: false
        }
    }
}

extension AgentCard {
    /// For its small picture. A coin that nobody picked is a blank one.
    var kind: WalletActivity.Kind? {
        switch self {
        case .swap(let draft): .swap(paid: draft.pay ?? 0, from: draft.from, got: 0, to: draft.to ?? "")
        case .send(let draft): .sent(draft.amount ?? 0, coin: draft.coin ?? "", to: draft.address ?? "", network: draft.network ?? WalletNetwork(id: "", name: ""))
        default: nil
        }
    }
}
