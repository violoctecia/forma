// The window of Forma.app. It starts the built-in server, shows its page in the
// system's own web view and stops the server on quit.
//   FORMA_PORT, FORMA_DATA_DIR, FORMA_LOG  another address and files, for tests
//   FORMA_RELEASES  another address of the latest release, for tests
import AppKit
import CryptoKit
import WebKit

let russian = Locale.preferredLanguages.first?.range(of: "^(ru|uk|be)\\b", options: .regularExpression) != nil
func t(_ en: String, _ ru: String) -> String { russian ? ru : en }

let environment = ProcessInfo.processInfo.environment
let port = environment["FORMA_PORT"].flatMap(Int.init) ?? 5194
let address = URL(string: "http://127.0.0.1:\(port)/")!
let home = FileManager.default.homeDirectoryForCurrentUser
let logFile = environment["FORMA_LOG"].map { URL(filePath: $0) }
  ?? home.appending(path: "Library/Logs/Forma.log")

// MARK: Server

@MainActor
final class Server {
  enum Failure: Error { case portTaken, stopped(String) }
  private var process: Process?
  private var failures = 0
  private var stopping = false
  // Set when a Forma started from the terminal already answers. It is not ours to stop.
  private(set) var attached = false
  var onReady: () -> Void = {}
  var onFailure: (Failure) -> Void = { _ in }

  func start() {
    stopping = false
    Task {
      if await answers() {
        attached = true
        onReady()
        watch()
      } else {
        attached = false
        launch()
      }
    }
  }
  func retry() {
    failures = 0
    start()
  }

  private func launch() {
    guard !stopping else { return }
    let resources = Bundle.main.resourceURL!
    var values = environment
    values["FORMA_APP"] = "1"
    if values["FORMA_DATA_DIR"] == nil {
      values["FORMA_DATA_DIR"] = home.appending(path: "Library/Application Support/Forma").path
    }
    FileManager.default.createFile(
      atPath: logFile.path, contents: nil, attributes: [.posixPermissions: 0o600])
    let log = try? FileHandle(forWritingTo: logFile)
    let next = Process()
    next.executableURL = Bundle.main.url(forAuxiliaryExecutable: "forma-server")
    next.arguments = [
      "--disable-warning=ExperimentalWarning",
      resources.appending(path: "server/server.js").path,
      resources.appending(path: "page").path, String(port),
    ]
    next.environment = values
    next.currentDirectoryURL = home
    // The server stops when this pipe closes, so it never outlives a crashed app.
    next.standardInput = Pipe()
    next.standardOutput = log ?? FileHandle.nullDevice
    next.standardError = log ?? FileHandle.nullDevice
    next.terminationHandler = { ended in
      let status = ended.terminationStatus
      Task { @MainActor in self.ended(status) }
    }
    do { try next.run() } catch { return onFailure(.stopped(error.localizedDescription)) }
    process = next
    Task {
      while process === next {
        if await answers() {
          failures = 0
          return onReady()
        }
        try? await Task.sleep(for: .milliseconds(50))
      }
    }
  }

  private func ended(_ status: Int32) {
    process = nil
    if stopping { return }
    if status == 98 { return onFailure(.portTaken) }
    failures += 1
    if failures >= 3 {
      let log = (try? String(contentsOf: logFile, encoding: .utf8)) ?? ""
      return onFailure(.stopped(String(log.suffix(500)).trimmingCharacters(in: .whitespacesAndNewlines)))
    }
    let delay = 500 * (1 << (failures - 1))
    Task {
      try? await Task.sleep(for: .milliseconds(delay))
      if !stopping { start() }
    }
  }

  // The other Forma can be stopped or restarted while the window is open.
  private func watch() {
    Task {
      var silent = 0
      while attached && !stopping {
        try? await Task.sleep(for: .seconds(3))
        silent = await answers() ? 0 : silent + 1
        if silent == 4 { return start() }
      }
    }
  }

  private func answers() async -> Bool {
    var request = URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData)
    request.timeoutInterval = 2
    guard let (data, _) = try? await URLSession.shared.data(for: request) else { return false }
    return String(decoding: data, as: UTF8.self).contains("<title>Forma")
  }

  // Answers that would be cut by quitting.
  func running() async -> Int {
    guard process != nil else { return 0 }
    var request = URLRequest(url: address.appending(path: "__forma/sessions"))
    request.httpMethod = "POST"
    request.timeoutInterval = 2
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("1", forHTTPHeaderField: "X-Forma")
    request.setValue("http://127.0.0.1:\(port)", forHTTPHeaderField: "Origin")
    request.httpBody = Data(#"{"action":"running"}"#.utf8)
    guard let (data, _) = try? await URLSession.shared.data(for: request),
      let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return 0 }
    return answer["running"] as? Int ?? 0
  }

  func stop() async {
    stopping = true
    guard let process, process.isRunning else { return }
    process.terminate()
    for _ in 0..<50 where process.isRunning { try? await Task.sleep(for: .milliseconds(100)) }
    if process.isRunning { kill(process.processIdentifier, SIGKILL) }
  }
}

// MARK: Updates

// Looks for a new release on GitHub, downloads and checks it. The app replaces
// itself only when it quits, so an update never cuts an answer.
@MainActor
final class Updates {
  enum Found { case latest, ready(String), failed }
  private struct Release: Decodable {
    struct Asset: Decodable { let name: String, browser_download_url: URL, digest: String? }
    let tag_name: String, assets: [Asset]
  }
  private struct Broken: Error {}
  static let page = URL(string: "https://github.com/violoctecia/forma/releases/latest")!
  private let address = environment["FORMA_RELEASES"].flatMap(URL.init)
    ?? URL(string: "https://api.github.com/repos/violoctecia/forma/releases/latest")!
  let current = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
  private let app = Bundle.main.bundleURL
  private var folder: URL { app.deletingLastPathComponent() }
  private var next: URL { folder.appending(path: ".Forma.app.update") }
  private var checking: Task<Found, Never>?
  private(set) var ready: String?
  var onReady: (String) -> Void = { _ in }

  func watch() {
    Task {
      try? await Task.sleep(for: .seconds(15))
      while true {
        _ = await check()
        try? await Task.sleep(for: .seconds(3600))
      }
    }
  }
  func check() async -> Found {
    if let checking { return await checking.value }
    let task = Task { await look() }
    checking = task
    defer { checking = nil }
    return await task.value
  }

  private func look() async -> Found {
    do {
      var request = URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData)
      request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
      let (data, answer) = try await URLSession.shared.data(for: request)
      guard (answer as? HTTPURLResponse)?.statusCode == 200 else { throw Broken() }
      let release = try JSONDecoder().decode(Release.self, from: data)
      let version = String(release.tag_name.trimmingPrefix("v"))
      if version == ready { return .ready(version) }
      guard version.compare(current, options: .numeric) == .orderedDescending else { return .latest }
      guard let file = release.assets.first(where: { $0.name == "Forma.dmg" }) else { throw Broken() }
      try await prepare(file, version)
      ready = version
      onReady(version)
      return .ready(version)
    } catch {
      return .failed
    }
  }

  // Puts the checked new app next to this one.
  private func prepare(_ file: Release.Asset, _ version: String) async throws {
    // Opened right from the disk image, or from a folder of another person.
    guard FileManager.default.isWritableFile(atPath: folder.path) else { throw Broken() }
    let work = FileManager.default.temporaryDirectory.appending(path: "forma-update-" + UUID().uuidString)
    let image = work.appending(path: "Forma.dmg"), disk = work.appending(path: "disk")
    try FileManager.default.createDirectory(at: disk, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: work) }
    let (loaded, answer) = try await URLSession.shared.download(from: file.browser_download_url)
    try FileManager.default.moveItem(at: loaded, to: image)
    guard (answer as? HTTPURLResponse)?.statusCode == 200 else { throw Broken() }
    let digest = try await Task.detached {
      SHA256.hash(data: try Data(contentsOf: image, options: .mappedIfSafe))
        .map { String(format: "%02x", $0) }.joined()
    }.value
    guard file.digest == "sha256:" + digest else { throw Broken() }

    try await run(
      "/usr/bin/hdiutil", "attach", image.path, "-mountpoint", disk.path, "-nobrowse", "-readonly",
      "-noautoopen")
    do {
      try? FileManager.default.removeItem(at: next)
      try await run("/usr/bin/ditto", disk.appending(path: "Forma.app").path, next.path)
      try await run("/usr/bin/codesign", "--verify", "--deep", "--strict", next.path)
      let info = NSDictionary(contentsOf: next.appending(path: "Contents/Info.plist"))
      guard info?["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier,
        info?["CFBundleShortVersionString"] as? String == version
      else { throw Broken() }
    } catch {
      try? FileManager.default.removeItem(at: next)
      try? await run("/usr/bin/hdiutil", "detach", disk.path, "-force")
      throw error
    }
    try? await run("/usr/bin/hdiutil", "detach", disk.path, "-force")
  }
  private func run(_ tool: String, _ arguments: String...) async throws {
    let process = Process()
    process.executableURL = URL(filePath: tool)
    process.arguments = arguments
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    let status = try await withCheckedThrowingContinuation {
      (done: CheckedContinuation<Int32, Error>) in
      process.terminationHandler = { done.resume(returning: $0.terminationStatus) }
      do { try process.run() } catch { done.resume(throwing: error) }
    }
    guard status == 0 else { throw Broken() }
  }

  // The last step before the app quits. The old one comes back if the new one
  // cannot take its place.
  func install() throws {
    let files = FileManager.default
    // Someone may have put another version here while this one was running.
    let info = NSDictionary(contentsOf: app.appending(path: "Contents/Info.plist"))
    guard ready != nil, info?["CFBundleShortVersionString"] as? String == current else { return }
    let old = folder.appending(path: ".Forma.app.old")
    try? files.removeItem(at: old)
    try files.moveItem(at: app, to: old)
    do {
      try files.moveItem(at: next, to: app)
    } catch {
      try files.moveItem(at: old, to: app)
      throw error
    }
    ready = nil
    try? files.removeItem(at: old)
  }
  // macOS opens only one Forma at a time, so the new one waits for this to end.
  func reopen() {
    let shell = Process()
    shell.executableURL = URL(filePath: "/bin/sh")
    shell.arguments = [
      "-c", "while kill -0 $0 2>/dev/null; do sleep 0.1; done; exec /usr/bin/open \"$1\"",
      String(ProcessInfo.processInfo.processIdentifier), app.path,
    ]
    try? shell.run()
  }
}

// MARK: Wheel

// WebKit jumps by a whole step for every click of a mouse wheel, where Chrome slides. This
// turns a step into small moves, one for each frame. A trackpad and a Magic Mouse send such
// moves themselves and go straight to the page.
final class PageView: WKWebView {
  // The size of one line for a wheel, in WebKit and Chrome alike.
  private let line = 40.0
  // In this time about two thirds of the way is done.
  private let pace = 0.055
  private var left = CGVector.zero
  private var step: CGEvent?
  private var link: CADisplayLink?
  private var last = 0.0

  override func scrollWheel(with event: NSEvent) {
    guard !event.hasPreciseScrollingDeltas, event.momentumPhase.isEmpty,
      event.modifierFlags.isDisjoint(with: [.command, .control]),
      !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
      let copy = event.cgEvent?.copy()
    else {
      stop()
      return super.scrollWheel(with: event)
    }
    let x = event.scrollingDeltaX * line, y = event.scrollingDeltaY * line
    // A turn back starts at once, without finishing the way there.
    left.dx = left.dx * x < 0 ? x : left.dx + x
    left.dy = left.dy * y < 0 ? y : left.dy + y
    // Without a window, the place in an event is read as is. The page takes it from there.
    for field: UInt32 in [51, 91, 92] {
      copy.setIntegerValueField(CGEventField(rawValue: field)!, value: 0)
    }
    copy.location = CGPoint(
      x: event.locationInWindow.x,
      y: (NSScreen.screens.first?.frame.height ?? 0) - event.locationInWindow.y)
    step = copy
    guard link == nil else { return }
    last = CACurrentMediaTime()
    link = displayLink(target: self, selector: #selector(move))
    link?.add(to: .main, forMode: .common)
  }
  @objc private func move(_ link: CADisplayLink) {
    let now = CACurrentMediaTime(), part = 1 - exp((last - now) / pace)
    last = now
    // Whole pixels, or slow text trembles. The last ones go together.
    func take(_ rest: inout CGFloat) -> CGFloat {
      let way = abs(rest) < 2 ? rest.rounded() : (rest * part).rounded(.awayFromZero)
      rest = abs(rest) < 2 ? 0 : rest - way
      return way
    }
    let x = take(&left.dx), y = take(&left.dy)
    if x != 0 || y != 0, let event = step?.copy() {
      event.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
      event.setIntegerValueField(.scrollWheelEventPointDeltaAxis1, value: Int64(y))
      event.setIntegerValueField(.scrollWheelEventPointDeltaAxis2, value: Int64(x))
      event.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1, value: y / 10)
      event.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2, value: x / 10)
      if let small = NSEvent(cgEvent: event) { super.scrollWheel(with: small) }
    }
    if left == .zero { stop() }
  }
  private func stop() {
    link?.invalidate()
    link = nil
    left = .zero
  }
}

// MARK: Window

@MainActor
final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate,
  WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler
{
  private let server = Server()
  private let updates = Updates()
  private var updating = false
  private var window: NSWindow!
  private var web: WKWebView!
  private var color: NSKeyValueObservation?
  private var loaded = false
  private var pressed: NSEvent?
  private var passing = false
  private var holding = false

  func applicationDidFinishLaunching(_: Notification) {
    UserDefaults.standard.register(defaults: ["zoom": 1.0])
    NSApp.mainMenu = menu()
    openWindow()
    server.onReady = { [self] in
      // After a restart the page reconnects by itself and keeps what was typed.
      if !loaded { web.load(URLRequest(url: address)) }
      loaded = true
    }
    server.onFailure = { [self] failure in Task { await report(failure) } }
    server.start()
    updates.onReady = { [self] _ in offerUpdate() }
    updates.watch()
  }

  private func openWindow() {
    let configuration = WKWebViewConfiguration()
    configuration.preferences.isElementFullscreenEnabled = true
    // Tab reaches buttons in the page, as it does in Chrome.
    configuration.preferences.tabFocusesLinks = true
    configuration.userContentController.add(self, name: "bar")
    configuration.userContentController.add(self, name: "update")
    web = PageView(frame: .zero, configuration: configuration)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsMagnification = false
    web.pageZoom = UserDefaults.standard.double(forKey: "zoom")
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1320, height: 860),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.title = "Forma"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    // An empty toolbar makes the title bar as tall as the header of a chat.
    window.toolbar = NSToolbar()
    window.toolbarStyle = .unified
    window.titlebarSeparatorStyle = .none
    window.isReleasedWhenClosed = false
    window.minSize = NSSize(width: 420, height: 360)
    window.tabbingMode = .disallowed
    window.contentView = web
    updateStrip()
    window.delegate = self
    window.center()
    window.setFrameAutosaveName("Forma")
    // The empty window and an overscrolled page take the color of the chosen theme.
    if let saved = UserDefaults.standard.array(forKey: "background") as? [Double], saved.count == 3 {
      paint(NSColor(srgbRed: saved[0], green: saved[1], blue: saved[2], alpha: 1))
    }
    color = web.observe(\.underPageBackgroundColor) { [weak self] web, _ in
      MainActor.assumeIsolated {
        // Until the page is drawn, this is the color of macOS.
        guard let self, self.loaded, !web.isLoading, let color = web.underPageBackgroundColor.usingColorSpace(.sRGB)
        else { return }
        self.window.backgroundColor = color
        self.tintButtons(color)
        UserDefaults.standard.set(
          [color.redComponent, color.greenComponent, color.blueComponent].map(Double.init),
          forKey: "background")
      }
    }
    watchPresses()
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(web)
    NSApp.activate()
  }
  // The page leaves room for the window buttons, which full screen hides.
  private func updateStrip(fullScreen: Bool = false) {
    window.toolbar?.isVisible = !fullScreen
    let height = fullScreen ? 0 : barHeight / web.pageZoom
    let buttons = (window.standardWindowButton(.zoomButton)?.frame.maxX ?? 0) / web.pageZoom
    let script = """
      document.documentElement.style.setProperty('--strip', '\(height)px');
      document.documentElement.style.setProperty('--buttons', '\(max(0, buttons - 60))px');
      document.documentElement.classList.toggle('titled', \(height > 0));
      """
    let controller = web.configuration.userContentController
    controller.removeAllUserScripts()
    controller.addUserScript(
      WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web.evaluateJavaScript(script)
  }
  private var barHeight: Double { window.frame.height - window.contentLayoutRect.height }
  func windowWillEnterFullScreen(_: Notification) { updateStrip(fullScreen: true) }
  func windowDidFailToEnterFullScreen(_: NSWindow) { updateStrip() }
  func windowDidExitFullScreen(_: Notification) { updateStrip() }

  func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
    switch message.body as? String {
    case "press": holding = passing
    case "install": restart()
    case "zoom":
      switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
      case "Minimize": window.performMiniaturize(nil)
      case "None": break
      default: window.performZoom(nil)
      }
    default: break
    }
  }
  // macOS keeps every press on the bar for itself, buttons of the page included.
  // A window behind others is the exception: there the press only moves or raises it.
  private func watchPresses() {
    let kinds: NSEvent.EventTypeMask = [.leftMouseDown, .leftMouseDragged, .leftMouseUp]
    NSEvent.addLocalMonitorForEvents(matching: kinds) { [weak self] event in
      guard let self, event.window === self.window else { return event }
      if event.type == .leftMouseDown {
        let point = event.locationInWindow
        let lights = (self.window.standardWindowButton(.zoomButton)?.frame.maxX ?? 0) + 8
        self.pressed = event
        self.holding = false
        self.passing =
          self.window.isKeyWindow && !self.window.styleMask.contains(.fullScreen)
          && self.window.frame.height - point.y < self.barHeight && point.x > lights
          // The edge resizes the window.
          && self.window.frame.height - point.y > 4 && point.x < self.window.frame.width - 4
      }
      guard self.passing else { return event }
      switch event.type {
      case .leftMouseDown: self.web.mouseDown(with: event)
      case .leftMouseDragged:
        if self.holding { self.moveWindow(event) } else { self.web.mouseDragged(with: event) }
      default:
        self.passing = false
        self.web.mouseUp(with: event)
      }
      return nil
    }
  }
  private func moveWindow(_ event: NSEvent) {
    guard let from = pressed else { return }
    let a = from.locationInWindow, b = event.locationInWindow
    // A hand trembles in the middle of a double click.
    if hypot(a.x - b.x, a.y - b.y) < 3 { return }
    passing = false
    holding = false
    // The system takes over the mouse, so the page would never see it released.
    // Outside the window this is not a click, which would close an open dialog.
    if let released = NSEvent.mouseEvent(
      with: .leftMouseUp, location: NSPoint(x: -9, y: -9), modifierFlags: [], timestamp: event.timestamp,
      windowNumber: window.windowNumber, context: nil, eventNumber: from.eventNumber,
      clickCount: 1, pressure: 0)
    {
      web.mouseUp(with: released)
    }
    window.performDrag(with: from)
  }
  // The page can be light while macOS is dark. Only the buttons follow the page, or
  // the page would no longer see the theme of macOS.
  private func tintButtons(_ color: NSColor) {
    let light = color.brightnessComponent > 0.5
    window.standardWindowButton(.closeButton)?.superview?.appearance =
      NSAppearance(named: light ? .aqua : .darkAqua)
  }
  private func paint(_ color: NSColor) {
    window.backgroundColor = color
    tintButtons(color)
    web.underPageBackgroundColor = color
  }

  // Dialogs and quitting wait for an answer inside AppKit. Started from a task,
  // they would hold up every other one, so they start from the run loop.
  private func outsideTasks(_ work: @escaping @MainActor () -> Void) {
    RunLoop.main.perform(inModes: [.common]) { MainActor.assumeIsolated(work) }
  }
  private func ask(_ alert: NSAlert) async -> Bool {
    await withCheckedContinuation { answer in
      outsideTasks {
        NSApp.activate()
        answer.resume(returning: alert.runModal() == .alertFirstButtonReturn)
      }
    }
  }
  private func report(_ failure: Server.Failure) async {
    let alert = NSAlert()
    alert.alertStyle = .critical
    switch failure {
    case .portTaken:
      alert.messageText = t("Forma cannot start", "Forma не может запуститься")
      alert.informativeText = t(
        "Another program uses port \(port). Close it and try again.",
        "Порт \(port) занят другой программой. Закрой её и попробуй ещё раз.")
    case .stopped(let log):
      alert.messageText = t("Forma has stopped", "Forma остановилась")
      alert.informativeText =
        (log.isEmpty ? "" : log + "\n\n") + t("Log: ", "Журнал: ") + "~/Library/Logs/Forma.log"
    }
    alert.addButton(withTitle: t("Try Again", "Повторить"))
    alert.addButton(withTitle: t("Quit", "Завершить"))
    if await ask(alert) {
      server.retry()
    } else {
      outsideTasks { NSApp.terminate(nil) }
    }
  }

  // MARK: Update

  private func offerUpdate() {
    guard let version = updates.ready else { return }
    web.evaluateJavaScript(
      "window.formaUpdate = '\(version.filter { $0.isNumber || $0 == "." })'; dispatchEvent(new Event('forma-update'))")
  }
  func webView(_: WKWebView, didFinish _: WKNavigation!) { offerUpdate() }
  private func restart() {
    guard updates.ready != nil else { return }
    updating = true
    outsideTasks { NSApp.terminate(nil) }
  }
  @objc private func checkForUpdates() {
    Task {
      let found = await updates.check()
      let alert = NSAlert()
      switch found {
      case .latest:
        alert.messageText = t("You have the latest Forma", "У тебя последняя версия Forma")
        alert.informativeText = t("Version \(updates.current)", "Версия \(updates.current)")
        _ = await ask(alert)
      case .ready(let version):
        alert.messageText = t("Forma \(version) is ready", "Forma \(version) готова")
        alert.informativeText = t(
          "Forma restarts to update. Chats and drafts stay.",
          "Для обновления Forma перезапустится. Чаты и черновики останутся.")
        alert.addButton(withTitle: t("Restart and Update", "Перезапустить и обновить"))
        alert.addButton(withTitle: t("Later", "Позже"))
        if await ask(alert) { restart() }
      case .failed:
        alert.messageText = t("Could not update Forma", "Не удалось обновить Forma")
        alert.informativeText = t(
          "Check your internet connection, or download the new version yourself.",
          "Проверь интернет или скачай новую версию вручную.")
        alert.addButton(withTitle: t("Open the Download Page", "Открыть страницу загрузки"))
        alert.addButton(withTitle: t("Cancel", "Отмена"))
        if await ask(alert) { NSWorkspace.shared.open(Updates.page) }
      }
    }
  }

  // MARK: Life of the app

  // Closing the window leaves the answers running, as in other Mac apps.
  func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }
  func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows visible: Bool) -> Bool {
    if !visible { window.makeKeyAndOrderFront(nil) }
    return true
  }
  func applicationSupportsSecureRestorableState(_: NSApplication) -> Bool { true }
  func applicationShouldTerminate(_: NSApplication) -> NSApplication.TerminateReply {
    Task {
      let running = await server.running()
      if running > 0 {
        let alert = NSAlert()
        alert.messageText = t("Quit while an answer is running?", "Завершить, пока идёт ответ?")
        alert.informativeText = t(
          "Answers running now: \(running). Quitting stops them. Close the window instead to let them finish.",
          "Сейчас отвечают чаты: \(running). Завершение остановит их. Чтобы они доработали, просто закрой окно.")
        alert.addButton(withTitle: t("Cancel", "Отмена"))
        alert.addButton(withTitle: t("Stop and Quit", "Остановить и завершить"))
        if await ask(alert) {
          updating = false
          return NSApp.reply(toApplicationShouldTerminate: false)
        }
      }
      // The page saves the last typed words when it goes away.
      _ = try? await web.evaluateJavaScript("dispatchEvent(new Event('pagehide')), 0")
      await server.stop()
      do {
        try updates.install()
      } catch {
        if updating { _ = await ask(NSAlert(error: error)) }
      }
      if updating { updates.reopen() }
      NSApp.reply(toApplicationShouldTerminate: true)
    }
    return .terminateLater
  }

  // MARK: Page

  private func ours(_ url: URL?) -> Bool {
    url?.scheme == address.scheme && url?.host() == address.host() && url?.port == address.port
  }
  private func openOutside(_ url: URL?) {
    guard let url, ["http", "https", "mailto"].contains(url.scheme ?? "") else { return }
    NSWorkspace.shared.open(url)
  }
  func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async
    -> WKNavigationActionPolicy
  {
    if action.shouldPerformDownload { return .download }
    let url = action.request.url
    if ours(url) || url?.scheme == "about" || url?.scheme == "blob" { return .allow }
    if action.targetFrame?.isMainFrame != false { openOutside(url) }
    return .cancel
  }
  func webView(
    _: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction,
    windowFeatures _: WKWindowFeatures
  ) -> WKWebView? {
    openOutside(action.request.url)
    return nil
  }
  func webViewWebContentProcessDidTerminate(_ web: WKWebView) { web.reload() }
  func webView(
    _: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
    initiatedBy _: WKFrameInfo, type: WKMediaCaptureType
  ) async -> WKPermissionDecision {
    // macOS still asks about the microphone itself.
    type == .microphone && origin.host == address.host() && origin.port == port ? .grant : .deny
  }
  func webView(
    _: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame _: WKFrameInfo
  ) async -> [URL]? {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    return await panel.beginSheetModal(for: window) == .OK ? panel.urls : nil
  }

  // MARK: Downloads

  func webView(_: WKWebView, navigationAction _: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }
  func download(_: WKDownload, decideDestinationUsing _: URLResponse, suggestedFilename name: String)
    async -> URL?
  {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = name
    panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
    guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return nil }
    // The panel has already asked about replacing. A download does not replace by itself.
    try? FileManager.default.removeItem(at: url)
    return url
  }
  func download(_: WKDownload, didFailWithError error: Error, resumeData _: Data?) {
    if (error as NSError).code == NSURLErrorCancelled { return }
    Task { _ = await ask(NSAlert(error: error)) }
  }

  // MARK: Menu

  @objc private func settings() {
    window.makeKeyAndOrderFront(nil)
    web.evaluateJavaScript("document.querySelector('.settings-button')?.click()")
  }
  // The page has the same shortcuts and gets the keys first. This is for a click in the menu.
  private func press(_ code: String, shift: Bool = false) {
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(web)
    web.evaluateJavaScript(
      "dispatchEvent(new KeyboardEvent('keydown', { code: '\(code)', metaKey: true, shiftKey: \(shift) })), 0")
  }
  @objc private func find() { press("KeyF") }
  @objc private func findNext() { press("KeyG") }
  @objc private func findPrevious() { press("KeyG", shift: true) }
  @objc private func reload() { web.reload() }
  @objc private func zoomIn() { zoom(web.pageZoom + 0.1) }
  @objc private func zoomOut() { zoom(web.pageZoom - 0.1) }
  @objc private func actualSize() { zoom(1) }
  private func zoom(_ value: Double) {
    web.pageZoom = min(2, max(0.6, value))
    UserDefaults.standard.set(web.pageZoom, forKey: "zoom")
    updateStrip(fullScreen: window.styleMask.contains(.fullScreen))
  }
  private func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
      let menu = NSMenu(title: title)
      menu.items = items
      let item = NSMenuItem()
      item.submenu = menu
      bar.addItem(item)
      return menu
    }
    func item(
      _ title: String, _ action: Selector?, _ key: String = "",
      _ modifiers: NSEvent.ModifierFlags = .command, mine: Bool = false
    ) -> NSMenuItem {
      let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = modifiers
      if mine { item.target = self }
      return item
    }
    _ = add("Forma", [
      item(t("About Forma", "О программе Forma"), #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
      item(t("Check for Updates…", "Проверить обновления…"), #selector(checkForUpdates), mine: true),
      .separator(),
      item(t("Settings…", "Настройки…"), #selector(settings), ",", mine: true),
      .separator(),
      item(t("Hide Forma", "Скрыть Forma"), #selector(NSApplication.hide(_:)), "h"),
      item(
        t("Hide Others", "Скрыть остальные"), #selector(NSApplication.hideOtherApplications(_:)), "h",
        [.command, .option]),
      item(t("Show All", "Показать все"), #selector(NSApplication.unhideAllApplications(_:))),
      .separator(),
      item(t("Quit Forma", "Завершить Forma"), #selector(NSApplication.terminate(_:)), "q"),
    ])
    _ = add(t("Edit", "Правка"), [
      item(t("Undo", "Отменить"), Selector(("undo:")), "z"),
      item(t("Redo", "Повторить"), Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item(t("Cut", "Вырезать"), #selector(NSText.cut(_:)), "x"),
      item(t("Copy", "Скопировать"), #selector(NSText.copy(_:)), "c"),
      item(t("Paste", "Вставить"), #selector(NSText.paste(_:)), "v"),
      item(
        t("Paste and Match Style", "Вставить без форматирования"),
        #selector(NSTextView.pasteAsPlainText(_:)), "v", [.command, .option, .shift]),
      item(t("Select All", "Выбрать все"), #selector(NSText.selectAll(_:)), "a"),
      .separator(),
      item(t("Find in Chat…", "Найти в чате…"), #selector(find), "f", mine: true),
      item(t("Find Next", "Найти далее"), #selector(findNext), "g", mine: true),
      item(
        t("Find Previous", "Найти ранее"), #selector(findPrevious), "g", [.command, .shift],
        mine: true),
    ])
    _ = add(t("View", "Вид"), [
      item(t("Reload", "Обновить"), #selector(reload), "r", mine: true),
      .separator(),
      item(t("Actual Size", "Обычный размер"), #selector(actualSize), "0", mine: true),
      item(t("Zoom In", "Увеличить"), #selector(zoomIn), "=", mine: true),
      item(t("Zoom Out", "Уменьшить"), #selector(zoomOut), "-", mine: true),
      .separator(),
      item(
        t("Enter Full Screen", "На весь экран"), #selector(NSWindow.toggleFullScreen(_:)), "f",
        [.command, .control]),
    ])
    NSApp.windowsMenu = add(t("Window", "Окно"), [
      item(t("Minimize", "Свернуть"), #selector(NSWindow.performMiniaturize(_:)), "m"),
      item(t("Zoom", "Изменить масштаб"), #selector(NSWindow.performZoom(_:))),
      item(t("Close", "Закрыть"), #selector(NSWindow.performClose(_:)), "w"),
    ])
    return bar
  }
}

MainActor.assumeIsolated {
  let delegate = App()
  NSApplication.shared.delegate = delegate
  NSApplication.shared.setActivationPolicy(.regular)
  NSApplication.shared.run()
}
