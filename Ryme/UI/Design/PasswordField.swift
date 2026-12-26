import SwiftUI

struct PasswordField: View {
    let title: LocalizedStringResource
    @Binding var text: String
    @FocusState.Binding var isFocused: Bool
    var isNew = false
    /// Typed in the open, for a new password that is asked for only once: a slip nobody sees locks its owner out.
    var startsShown = false
    var isInCard = false
    /// The second of two, once it says the same as the first.
    var isMatched = false
    var id = "password"
    let submit: () -> Void
    @State private var wantsShown: Bool?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isSceneCaptured) private var isCaptured

    private var isWatched: Bool { Watched.isOn(isCaptured) }
    /// Never in the app switcher, and never while the screen is recorded or shared.
    private var isShown: Bool { (wantsShown ?? startsShown) && scenePhase == .active && !isWatched }

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .geist(13)
                    .foregroundStyle(Theme.dim)
                    .accessibilityHidden(true)
                Group {
                    if isShown {
                        TextField(text: $text, prompt: Text(verbatim: "")) { Text(title) }
                    } else {
                        SecureField(text: $text, prompt: Text(verbatim: "")) { Text(title) }
                    }
                }
                .geist(17)
                .frame(minHeight: 22)
                .textContentType(isNew ? .newPassword : .password)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.continue)
                .focused($isFocused)
                .onSubmit(submit)
                // Not from the field's own title: with an empty prompt VoiceOver hears nothing.
                .accessibilityLabel(Text(title))
                .accessibilityIdentifier(id)
            }
            if isMatched {
                Icon(.check, size: 20)
                    .foregroundStyle(Theme.up)
                    .frame(width: 44, height: 44)
                    .transition(.sign)
            } else if !isWatched {
                Button { wantsShown = !isShown } label: {
                    Icon(isShown ? .eyeOff : .eye, size: 20)
                        .foregroundStyle(Theme.dim)
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel(isShown ? "Hide password" : "Show password")
            }
        }
        .padding(.leading, Theme.inset)
        .padding(.trailing, 6)
        .padding(.vertical, 10)
        .frame(minHeight: 66)
        .background(isInCard ? Theme.top : Theme.panel, in: shape)
        .overlay { shape.strokeBorder(Theme.ink, lineWidth: 2).opacity(isFocused ? 1 : 0) }
        .contentShape(shape)
        .onTapGesture { isFocused = true }
        .animation(Theme.fade, value: isFocused)
        .animation(Theme.spring, value: isMatched)
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: isInCard ? Theme.innerRadius : Theme.buttonRadius) }
}
