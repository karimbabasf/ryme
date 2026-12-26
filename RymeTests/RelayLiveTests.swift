import Foundation
import Network
import Testing
@testable import Ryme

private let local = ProcessInfo.processInfo.environment["RYME_SERVER"]

/// The whole way over real connections: the app's own door, Ryme's real relay on this Mac, and NEAR's side played by `PretendModel` behind it.
/// `server/start.sh`, then `TEST_RUNNER_RYME_SERVER=http://127.0.0.1:57321 xcodebuild test ... -only-testing:RymeTests/RelayLiveTests`.
@Suite(.enabled(if: local != nil), .serialized, .timeLimit(.minutes(2))) struct RelayLiveTests {
    private static let server = URL(string: local!)!.appending(path: "functions/v1")
    /// A simulator has room for one key, so both tests are the same phone.
    private static let device = Device(server: server, key: SimulatorKey(), suite: freshSuite())
    private func door() -> NearDoor { NearDoor(.relay(Self.server, device: Self.device), judge: PretendModel.judge) }

    @Test func aTalkThroughTheRelay() async throws {
        let words = (0..<400).map { "word\($0) " }
        let model = PretendModel(
            .says(PretendModel.call(0, ("a1", "price", #"{"coin":"#), (nil, nil, #""ETH"}"#))), .says(words.flatMap { PretendModel.words($0) }), .says(PretendModel.words("Short."))
        )
        let host = try PretendHost(model)
        defer { host.stop() }
        let door = door(), clock = ContinuousClock()
        await door.warmUp()
        var ask = ModelAsk(messages: [.init(role: .user, text: "what is it worth?")], tools: Toolbox.specs), heard: [ModelPiece] = []
        for try await piece in door.ask(ask) { heard.append(piece) }
        guard case .call(let call)? = heard.first else { Issue.record("no call"); return }
        #expect(heard.count == 1 && call.arguments == #"{"coin":"ETH"}"#)

        ask.messages += [.init(role: .assistant, text: "", calls: [call]), .init(role: .tool, text: "ETH $2,000", callID: call.id)]
        heard = []
        for try await piece in door.ask(ask) { heard.append(piece) }
        #expect(heard.map { if case .text(let text) = $0 { text } else { "" } }.joined() == words.joined())

        // Our part of the wait for the first word: lock, sign, relay, count, unlock.
        let start = clock.now
        for try await _ in door.ask(ask) { break }
        print("LIVE relay adds \(start.duration(to: clock.now)) to the first word on this Mac")

        // The receipts hold, which they only do when both bodies came through without one byte changed.
        while await door.receipts.good < 2 { try await Task.sleep(for: .milliseconds(50)) }
        #expect(await door.receipts.bad == 0 && model.count("attestation") == 1)
        #expect(model.requests.allSatisfy { $0.value(forHTTPHeaderField: "X-Ryme-Device") == nil })
    }

    @Test func thePhoneIsToldWhenTheDayIsUsedUp() async throws {
        let model = PretendModel(), host = try PretendHost(model), door = door()
        defer { host.stop() }
        var problem: (any Error)?, answers = 0
        while problem == nil, answers <= 150 {
            do { for try await _ in door.ask(ModelAsk(messages: [.init(role: .user, text: "hi")])) {}; answers += 1 } catch { problem = error }
        }
        guard case .dailyLimit(let until)? = problem as? DoorProblem else { Issue.record("\(String(describing: problem))"); return }
        #expect((147...150).contains(answers) && until > .now && until < .now.addingTimeInterval(86_401))
    }
}

/// A `PretendModel` on a port of this Mac, where the relay's functions.env looks for NEAR. Only this Mac can reach it.
private final class PretendHost: Sendable {
    private let listener: NWListener

    init(_ model: PretendModel) throws {
        let settings = NWParameters.tcp
        settings.allowLocalEndpointReuse = true
        settings.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: 57391)
        listener = try NWListener(using: settings)
        listener.newConnectionHandler = { connection in
            connection.start(queue: .global())
            Task { await Self.serve(connection, model) }
        }
        listener.start(queue: .global())
    }

    func stop() { listener.cancel() }

    private static func serve(_ connection: NWConnection, _ model: PretendModel) async {
        func more() async -> Data? {
            await withCheckedContinuation { waiting in connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { data, _, _, _ in waiting.resume(returning: data) } }
        }
        func send(_ data: Data) async { await withCheckedContinuation { waiting in connection.send(content: data, completion: .contentProcessed { _ in waiting.resume() }) } }
        defer { connection.cancel() }
        var read = Data()
        while read.range(of: Data("\r\n\r\n".utf8)) == nil { guard let next = await more() else { return }; read += next }
        let end = read.range(of: Data("\r\n\r\n".utf8))!, lines = String(decoding: read[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n"), first = lines[0].split(separator: " ")
        var request = URLRequest(url: URL(string: "http://model.example" + first[1])!), body = Data(read[end.upperBound...])
        request.httpMethod = String(first[0])
        for line in lines.dropFirst() { if let mark = line.firstIndex(of: ":") { request.setValue(line[line.index(after: mark)...].trimmingCharacters(in: .whitespaces), forHTTPHeaderField: String(line[..<mark])) } }
        let length = Int(request.value(forHTTPHeaderField: "Content-Length") ?? "") ?? 0
        while body.count < length { guard let next = await more() else { return }; body += next }
        if length > 0 { request.httpBody = body }
        guard let answer = try? await model.wire.open(request) else { return }
        await send(Data("HTTP/1.1 \(answer.status) X\r\nContent-Type: \(first[0] == "POST" ? "text/event-stream" : "application/json")\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".utf8))
        do { for try await piece in answer.pieces { await send(Data("\(String(piece.count, radix: 16))\r\n".utf8) + piece + Data("\r\n".utf8)) } } catch { return }
        await send(Data("0\r\n\r\n".utf8))
    }
}
