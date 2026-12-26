import SwiftUI
import CoreImage.CIFilterBuiltins

struct QRCode: View {
    let text: String
    @State private var modules: [[Bool]] = []

    var body: some View {
        Canvas { [modules] context, size in
            guard !modules.isEmpty else { return }
            let count = modules.count, step = size.width / Double(count)
            var path = Path()
            for (y, row) in modules.enumerated() {
                for (x, isDark) in row.enumerated() where isDark && !Self.isEye(x, y, count) {
                    path.addRect(CGRect(x: Double(x) * step, y: Double(y) * step, width: step + 0.3, height: step + 0.3))
                }
            }
            // The three corner marks, the same size as a scanner expects, with soft corners.
            for (x, y) in [(0, 0), (count - 7, 0), (0, count - 7)] {
                let outer = CGRect(x: Double(x) * step, y: Double(y) * step, width: step * 7, height: step * 7)
                path.addRoundedRect(in: outer.insetBy(dx: step * 2, dy: step * 2), cornerSize: CGSize(width: step * 0.8, height: step * 0.8))
                var ring = Path(roundedRect: outer, cornerRadius: step * 2)
                ring.addPath(Path(roundedRect: outer.insetBy(dx: step, dy: step), cornerRadius: step * 1.2))
                context.fill(ring, with: .color(Theme.ink), style: FillStyle(eoFill: true))
            }
            context.fill(path, with: .color(Theme.ink))
        }
        .aspectRatio(1, contentMode: .fit)
        .padding(14)
        .background(Theme.top, in: .rect(cornerRadius: Theme.innerRadius))
        .task(id: text) { modules = Self.read(text) }
        .accessibilityElement()
        .accessibilityAddTraits(.isImage)
    }

    private static func isEye(_ x: Int, _ y: Int, _ count: Int) -> Bool {
        (x < 7 && y < 7) || (x >= count - 7 && y < 7) || (x < 7 && y >= count - 7)
    }

    private static func read(_ text: String) -> [[Bool]] {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let image = filter.outputImage else { return [] }
        let width = Int(image.extent.width), height = Int(image.extent.height)
        var pixels = [UInt8](repeating: 255, count: width * height * 4)
        CIContext().render(image, toBitmap: &pixels, rowBytes: width * 4, bounds: image.extent, format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
        let rows = (0..<height).map { y in (0..<width).map { pixels[(y * width + $0) * 4] < 128 } }
        // The generator adds a one-module quiet edge, and the white tile already is one.
        return rows.dropFirst().dropLast().map { Array($0.dropFirst().dropLast()) }
    }
}
