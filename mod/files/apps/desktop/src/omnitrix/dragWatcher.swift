// Omnitrix zero-permission macOS drag watcher & Mission Control guard.
//
// Watches global mouse + drag pasteboard change count (no Accessibility or Input Monitoring needed).
// Emits NDJSON lines on stdout:
//   {"event":"ready","hasNotch":true,"menuBarHeight":38}
//   {"event":"drag-start","x":512,"y":600}
//   {"event":"drag-end"}
//
// When `--clamp` is passed, holds the pointer `margin` pt below the menu bar while a content drag
// is horizontally over the notch/landing-shelf zone, preventing macOS Mission Control from opening
// while leaving menu bar icons to the left and right untouched.

import AppKit
import Carbon
import CoreGraphics
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

// MARK: - Options

var clampEnabled = false
var margin: CGFloat = 6
var pad: CGFloat = 48
var parentPid: pid_t = 0

do {
    var args = CommandLine.arguments.dropFirst().makeIterator()
    func number(_ flag: String) -> Double {
        guard let raw = args.next(), let value = Double(raw) else {
            exit(2)
        }
        return value
    }
    while let arg = args.next() {
        switch arg {
        case "--clamp": clampEnabled = true
        case "--margin": margin = max(4, CGFloat(number(arg)))
        case "--pad": pad = max(0, CGFloat(number(arg)))
        case "--parent-pid": parentPid = pid_t(max(0, Int32(number(arg))))
        default: break
        }
    }
}

func emit(_ json: String) {
    print(json)
}

// MARK: - Geometry (Cocoa global coordinates: origin bottom-left of main display, y up)

struct Geometry {
    let screen: NSScreen
    let hasNotch: Bool
    let notch: CGRect
    let zoneMinX: CGFloat
    let zoneMaxX: CGFloat
    let menuBarHeight: CGFloat
    let floorY: CGFloat

    static func current() -> Geometry {
        let screens = NSScreen.screens
        let notched = screens.first { $0.safeAreaInsets.top > 0 && $0.auxiliaryTopLeftArea != nil }
        let screen = notched ?? screens.first ?? NSScreen.main!
        let frame = screen.frame
        let fromVisible = frame.maxY - screen.visibleFrame.maxY
        let menuBar = max(screen.safeAreaInsets.top, fromVisible, 24)
        let notch: CGRect
        if let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea, right.minX > left.maxX {
            notch = CGRect(x: left.maxX, y: frame.maxY - menuBar, width: right.minX - left.maxX, height: menuBar)
        } else {
            notch = CGRect(x: frame.midX - 110, y: frame.maxY - menuBar, width: 220, height: menuBar)
        }
        return Geometry(
            screen: screen,
            hasNotch: notched != nil,
            notch: notch,
            zoneMinX: notch.minX - pad,
            zoneMaxX: notch.maxX + pad,
            menuBarHeight: menuBar,
            floorY: frame.maxY - menuBar - margin
        )
    }

    func inZoneX(_ p: CGPoint) -> Bool { p.x >= zoneMinX && p.x < zoneMaxX }
    func onScreen(_ p: CGPoint) -> Bool {
        let f = screen.frame
        return p.x >= f.minX && p.x < f.maxX && p.y >= f.minY && p.y <= f.maxY + 1
    }
    func floorPoint(for p: CGPoint) -> CGPoint? {
        guard onScreen(p), inZoneX(p), p.y > floorY else { return nil }
        return CGPoint(x: p.x, y: floorY)
    }
}

var geometry = Geometry.current()

// MARK: - Drag pasteboard (fresh change count; macOS 27 needs PasteboardSynchronize)

let pasteboardRef: Pasteboard? = {
    var ref: Pasteboard?
    let status = PasteboardCreate(NSPasteboard.Name.drag.rawValue as CFString, &ref)
    return status == noErr ? ref : nil
}()

func dragChangeCount() -> Int {
    if let pasteboardRef { _ = PasteboardSynchronize(pasteboardRef) }
    return NSPasteboard(name: .drag).changeCount
}

/// The Dock drags with its own pasteboard; while it drags it shows a window at layer >= 500.
func dockDragActive() -> Bool {
    guard let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first?.processIdentifier,
          let list = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]]
    else { return false }
    return list.contains {
        ($0[kCGWindowOwnerPID as String] as? pid_t) == dock && (($0[kCGWindowLayer as String] as? Int) ?? 0) >= 500
    }
}

// MARK: - Pointer clamp

func warp(to p: CGPoint) {
    guard let mainHeight = NSScreen.screens.first?.frame.maxY else { return }
    _ = CGWarpMouseCursorPosition(CGPoint(x: p.x, y: mainHeight - p.y))
    CGAssociateMouseAndMouseCursorPosition(1)
}

// MARK: - Drag state machine

enum Press { case none, pending, content }

var press = Press.none
var settledCount = dragChangeCount()
var pressCount = 0
var lastDockCheck = Date.distantPast
var activePollTimer: Timer?

func isNewDrag(_ count: Int) -> Bool { count != pressCount || count != settledCount }

func startActivePoll() {
    guard activePollTimer == nil else { return }
    let timer = Timer(timeInterval: 0.004, repeats: true) { _ in
        if NSEvent.pressedMouseButtons & 1 == 0 {
            released()
            return
        }
        moved()
    }
    RunLoop.main.add(timer, forMode: .common)
    activePollTimer = timer
}

func stopActivePoll() {
    activePollTimer?.invalidate()
    activePollTimer = nil
}

func pressed() {
    pressCount = dragChangeCount()
    press = .pending
    lastDockCheck = Date.distantPast
    startActivePoll()
}

func moved() {
    guard press == .pending || press == .content else { return }
    guard NSEvent.pressedMouseButtons & 1 == 1 else { released(); return }
    let p = NSEvent.mouseLocation
    if press == .pending {
        let count = dragChangeCount()
        if isNewDrag(count) {
            press = .content
            emit(String(format: "{\"event\":\"drag-start\",\"x\":%.0f,\"y\":%.0f}", p.x, p.y))
        } else if geometry.inZoneX(p), p.y > geometry.floorY - 90,
                  Date().timeIntervalSince(lastDockCheck) > 0.18 {
            lastDockCheck = Date()
            if dockDragActive() {
                press = .content
                emit(String(format: "{\"event\":\"drag-start\",\"x\":%.0f,\"y\":%.0f}", p.x, p.y))
            }
            return
        } else {
            return
        }
    }
    if clampEnabled, let target = geometry.floorPoint(for: p) {
        warp(to: target)
    }
}

func released() {
    let wasContent = (press == .content)
    settledCount = dragChangeCount()
    press = .none
    stopActivePoll()
    if wasContent {
        emit("{\"event\":\"drag-end\"}")
    }
}

// MARK: - Lifecycle

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

var monitors: [Any] = []
func addMonitor(_ mask: NSEvent.EventTypeMask, _ handler: @escaping (NSEvent) -> Void) {
    if let m = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: handler) { monitors.append(m) }
    if let m = NSEvent.addLocalMonitorForEvents(matching: mask, handler: { handler($0); return $0 }) { monitors.append(m) }
}

addMonitor(.leftMouseDown) { _ in if press == .none { pressed() } }
addMonitor(.leftMouseDragged) { _ in moved() }
addMonitor(.leftMouseUp) { _ in if press != .none { released() } }

// Lightweight 8 Hz idle backstop in case an app starts a drag without delivering leftMouseDown.
let idlePoll = Timer(timeInterval: 0.125, repeats: true) { _ in
    if press == .none, NSEvent.pressedMouseButtons & 1 == 1 {
        pressed()
    }
}
RunLoop.main.add(idlePoll, forMode: .common)

// Exit automatically if parent Electron process dies or closes stdin.
let stdinSource = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: .main)
stdinSource.setEventHandler {
    var buf = [UInt8](repeating: 0, count: 64)
    let n = read(STDIN_FILENO, &buf, buf.count)
    if n <= 0 { finish() }
}
stdinSource.resume()

let parentWatchTimer: Timer? = parentPid > 1 ? Timer(timeInterval: 2.0, repeats: true) { _ in
    if kill(parentPid, 0) != 0 && errno == ESRCH {
        finish()
    }
} : nil
if let parentWatchTimer {
    RunLoop.main.add(parentWatchTimer, forMode: .common)
}

NotificationCenter.default.addObserver(
    forName: NSApplication.didChangeScreenParametersNotification,
    object: nil,
    queue: .main
) { _ in
    geometry = Geometry.current()
}

func finish() -> Never {
    monitors.forEach { NSEvent.removeMonitor($0) }
    stopActivePoll()
    idlePoll.invalidate()
    parentWatchTimer?.invalidate()
    CGAssociateMouseAndMouseCursorPosition(1)
    exit(0)
}

signal(SIGINT, SIG_IGN)
signal(SIGTERM, SIG_IGN)
let sigint = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
sigint.setEventHandler { finish() }
sigint.resume()
let sigterm = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
sigterm.setEventHandler { finish() }
sigterm.resume()

emit(String(
    format: "{\"event\":\"ready\",\"hasNotch\":%@,\"menuBarHeight\":%.0f,\"clamp\":%@}",
    geometry.hasNotch ? "true" : "false",
    geometry.menuBarHeight,
    clampEnabled ? "true" : "false"
))

app.run()
