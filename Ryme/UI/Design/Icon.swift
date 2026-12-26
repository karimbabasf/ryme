import SwiftUI

/// Lucide, one stroke, and Apple's symbol for Face ID. Decorative: the control around it carries the label.
struct Icon: View {
    enum Name: String {
        case send = "arrow-up-right", receive = "arrow-down-left", swap = "arrow-up-down", settings, close = "x"
        case chevron = "chevron-down", back = "chevron-left", forward = "chevron-right"
        case check, checked = "circle-check", crossed = "circle-x", info, clock
        case scan = "scan-line", face, paste = "clipboard-paste", copy, share, eye, eyeOff = "eye-off"
        case returned = "refresh-cw", stayed = "undo-2", loader = "loader-circle"
        case key = "key-round", logOut = "log-out", lock, password = "rectangle-ellipsis", terms = "file-text", search, offline = "wifi-off"
        case wallet, activity, bot, points = "boxes"
        case mail, chats = "panel-left", newChat = "square-pen", rename = "pencil", delete = "trash", pin
        case up = "arrow-up", down = "arrow-down", coins = "layers", weeks = "calendar-days", expand = "maximize-2"
        case language = "globe", guide = "circle-help"
    }

    let name: Name
    @ScaledMetric private var size: Double

    init(_ name: Name, size: Double = 22) {
        self.name = name
        _size = ScaledMetric(wrappedValue: size, relativeTo: .body)
    }

    var body: some View {
        if name == .face {
            // Apple's own symbol, which is the one people know from every other approval.
            Image(systemName: Biometrics.isFace ? "faceid" : "touchid")
                .resizable()
                .scaledToFit()
                .fontWeight(.medium)
                .frame(width: size, height: size)
                .accessibilityHidden(true)
        } else {
            Image(decorative: "icon-\(name.rawValue)")
                .resizable()
                .frame(width: size, height: size)
        }
    }
}
