import SwiftUI

struct RisksStep: View {
    let step: (Int, Int)
    let isRestoring: Bool
    let isWorking: Bool
    let problem: WalletProblem?
    /// Whether the server starts to count with this yes. Said here, because there is no other question.
    var countsPoints = false
    let back: () -> Void
    let agree: () -> Void
    @State private var isTicked = false

    private var risks: [(Icon.Name, LocalizedStringResource, LocalizedStringResource)] {
        countsPoints ? Self.always + [(.points, "Swaps earn points", "Ryme's server sees your address, swaps, sends and deposits, never your seed phrase. Settings turns it off.")] : Self.always
    }

    private static let always: [(Icon.Name, LocalizedStringResource, LocalizedStringResource)] = [
        (.crossed, "No backup, no money", "Your seed phrase is in Settings, under Backup. Write it down, or a lost phone means lost coins."),
        (.send, "Sends are final", "Coins sent to the wrong address can't come back."),
        (.info, "Prices move", "A coin can be worth less tomorrow than today."),
    ]

    var body: some View {
        StepPage(title: countsPoints ? "Four things to know" : "Three things to know", step: step, back: back) {
            VStack(spacing: 10) {
                ForEach(risks.indices, id: \.self) { index in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 10) {
                            Icon(risks[index].0, size: 20)
                            Text(risks[index].1)
                                .geist(17, .medium)
                        }
                        Text(risks[index].2)
                            .geist(17)
                            .foregroundStyle(Theme.dim)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(18)
                    .card()
                    .accessibilityElement(children: .combine)
                    .modifier(Enters(order: index))
                }
                Tick(title: "I understand", isOn: $isTicked)
                    .accessibilityIdentifier("tick")
                    .modifier(Enters(order: risks.count))
                if let problem {
                    Text("The wallet was not made. \(problem.reason)")
                        .geist(15, .medium)
                        .foregroundStyle(Theme.down)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        } footer: {
            Button(action: agree) {
                WorkingLabel(isWorking: isWorking, text: Text(isRestoring ? "Restore my wallet" : "Create my wallet"))
            }
            .buttonStyle(.primary)
            .disabled(isWorking || !isTicked)
            .accessibilityIdentifier("understand")
        }
    }
}

/// A box to tick, with the words beside it.
private struct Tick: View {
    let title: LocalizedStringResource
    @Binding var isOn: Bool

    var body: some View {
        Button { withAnimation(Theme.spring) { isOn.toggle() } } label: {
            HStack(spacing: 12) {
                RoundedRectangle(cornerRadius: 7)
                    .fill(isOn ? Theme.ink : Theme.well)
                    .frame(width: 24, height: 24)
                    .overlay {
                        if isOn {
                            Icon(.check, size: 15)
                                .foregroundStyle(Theme.ground)
                                .transition(.sign)
                        }
                    }
                Text(title)
                    .geist(17, .medium)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, 12)
            .padding(.horizontal, 16)
            .contentShape(.rect)
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .sensoryFeedback(.selection, trigger: isOn)
    }
}
