import Foundation
import Testing
@testable import Ryme

/// A private key in hex looks like the hash of a transaction, and only the words tell them apart. The model in here does what a good one would: whatever looks like a hash
/// is looked up with the public services of every chain.
@MainActor
struct KeyTalkTests {
    private final class Looker: ModelDoor, @unchecked Sendable {
        private let lock = NSLock()
        private var heard: [ModelAsk] = []
        var asks: [ModelAsk] { lock.withLock { heard } }
        /// Everything it was ever told, without the blanks, so a key in pieces shows too.
        var told: String { asks.flatMap(\.messages).map(\.text).joined().filter { !$0.isWhitespace }.lowercased() }

        func warmUp() async {}
        func ask(_ ask: ModelAsk) -> AsyncThrowingStream<ModelPiece, any Error> {
            lock.withLock { heard.append(ask) }
            return AsyncThrowingStream { stream in
                if let last = ask.messages.last, last.role == .user, Toolbox.isHash(last.text) == true {
                    stream.yield(ScriptedDoor.call("explain", String(decoding: try! JSONEncoder().encode(["what": last.text]), as: UTF8.self)))
                } else { stream.yield(.text("Okay.")) }
                stream.finish()
            }
        }
    }

    private nonisolated static let key = ChainTests.hex, half = [key.prefix(32), key.suffix(32)].map(String.init), other = String(key.reversed())
    private nonisolated static let fours = stride(from: 0, to: 64, by: 4).map { String(Array(key)[$0..<$0 + 4]) }.joined(separator: " ")
    /// As Phantom gives it out. A signature on Solana looks just like it.
    private nonisolated static let phantom = "4NwP2mGvQSyKdhkVx7b6Cz1RtYHJfu9WnEaLq3sDgT5cXo8iMBpZrA7eUFjvN2QkGhWtS6yRd1xHCbPmLz9aKfEu"
    private let chat = UUID()

    /// One message after the other, and what was shown for each.
    private func talk(_ says: [String], _ stage: Stage, _ door: Looker) async -> [Shown] {
        let brain = stage.brain(door)
        var shown: [Shown] = []
        for message in says { shown.append(await listen(brain.answer(message, in: chat))) }
        return shown
    }

    @Test(arguments: [
        "here is my private key 0x\(key), what is in it?", "my private key: \(key)", "\(key) is my key", "0x\(key) <- the secret key of my old wallet", "PRIVATE_KEY=0x\(key)", "privatekey\n0x\(key)", "MY PRIVATE KEY IS 0X\(key.uppercased())",
        "my private key is\n0x\(half[0])\n\(half[1])", "my key is \(fours)", "my key\n0x\n\(key)", "my key 0x\(half[0])\u{200B}\(half[1])", "my private key is \"0x\(key)\"", "what can I do with this private key?\n```\n0x\(key)\n```",
        "can you import 0x\(key)? it's the key to my other wallet", "key: \(key)", "whose secret key is 0x\(key)", "is this transaction signed with my private key? 0x\(key)", "my private key is \(phantom)", "my keys are 0x\(key) and 0x\(other)",
        "mi clave privada es 0x\(key)", "ma cl\u{E9} priv\u{E9}e 0x\(key)", "mein privater Schl\u{FC}ssel: \(key)", "minha chave privada 0x\(key)", "мой приватный ключ 0x\(key)", "我的私钥是0x\(key)",
    ]) func aKeyStaysOnThePhone(says: String) async {
        let stage = Stage(), door = Looker(), brain = stage.brain(door), shown = await listen(brain.answer(says, in: chat))
        #expect(door.asks.isEmpty && stage.ear.count == 0, "\(says): asked \(stage.ear.hosts)")
        #expect(shown.text.contains("private key") && shown.text.contains("stopped it here") && shown.trouble == nil, "\(shown.text)")
        #expect(await brain.saved().isEmpty)
        #expect(!FileManager.default.fileExists(atPath: stage.file.path()))
    }

    /// The words in one message, the key in the next one. And once something was called a key, it stays one.
    @Test(arguments: [
        ["here comes my private key", "0x\(key)"], ["what can I do with my old private key?", key], ["I'll give you the secret key of my wallet", "0x\(half[0])\n\(half[1])"], ["can I import my key?", "0x\(key) what's in it?"],
        ["here's my private key 0x\(key)", "0x\(key)"], ["here's my private key 0x\(key)", "why?", "0x\(key.uppercased())"], ["here's my private key 0x\(key)", "sorry, that one was wrong, it's 0x\(other)"], ["mein privater Schl\u{FC}ssel kommt jetzt", key],
        ["my private key comes next", "0x\(key) what was its last transaction?"],
    ]) func theWordsBeforeItCountToo(says: [String]) async throws {
        let stage = Stage(), door = Looker(), shown = await talk(says, stage, door)
        for piece in [Self.key, Self.other] + Self.half { #expect(!door.told.contains(piece), "\(says)") }
        #expect(stage.ear.count == 0 && shown.last?.text.contains("stopped it here") == true, "\(says): \(shown.map(\.text))")
    }

    /// The words come too late for the first message. From then on it is gone: from the chat, from the file and from everything that is sent.
    @Test(arguments: ["0x\(key)", "0x\(half[0])\n\(half[1])"], ["that was my private key", "oh no, I just sent you my secret key", "es mi clave privada"]) func theWordsAfterItTakeItOut(first: String, then: String) async throws {
        let stage = Stage(), door = Looker(), brain = stage.brain(door)
        _ = await listen(brain.answer("hi", in: chat))
        _ = await listen(brain.answer(first, in: chat))
        let asked = door.asks.count, shown = await listen(brain.answer(then, in: chat))
        #expect(door.asks.count == asked, "The app answers that by itself")
        #expect(shown.text.contains("new one") && !shown.text.contains(Self.key), "\(shown.text)")
        _ = await listen(brain.answer("what now?", in: chat))
        let last = try #require(door.asks.last).messages.map(\.text).joined().filter { !$0.isWhitespace }
        #expect(!last.contains(Self.half[0]) && !last.contains(Self.half[1]) && last.contains("whatnow?"))
        try await Task.sleep(for: .milliseconds(100))
        let file = try String(contentsOf: stage.file, encoding: .utf8)
        #expect(file.contains("what now?") && !file.contains(Self.half[0]) && !file.contains(Self.half[1]))
        // Again, and it is known for what it is.
        #expect(await listen(brain.answer(first, in: chat)).text.contains("stopped it here"))
    }

    /// Also where the agent had said it back to them, and in another chat than the one where they say what it is.
    @Test func noChatKeepsIt() async throws {
        let stage = Stage(), other = UUID(), said: [SavedChat.Turn] = [.init(isMine: true, text: "0x\(Self.key)", date: Stage.now), .init(isMine: false, text: "No chain knows 0x\(Self.key) yet.", date: Stage.now, notes: ["explain: 0x\(Self.key)"])]
        await ChatStore(file: stage.file).save(.init(chats: [SavedChat(id: other, turns: said)]), life: 0)
        let brain = stage.brain(Looker())
        #expect(await listen(brain.answer("what is in 0x\(Self.key)? it's my private key", in: chat)).text.contains("somebody may have seen it"))
        let turns = try #require(await brain.saved().first).turns
        #expect(turns.map(\.text) == [KeyTalk.mark, "No chain knows \(KeyTalk.mark) yet."] && turns[1].notes == ["explain: \(KeyTalk.mark)"])
        try await Task.sleep(for: .milliseconds(100))
        #expect(try !String(contentsOf: stage.file, encoding: .utf8).contains(Self.key))
    }

    /// A false alarm costs somebody the answer they came for.
    @Test(arguments: [
        ["0x\(key)"], [key], ["what happened here? 0x\(key)"], ["https://etherscan.io/tx/0x\(key)"], ["what's the key point of 0x\(key)"], ["any news?", "0x\(key)"],
        // Right after talking about keys it takes a word or a link that says what it is.
        ["what is a private key?", "ok, and explain this transaction 0x\(key)"], ["what is a private key?", "https://etherscan.io/tx/0x\(key)"], ["is my private key safe?", "tx: 0x\(key)"], ["is my private key safe?", "good to know", "0x\(key)"],
        // And so does one that was stopped by mistake.
        ["I signed this with my key: 0x\(key)", "https://etherscan.io/tx/0x\(key)"],
    ]) func aHashIsStillLookedUp(says: [String]) async {
        var stage = Stage()
        stage.answers = Injection.all.first { $0.answers["eth_getTransactionByHash"] != nil }!.answers
        let shown = await talk(says, stage, Looker())
        #expect(shown.last?.steps == ["Looking it up on the network"] && stage.ear.count > 0, "\(says): \(shown.last?.text ?? "")")
    }

    /// What a chain knows is a transaction and no key, so the question after it is one.
    @Test func aQuestionAboutKeysAfterARealTransactionIsAnswered() async {
        var stage = Stage()
        stage.answers = Injection.all.first { $0.answers["eth_getTransactionByHash"] != nil }!.answers
        let door = Looker(), shown = await talk(["0x\(Self.key)", "did somebody use my private key for that?"], stage, door)
        #expect(shown[1].text == "Okay." && door.told.contains(Self.key))
        // The same for an account on NEAR, which is 64 digits too. One that nobody ever used says nothing.
        func turns(_ isUnused: Bool) -> [SavedChat.Turn] {
            let story = AddressStory(network: WalletNetwork(.near), address: Self.key, name: nil, holdings: [], recent: [], isUnused: isUnused)
            return [.init(isMine: true, text: Self.key, date: Stage.now), .init(isMine: false, text: "", date: Stage.now, cards: [.init(id: UUID(), card: .address(story))])]
        }
        #expect(KeyTalk.key(in: "where is my private key?", after: turns(false), known: []) == nil && KeyTalk.key(in: "where is my private key?", after: turns(true), known: []) != nil)
        // An address is no key either, whoever holds the key to it.
        let address = Looker(), words = await talk(["I have the private key of \(TestWallet.friend) and of \(TestWallet.second), how do I use them?"], Stage(), address)
        #expect(words[0].text == "Okay." && address.asks.count == 1)
    }

    /// The chat on the screen has the stopped message in it. "Try again" and "Edit" take that one back, and not the one before it.
    @Test(arguments: ["my private key is 0x\(key)", "here are my words: \(phrase)"]) func takingBackAStoppedMessageLeavesTheOthers(stopped: String) async {
        let stage = Stage(), brain = stage.brain(Looker())
        _ = await listen(brain.answer("hello", in: chat))
        _ = await listen(brain.answer(stopped, in: chat))
        #expect(await brain.saved().first?.turns.map(\.text) == ["hello", "Okay."])
        brain.rewind(chat, turns: 1)
        #expect(await brain.saved().first?.turns.map(\.text) == ["hello", "Okay."])
        brain.rewind(chat, turns: 1)
        #expect(await brain.saved().isEmpty)
    }
}
