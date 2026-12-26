#if DEBUG
import UIKit

/// The time in sixtieths of a second, as 16 small squares over the status bar, so that every frame of a film says when it
/// was drawn. `-film` turns it on and `tools/motion.py` reads it. The film's own clock is no use: it leaves out time.
@MainActor
final class FilmClock: NSObject {
    private static var shared: FilmClock?
    private let squares = (0..<18).map { _ in CALayer() }

    static func start() {
        guard shared == nil, CommandLine.arguments.contains("-film") else { return }
        let clock = FilmClock()
        shared = clock
        CADisplayLink(target: clock, selector: #selector(tick)).add(to: .main, forMode: .common)
    }

    @objc private func tick() {
        guard let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.windows.first }).first else { return }
        let now = Int(Date().timeIntervalSince1970 * 60) & 0xFFFF
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for (index, square) in squares.enumerated() {
            if square.superlayer !== window.layer {
                window.layer.addSublayer(square)
                square.zPosition = 10_000
                square.frame = CGRect(x: 20 + index * 4, y: 0, width: 4, height: 6)
            }
            // White and black first, so a reader knows that it is there.
            let isOn = index < 2 ? index == 0 : now >> (17 - index) & 1 == 1
            square.backgroundColor = isOn ? UIColor.white.cgColor : UIColor.black.cgColor
        }
        CATransaction.commit()
    }
}
#endif
