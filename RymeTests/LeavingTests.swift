import Foundation
import Testing
import WalletCore
@testable import Ryme

/// Walking away halfway: from a send, from the app, and from the wallet.
/// One at a time, because the backed-up mark is one per phone.
@MainActor
@Suite(.serialized)
struct LeavingTests {
    let net = PretendNetwork()
    let store = MemoryStore()
    let suite = freshSuite()
    let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    let friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"

    private func vault() -> Vault { Vault(store: store, suite: suite) }
    private func start() async throws -> LiveWallet { try await LiveWallet(net.wallet(vault(), folder: folder)) }
    private func opened(_ holdings: [String: UInt128] = [PretendNetwork.usdcNear: 100_000_000]) async throws -> LiveWallet {
        _ = try await vault().restore(phrase: phrase, password: password)
        net.holdings = holdings
        let live = try await start()
        try await live.unlock(.faceID)
        _ = try await live.snapshot()
        return live
    }

    private func model(_ live: LiveWallet) -> WalletModel { WalletModel(service: live, startsOpen: true, defaults: UserDefaults(suiteName: freshSuite())!) }
    private var submits: Int { net.sent.filter { $0 == "submit-intent" }.count }
    private func quote(_ live: LiveWallet) async throws -> WalletSendQuote {
        try await live.sendQuote(.init(coin: "USDC", network: WalletNetwork(.base), address: friend, amount: 25))
    }

    // MARK: A lost answer

    /// The answer is lost, and the owner taps Send again and goes back before the app has said a word.
    @Test func aWarningNobodySawIsGivenAgain() async throws {
        let live = try await opened()
        (net.submit, net.silent) = (.acceptedButSilent, ["status"])
        _ = try await live.send(try await quote(live), approval: .faceID)
        (net.submit, net.silent) = (.accepted, [])
        let gate = Gate(), next = try await quote(live)
        net.slow["status"] = gate
        let approving = Approving()
        let second = Task { await approving.run { () async throws(WalletProblem) in try await live.send(next, approval: .faceID) } }
        await gate.arrival()
        approving.callOff()
        await gate.open()
        #expect(await second.value == nil)
        await #expect(throws: WalletProblem.lastMayHaveGone) { try await live.send(next, approval: .faceID) }
        #expect(submits == 1)
    }

    /// The page that followed the move is closed while the answer is still on its way to it.
    @Test func aClosedPageHasSeenNothing() async throws {
        let live = try await opened(), home = model(live)
        (net.submit, net.silent) = (.acceptedButSilent, ["status"])
        let sent = try await live.send(try await quote(live), approval: .faceID)
        (net.submit, net.silent) = (.accepted, [])
        let gate = Gate()
        net.slow["status"] = gate
        let page = Task { await home.follow(sent) { _ in } }
        await gate.arrival()
        page.cancel()
        await page.value
        await gate.open()
        try await Task.sleep(for: .milliseconds(300))
        let next = try await quote(live)
        await #expect(throws: WalletProblem.lastMayHaveGone) { try await live.send(next, approval: .faceID) }
        #expect(submits == 1)
    }

    /// The answer comes while the app is in a pocket. Back after the lock, the page that knew it is gone.
    @Test(arguments: [false, true]) func anAnswerThatCameWhileAwayIsStillNews(isBackInTime: Bool) async throws {
        let live = try await opened(), home = model(live), start = ContinuousClock.now
        (net.submit, net.silent) = (.acceptedButSilent, ["status"])
        let sent = try await live.send(try await quote(live), approval: .faceID)
        (net.submit, net.silent) = (.accepted, [])
        home.left(at: start)
        var shown: [WalletActivity.Status] = []
        let page = Task { await home.follow(sent) { shown.append($0.status) } }
        while shown.last != .moving { try await Task.sleep(for: .milliseconds(20)) }
        home.returned(at: start + .seconds(isBackInTime ? 20 : 400))
        try await Task.sleep(for: .milliseconds(200))
        page.cancel()
        await page.value
        let next = try await quote(live)
        if isBackInTime {
            _ = try await live.send(next, approval: .faceID)
            #expect(submits == 2, "The page was still there and said so")
        } else {
            await #expect(throws: WalletProblem.lastMayHaveGone) { try await live.send(next, approval: .faceID) }
            #expect(home.door == .locked && submits == 1)
        }
    }

    /// The lost swap is what changes the balance, and that must not take the warning about it away.
    @Test func theWarningOnASwapStaysUntilSomebodyTapsOn() async throws {
        let live = try await opened()
        (net.submit, net.silent) = (.acceptedButSilent, ["status"])
        _ = try await live.send(try await quote(live), approval: .faceID)
        (net.submit, net.silent) = (.accepted, [])
        let swap = SwapModel(from: try #require(live.lastSnapshot?.coins.first { $0.id == "USDC" }))
        swap.to = "ETH"
        swap.entry.type("10")
        let price = Task { await swap.keepQuoted(balance: 100, service: live) }
        while !swap.isReady { try await Task.sleep(for: .milliseconds(20)) }
        #expect(await swap.submit(.faceID, service: live) == .lastMayHaveGone)
        price.cancel()
        let second = Task { await swap.keepQuoted(balance: 75, service: live) }
        try await Task.sleep(for: .milliseconds(600))
        #expect(swap.problem == .lastMayHaveGone && !swap.isReady)
        second.cancel()
        swap.retry()
        let third = Task { await swap.keepQuoted(balance: 75, service: live) }
        for _ in 0..<100 where !swap.isReady { try await Task.sleep(for: .milliseconds(20)) }
        #expect(swap.isReady && swap.problem == nil)
        third.cancel()
    }

    /// Home shows a send that has no answer yet, however long the network keeps quiet.
    @Test func homeDoesNotWaitForTheNetworkToShowASend() async throws {
        let live = try await opened(), home = model(live)
        (net.submit, net.silent) = (.lost, ["status"])
        _ = try await live.send(try await quote(live), approval: .faceID)
        net.silent = []
        let gate = Gate()
        net.slow["status"] = gate
        let look = Task { await home.loadMoves() }
        try await Task.sleep(for: .seconds(3))
        #expect(home.moves.map(\.status) == [.checking])
        await gate.open()
        await look.value
    }

    // MARK: Minimised

    @Test func minimisingStopsASwapThatIsNotSigned() async throws {
        let live = try await opened(), home = model(live)
        await home.refresh()
        home.show(.swap("USDC"))
        let swap = try #require(home.swap)
        swap.to = "ETH"
        swap.entry.type("25")
        let price = Task { await swap.keepQuoted(balance: 100, service: live) }
        while !swap.isReady { try await Task.sleep(for: .milliseconds(20)) }
        let gate = Gate()
        net.slow["quote"] = gate
        let approval = Task { await swap.submit(.faceID, service: live) }
        await gate.arrival()
        home.left()
        await gate.open()
        #expect(await approval.value == nil)
        price.cancel()
        #expect(submits == 0 && swap.tracked == nil && swap.problem == nil)
    }

    @Test func minimisingStopsNearThatIsNotSigned() async throws {
        let live = try await opened()
        net.accounts[WalletKey.sample.accountId] = Amount("3.15", decimals: 24)!.units
        let place = try await live.deposit(coin: "NEAR", network: WalletNetwork(.near)), gate = Gate(), approving = Approving()
        net.slow[""] = gate
        net.slow["/"] = gate
        let approval = Task { await approving.run { () async throws(WalletProblem) in try await live.bringIn(place, approval: .faceID) } }
        await gate.arrival()
        approving.callOff()
        await gate.open()
        #expect(await approval.value == nil)
        #expect(net.broadcasts.isEmpty)
        #expect(try await live.bringIn(place, approval: .faceID).status != .neverLeft && !net.broadcasts.isEmpty)
    }

    // MARK: A part of a coin with few decimals

    /// USDC counts in 18 decimals as a coin and in 6 where it is held, so a quarter of it can be a number nobody can send.
    @Test(arguments: [1, 25, 33, 50, 100]) func anyShareOfACoinGetsAPrice(percent: Int) async throws {
        let live = try await opened([PretendNetwork.usdcNear: 100_000_003]), coin = try #require(live.lastSnapshot?.coins.first { $0.id == "USDC" })
        let swap = SwapModel(from: coin)
        swap.to = "ETH"
        swap.entry.take(percent: percent, of: coin.balance)
        let price = Task { await swap.keepQuoted(balance: coin.balance, service: live) }
        defer { price.cancel() }
        for _ in 0..<100 where !swap.isReady { try await Task.sleep(for: .milliseconds(20)) }
        #expect(swap.isReady && swap.problem == nil)
        #expect(await swap.submit(.faceID, service: live) == nil && swap.tracked != nil)
        let send = SendModel(coin: coin, service: live)
        send.address = friend
        send.readAddress()
        send.pick(WalletNetwork(.base))
        send.entry.take(percent: percent, of: coin.balance)
        await send.review()
        #expect(percent == 100 || send.step == .review)
    }

    // MARK: Another address

    /// The network picked for one person does not stay for the next.
    @Test func aNewAddressAsksForItsNetworkAgain() async throws {
        let live = try await opened(), coin = try #require(live.lastSnapshot?.coins.first { $0.id == "USDC" })
        let send = SendModel(coin: coin, service: live)
        send.address = friend
        send.readAddress()
        send.pick(WalletNetwork(.base))
        send.readAddress()
        #expect(send.network == WalletNetwork(.base))
        send.address = "0x52908400098527886E0F7030069857D2E4169EE7"
        send.readAddress()
        #expect(send.network == nil)
    }

    /// Address poisoning: a stranger's address with the start and the end of one that they pay.
    @Test func anAddressThatOnlyLooksLikeOneTheyPaidIsStopped() async throws {
        let paid = "0x52908400098527886E0F7030069857D2E4169EE7", fake = "0x5290f00dbeef27886e0f7030069857d2beef9ee7", live = try await opened()
        let send = SendModel(coin: try #require(try await live.snapshot().coins.first { $0.id == "USDC" }), service: live)
        send.paid = [paid]
        send.address = fake
        send.readAddress()
        #expect(send.imitated == paid && send.choices.isEmpty && send.network == nil && send.isUnknownAddress && send.addressNote?.contains("known scam") == true)
        for good in [paid, paid.lowercased(), "0x8ba1f109551bD432803012645Ac136ddd64DBA72"] {
            send.address = good
            send.readAddress()
            #expect(send.imitated == nil && !send.choices.isEmpty && send.addressNote == nil, "\(good)")
        }
        // What was paid is known only a moment later.
        let late = SendModel(coin: send.coin, service: live)
        late.address = fake
        late.readAddress()
        late.pick(WalletNetwork(.base) as WalletNetwork?)
        late.paid = [paid]
        #expect(late.network == nil && late.step == .edit)
        #expect(!AddressText.looksLike("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4") && !AddressText.looksLike(paid, paid.lowercased()))
        #expect(AddressText.looksLike("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", "TQn9XXXXXXLJW1ChVWFMSMeRDow5KcbLSE"))
    }

    /// What Receive checks before it shows an address, or lets it be copied.
    @Test func anAddressBelongsToOneCoinOnOneNetwork() async throws {
        let place = try await opened().deposit(coin: "USDC", network: WalletNetwork(.base))
        #expect(place.isFor("USDC", WalletNetwork(.base)))
        #expect(!place.isFor("ETH", WalletNetwork(.base)) && !place.isFor("USDC", WalletNetwork(.arb)) && !place.isFor(nil, nil))
    }

    // MARK: Logging out

    @Test func loggingOutLeavesNoKeyAndTheWordsBringItBack() async throws {
        let live = try await opened(), home = model(live)
        await home.refresh()
        home.sheet = .settings
        #expect(store.locked == 3)
        #expect(await home.logOut(.faceID) == nil)
        #expect(store.items.isEmpty && !live.hasWallet && live.lastSnapshot == nil)
        #expect(home.door == .start && home.sheet == nil && home.snapshot == nil && home.moves.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: folder.appending(path: "balances.json").path))
        // The next start is a phone with nothing on it, not one whose key stayed somewhere else.
        let next = try await start()
        #expect(!next.hasWallet && !next.isKeyBehind && !next.isLeftover)
        try await next.restore(words: phrase.split(separator: " ").map(String.init), password: "a brand new one")
        #expect(try await next.snapshot().coins.first { $0.id == "USDC" }?.balance == 100)
        await #expect(throws: WalletProblem.wrongPassword) { try await next.unlock(.password(password)) }
    }

    /// Somebody who can't open it any more starts over. The phone asks for its owner first, and then nothing of the old wallet is left.
    @Test func startingOverIsForTheOwnerOfThePhone() async throws {
        let live = try await opened(), home = model(live)
        await home.refresh()
        home.lock()
        live.isOwner = { _ in false }
        #expect(await home.startOver() == .faceIDRefused)
        #expect(live.hasWallet && store.locked == 3 && home.door != .start)
        live.isOwner = { _ in true }
        #expect(await home.startOver() == nil)
        #expect(store.items.isEmpty && !live.hasWallet && live.lastSnapshot == nil && home.door == .start && home.snapshot == nil)
        #expect(!FileManager.default.fileExists(atPath: folder.appending(path: "balances.json").path))
        let next = try await start()
        #expect(!next.hasWallet && !next.isKeyBehind && !next.isLeftover)
        try await next.create(password: "a brand new one")
        #expect(next.hasWallet)
    }

    /// Logging out and back in must not be a way to pay twice.
    @Test func aLostAnswerIsStillToldAfterLoggingBackIn() async throws {
        let live = try await opened()
        (net.submit, net.silent) = (.acceptedButSilent, ["status"])
        _ = try await live.send(try await quote(live), approval: .faceID)
        (net.submit, net.silent) = (.accepted, [])
        try await live.logOut(.faceID)
        try await live.restore(words: phrase.split(separator: " ").map(String.init), password: password)
        _ = try await live.snapshot()
        let next = try await quote(live)
        await #expect(throws: WalletProblem.lastMayHaveGone) { try await live.send(next, approval: .faceID) }
        #expect(submits == 1)
    }

    /// Somebody else's words after a log out open somebody else's wallet, with nothing of the first one in it.
    @Test func otherWordsAfterLoggingOutShowNothingOfTheFirstWallet() async throws {
        let live = try await opened()
        _ = try await live.send(try await quote(live), approval: .faceID)
        let gate = Gate()
        net.slow["status"] = gate
        let late = Task { try await live.snapshot() }
        await gate.arrival()
        try await live.logOut(.faceID)
        try await live.create(password: password)
        await gate.open()
        _ = try? await late.value
        #expect(await live.moves().isEmpty)
        #expect(await live.hasHistory() == false)
    }

    /// The vault refuses other words for as long as a wallet is here, so nothing is closed off without a log out.
    @Test func otherWordsNeverReplaceAWalletThatIsStillHere() async throws {
        let live = try await opened()
        let words = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor".split(separator: " ").map(String.init)
        await #expect(throws: WalletProblem.self) { try await live.restore(words: words, password: password) }
        try await live.unlock(.faceID)
        #expect(try await live.backupWords(.faceID).joined(separator: " ") == phrase)
    }

    /// Locked out: no password, no face, only the words. They set a new password, and the wallet never leaves the phone.
    @Test func theWordsOpenAWalletWhosePasswordAndFaceAreGone() async throws {
        _ = try await opened()
        store.face += 1
        let home = model(try await start()), words = phrase.split(separator: " ").map(String.init)
        await #expect(throws: WalletProblem.faceIDRefused) { try await home.service.unlock(.faceID) }
        #expect(await home.wasUsed(), "Locked, so nobody can say it is empty")
        // Nobody logs out of what they can't open.
        #expect(await home.logOut(.faceID) == .faceIDRefused)
        #expect(await home.logOut(.password("wrong horse")) == .wrongPassword)
        #expect(home.door != .start && home.service.hasWallet)
        try await home.service.check(words: words)
        try await home.service.changePassword(to: "a brand new one", proof: .words(words))
        try await home.service.unlock(.password("a brand new one"))
        #expect(try await home.service.snapshot().coins.first { $0.id == "USDC" }?.balance == 100)
    }

    /// Locked by hand, Face ID waits for a tap. After the app was away it asks by itself again.
    @Test func lockingByHand() async throws {
        let home = model(try await opened())
        home.sheet = .settings
        home.tab = .points
        home.lock()
        #expect(home.door == .locked && home.sheet == nil && home.tab == .wallet && home.isLockedByHand)
        home.left()
        home.returned()
        #expect(home.door == .locked && !home.isLockedByHand)
        home.enter()
        #expect(home.door == .open)
    }

    /// Only a fresh look at an empty wallet with no past lets somebody out with one question.
    @Test func aWalletCountsAsUsedUnlessItIsSurelyEmpty() async throws {
        let rich = model(try await opened())
        #expect(await rich.wasUsed(), "Nothing was read yet")
        await rich.refresh()
        #expect(await rich.wasUsed())

        let live = try await LiveWallet(net.wallet(Vault(store: MemoryStore(), suite: freshSuite())))
        try await live.create(password: password)
        net.holdings = [:]
        let new = model(live)
        await new.refresh()
        #expect(await new.wasUsed() == false)
        // Before the lock it was empty. Since then anything may have come.
        new.left(at: .now - .seconds(400))
        new.returned()
        #expect(new.door == .locked)
        #expect(await new.wasUsed(), "Locked, so what was on screen is old")
        new.enter()
        #expect(await new.wasUsed() == false)
        _ = try await live.deposit(coin: "NEAR", network: WalletNetwork(.near))
        #expect(await new.wasUsed(), "Somebody may be paying that address right now")
        let other = try await LiveWallet(net.wallet(Vault(store: MemoryStore(), suite: freshSuite())))
        try await other.create(password: password)
        _ = try await other.deposit(coin: "USDC", network: WalletNetwork(.base))
        #expect(await other.hasHistory())
    }

    /// What can't be read, and what nobody has a name for, is not nothing.
    @Test func anEmptyLookWithHolesIsNotAnEmptyWallet() async throws {
        let live = try await LiveWallet(net.wallet(Vault(store: MemoryStore(), suite: freshSuite())))
        try await live.create(password: password)
        net.holdings = ["nep141:nobody.knows": 5]
        let home = model(live)
        await home.refresh()
        #expect(home.held.isEmpty)
        #expect(await home.wasUsed())
    }

    /// A reinstall forgets what the wallet did.
    @Test func aWalletFromBeforeCountsAsUsed() async throws {
        net.holdings = [:]
        _ = try await vault().restore(phrase: phrase, password: password)
        let live = try await LiveWallet(net.wallet(Vault(store: store, suite: freshSuite()), folder: folder))
        #expect(live.isLeftover)
        try await live.unlock(.faceID)
        #expect(await live.hasHistory())
    }

    // MARK: The check of the seed phrase

    @Test func threeRightWordsMarkItAndOneWrongDoesNot() async throws {
        let before = UserDefaults.standard.bool(forKey: Backup.key)
        defer { Backup.note(isWritten: before) }
        Backup.note(isWritten: false)
        let words = phrase.split(separator: " ").map(String.init), backup = BackupModel()
        backup.show(words)
        backup.check()
        await backup.pick(try #require(backup.question).answer)
        let second = try #require(backup.question)
        await backup.pick(try #require(second.choices.first { $0 != second.answer }))
        #expect(backup.step == .wrong(second.number) && !UserDefaults.standard.bool(forKey: Backup.key))
        backup.seeAgain()
        backup.check()
        for _ in 0..<3 {
            #expect(!UserDefaults.standard.bool(forKey: Backup.key))
            await backup.pick(try #require(backup.question).answer)
        }
        #expect(backup.step == .done && UserDefaults.standard.bool(forKey: Backup.key))
        backup.close()
        #expect(backup.words.isEmpty && backup.questions.isEmpty)
    }

    @Test func theQuestionsAreAboutThePaper() {
        let words = phrase.split(separator: " ").map(String.init)
        for _ in 0..<300 {
            let questions = BackupModel.questions(about: words)
            #expect(questions.count == 3 && questions.map(\.number) == Set(questions.map(\.number)).sorted())
            for question in questions {
                #expect(question.answer == words[question.number - 1])
                #expect(question.choices.count == 4 && Set(question.choices).count == 4 && question.choices.contains(question.answer))
            }
        }
        // The same word twice is still one choice.
        for question in BackupModel.questions(about: Array(repeating: "abandon", count: 11) + ["about"]) {
            #expect(Set(question.choices) == ["abandon", "about"] && question.choices.count == 2)
        }
    }
}
