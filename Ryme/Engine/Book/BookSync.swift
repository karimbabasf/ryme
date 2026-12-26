import Foundation

/// The book of moves: every device of one wallet writes its own moves to Ryme's server, sealed, and reads what the others wrote, so that this app and the Telegram app show the
/// same activity and neither pays what the other may have paid already. The server sees a key it can't tie to the wallet, sealed records and their sizes, and how often they
/// change. docs/book-sync.md is the spec both apps follow. Nothing here is ever in the way of money or of a screen: without an answer the wallet goes on as it would without the book.
actor BookSync {
    /// A way to the server that reads at most so many bytes of an answer. A longer one is no answer, and the rest of it never comes in.
    typealias Door = @Sendable (_ most: Int) -> HTTP

    /// Connections of its own, no cookies and the same headers from everybody. A session shared with the points, which know the wallet, would tie the book to it.
    static let live = way()

    static func way(wait: TimeInterval = longestWait) -> Door {
        let configuration = URLSessionConfiguration.nameless
        // A request's own limit counts only silence, and starts again with every byte.
        configuration.timeoutIntervalForResource = wait
        let session = URLSession(configuration: configuration)
        return { HTTP.reading(session, cap: $0) }
    }

    /// The seconds an answer may take in all, however slowly it drips, because every request waits for the one before it. A whole book of a megabyte still fits on a slow phone line.
    static let longestWait: TimeInterval = 60

    /// Does the work and keeps the phone from putting the app to sleep meanwhile.
    typealias Awake = @Sendable (_ work: @escaping @Sendable () async -> Void) async -> Void

    /// Asks iOS for the time, which it gives for some seconds after the app was swiped away, and takes back by calling a second time.
    static let awake: Awake = { work in
        let over = DispatchSemaphore(value: 0)
        ProcessInfo.processInfo.performExpiringActivity(withReason: "A move goes into the book of moves") { isTakenBack in
            // It lasts as long as this call does.
            if isTakenBack { over.signal() } else { over.wait() }
        }
        await work()
        over.signal()
    }

    /// A no from the server, or an answer that can't be read. Every one of them means the same: not now.
    private struct NoAnswer: Error {}

    private let server: URL?, door: Door, awake: Awake, vault: Vault, store: ActivityStore
    private let now: @Sendable () -> ContinuousClock.Instant
    /// The open wallet's, once its points key is kept. A wallet from before points has one after it was opened once. `stay` says until when it is.
    private struct Mine { let account: String, keys: BookKeys, stay: Int }
    private var mine: Mine?
    /// The code the last answer brought, so the next request needs no extra trip.
    private var code: (text: String, came: ContinuousClock.Instant)?
    /// The last request in line. One at a time, because a code works once and a cursor goes forward once.
    private var turn: Task<Void, Never>?
    /// Goes up with every change here. The book hears of it once nothing came after it for a moment.
    private var changes = 0
    /// Goes up when the wallet is logged out of. What comes back late is kept nowhere.
    private var stay = 0
    private var lastRead: ContinuousClock.Instant?
    /// A move came in or changed, and nobody who shows the moves has heard of it.
    private var hasNews = false

    /// Twenty records a write, each at most what one text at the server's door may be.
    private static let most = 20, biggest = 16_384, codeLife: Duration = .seconds(240), pages = 50
    /// The longest answer read: a page is never more than the whole book, a megabyte of records and their names.
    static let longest = 2_097_152, longestCode = 1024
    /// How often the book is read while Home or Activity is in sight, and how long a change waits for the next one.
    static let turnInSight: Duration = .seconds(30), quiet: Duration = .milliseconds(300)

    init(server: URL?, door: @escaping Door, awake: @escaping Awake = BookSync.awake, vault: Vault, store: ActivityStore, now: @escaping @Sendable () -> ContinuousClock.Instant = { .now }) {
        (self.server, self.door, self.awake, self.vault, self.store, self.now) = (server, door, awake, vault, store, now)
        guard server != nil else { return }
        store.heard.withLock { $0 = { [weak self] isNew in Task { await self?.wrote(isNew: isNew) } } }
    }

    // MARK: When

    /// Brings in what the other devices wrote and sends what this one did. Once in 30 seconds, unless it is due now.
    func run(isDue: Bool = false) async {
        if !isDue, let lastRead, lastRead.duration(to: now()) < Self.turnInSight { return }
        // Until there are keys nothing was read, so the first look after that waits for no turn.
        guard await ready() != nil else { return }
        lastRead = now()
        guard (try? await pull()) != nil else { return }
        try? await push()
    }

    /// The same for whoever shows the moves. True when one came in or changed since they last asked, also when an opening or an approval brought it.
    func catchUp(isDue: Bool = false) async -> Bool {
        await run(isDue: isDue)
        defer { hasNews = false }
        return hasNews
    }

    /// Before money moves: what the other devices wrote, so that a payment they may have made already counts here too. What comes too late is still taken in.
    nonisolated func look(patience: Duration) async { await wait(patience) { try await self.pull() } }

    /// Before the wallet goes: what this device made and the book does not have yet.
    nonisolated func finish(patience: Duration) async { await wait(patience) { try await self.push() } }

    /// No longer than `patience`, and somebody who walks away waits not at all. The work goes on without them.
    private nonisolated func wait(_ patience: Duration, for work: @escaping @Sendable () async throws -> Void) async {
        guard server != nil else { return }
        let (ends, end) = AsyncStream.makeStream(of: Void.self)
        Task {
            try? await work()
            end.yield()
        }
        let late = Task {
            try? await Task.sleep(for: patience)
            end.yield()
        }
        _ = await ends.first { _ in true }
        late.cancel()
    }

    /// A move was written down here, or changed. A new one goes at once, beside its money: the other devices have to know of it even when this app is swiped away right after.
    private func wrote(isNew: Bool) async {
        changes += 1
        let mine = changes
        if isNew { return await awake { try? await self.push() } }
        try? await Task.sleep(for: Self.quiet)
        guard mine == changes else { return }
        try? await push()
    }

    /// With the wallet. What stood in line for it is not done any more, and the next one waits for none of it.
    func forget() {
        stay += 1
        (mine, code, lastRead, hasNews, turn) = (nil, nil, nil, false, nil)
    }

    // MARK: One turn

    /// What the other devices wrote since the last look, brought into the moves here.
    func pull() async throws { try await alone { try await self.read() } }

    /// What this device wrote that the book does not have yet.
    func push() async throws { try await alone { try await self.write() } }

    /// In a task of its own, so that whoever stops waiting stops nothing halfway.
    private func alone<T: Sendable>(_ work: @escaping @Sendable () async throws -> T) async throws -> T {
        let before = turn, here = stay
        let mine = Task {
            await before?.value
            // Asked for by a wallet that was logged out of since, it would be done with the keys of the next one.
            guard here == stay else { throw NoAnswer() }
            return try await work()
        }
        turn = Task { _ = try? await mine.value }
        return try await mine.value
    }

    private func ready() async -> Mine? {
        if let mine { return mine }
        let before = stay
        guard server != nil, let pass = await vault.points(), before == stay, let keys = try? BookKeys(pass.key) else { return nil }
        mine = Mine(account: pass.wallet, keys: keys, stay: stay)
        return mine
    }

    /// Throws once the wallet was logged out of. From then on nothing of it goes out and nothing that comes back is kept.
    private func stands(_ mine: Mine) throws { guard mine.stay == stay else { throw NoAnswer() } }

    private func read() async throws {
        guard let mine = await ready() else { return }
        var cursor = try await store.cursor(mine.account), left = Self.longest
        for _ in 0..<Self.pages {
            let (said, size) = try await ask(mine, "since", ["cursor": .string(String(cursor))], most: left)
            guard let next = said["cursor"]?.text.flatMap(Self.cursor), let found = said["records"]?.list else { throw NoAnswer() }
            // A record that does not open is not this wallet's, or not what its device sealed. It is passed over, never shown.
            let theirs = found.compactMap { one -> Activity? in
                guard let id = one["id"]?.text, let blob = one["blob"]?.text, let plain = mine.keys.open(blob, of: id) else { return nil }
                return Activity(record: plain, id: id, account: mine.account)
            }
            if try await store.takeIn(theirs, upTo: next, for: mine.account), mine.stay == stay { hasNews = true }
            // On only after a page that led further, and all of them together are no longer than a whole book can be. "There is more" costs a server nothing to say.
            guard said["more"]?.flag == true, next > cursor else { return }
            (cursor, left) = (next, left - size)
        }
    }

    /// The form the server gives a cursor and takes it back in. Any other one would make it refuse every request after this one.
    private static func cursor(_ text: String) -> Int? { text.utf8.count <= 15 && UInt128.areDigits(text) && (text == "0" || !text.hasPrefix("0")) ? Int(text) : nil }

    private func write() async throws {
        guard let mine = await ready() else { return }
        // The oldest first: a full book forgets what was written longest ago.
        let waiting = Array(try await store.all(mine.account).filter { $0.elsewhere != true && $0.inBook != $0.rev ?? 0 }.reversed())
        for start in stride(from: 0, to: waiting.count, by: Self.most) {
            let batch = waiting[start..<min(start + Self.most, waiting.count)]
            let records = try batch.compactMap { move -> JSON? in
                // A move in seven parts or more is too long with every signed quote, and the other devices have to know of it.
                for move in [move, move.withoutReceipts] {
                    let blob = try mine.keys.seal(move.record.data, of: move.bookID)
                    if blob.utf8.count <= Self.biggest { return ["id": .string(move.bookID), "blob": .string(blob)] }
                }
                // One too big all the same never goes, and is not tried again until it changes.
                return nil
            }
            if !records.isEmpty { _ = try await ask(mine, "put", ["records": .array(records)], most: Self.longest) }
            try await store.sent(Dictionary(batch.map { ($0.id, $0.rev ?? 0) }) { first, _ in first })
        }
    }

    /// One signed request, and how many bytes its answer had, of `most`. A code that got too old on the way gets one more try.
    private func ask(_ mine: Mine, _ action: String, _ more: [String: JSON], most: Int) async throws -> (said: JSON, size: Int) {
        guard let server else { throw NoAnswer() }
        let path = "book/\(action)"
        for isLast in [false, true] {
            // Before a code is taken: used for this wallet, the next one's would tie the two together.
            try stands(mine)
            let code = try await freshCode(server)
            try stands(mine)
            let body = more.merging(["book": .string(mine.keys.id), "code": .string(code)]) { $1 }.json.data
            var request = URLRequest(url: server.appending(path: path), timeoutInterval: 15)
            (request.httpMethod, request.httpBody) = ("POST", body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(try mine.keys.sign(path: "/" + path, body: body), forHTTPHeaderField: "X-Ryme-Signature")
            let (data, status) = try await door(most).send(request), said = try? JSON(data)
            try stands(mine)
            self.code = said?["code"]?.text.map { ($0, now()) }
            if status == 200, let said { return (said, data.count) }
            guard said?["error"]?.text == "code", !isLast else { break }
        }
        throw NoAnswer()
    }

    private func freshCode(_ server: URL) async throws -> String {
        let kept = code
        code = nil
        if let kept, kept.came.duration(to: now()) < Self.codeLife { return kept.text }
        let (data, status) = try await door(Self.longestCode).post(server.appending(path: "book/code"), [:])
        guard status == 200, let fresh = try JSON(data)["code"]?.text else { throw NoAnswer() }
        return fresh
    }
}
