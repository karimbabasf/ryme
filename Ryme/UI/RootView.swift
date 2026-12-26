import SwiftUI

struct RootView: View {
    @Bindable var model: WalletModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.locale) private var phoneLocale
    @Namespace private var zoom

    var body: some View {
        ZStack {
            Theme.ground.ignoresSafeArea()
            Group {
                switch model.door {
                case .start: StartView(model: model)
                case .locked: UnlockView(model: model)
                case .open: TabsView(model: model)
                }
            }
            .transition(.trade)
            // What leaves falls to the back otherwise, and the white covers it in one frame.
            .zIndex(1)
        }
        .animation(model.isLockedByHand ? nil : Theme.fade, value: model.door)
        .id(model.language)
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background: model.left()
            case .active: model.returned()
            default: break
            }
        }
        .foregroundStyle(Theme.ink)
        .tint(Theme.ink)
        // Only the clock and the battery listen to this: white ones over the black page and the dark of the guide.
        .preferredColorScheme(model.door == .open && (model.tab == .points || model.guide.stop != nil) ? .dark : .light)
        .environment(\.zoomSpace, zoom)
        .environment(\.guide, model.guide)
        .tapAwayFromKeyboard()
        .fullScreenCover(item: $model.sheet) { sheet in
            Group {
                switch sheet {
                case .send(let coin): SendView(model: model, coin: coin)
                case .receive(let coin): ReceiveView(model: model, coin: coin)
                case .settings: SettingsView(model: model)
                case .move(let id): MoveView(model: model, id: id)
                }
            }
            // A page that lies over the others is drawn anew by itself.
            .id(model.language)
            .navigationTransition(.zoom(sourceID: sheet, in: zoom))
        }
        // As a value: `transformEnvironment` has nothing that changes, so it never ran again after a pick.
        .environment(\.locale, AppLanguage.locale ?? phoneLocale)
    }
}
