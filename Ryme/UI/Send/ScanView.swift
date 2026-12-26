import SwiftUI
import VisionKit
import AVFoundation

struct ScanView: View {
    let found: (String) -> Void
    @State private var isAllowed: Bool?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        ZStack(alignment: .topTrailing) {
            switch isAllowed {
            case true: CodeScanner(found: found).ignoresSafeArea()
            case false: cameraOff
            default: Color.clear
            }
            CircleButton(title: "Close", icon: .close) { dismiss() }
                .padding(Theme.margin)
                .accessibilityIdentifier("scan-close")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(Theme.ink)
        .task { isAllowed = await AVCaptureDevice.requestAccess(for: .video) && DataScannerViewController.isSupported }
    }

    private var cameraOff: some View {
        VStack(spacing: 20) {
            Text("The camera is off")
                .geist(28, .semibold)
            Text("Turn it on for Ryme in the Settings app, or go back and paste the address.")
                .geist(17)
                .foregroundStyle(Theme.dim)
                .multilineTextAlignment(.center)
            Button("Open Settings") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
            .buttonStyle(.primary)
        }
        .padding(Theme.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct CodeScanner: UIViewControllerRepresentable {
    let found: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {}
    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) { scanner.stopScanning() }
    func makeCoordinator() -> Coordinator { Coordinator(found: found) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        private var found: ((String) -> Void)?

        init(found: @escaping (String) -> Void) { self.found = found }

        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            guard case .barcode(let code)? = items.first, let text = code.payloadStringValue else { return }
            found?(text)
            found = nil
        }
    }
}
