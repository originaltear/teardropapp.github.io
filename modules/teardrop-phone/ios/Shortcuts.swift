import Foundation

/// What was picked on the app icon, until the app has asked for it. Once.
final class Shortcuts {
  static let shared = Shortcuts()

  var onPicked: (() -> Void)?
  private var picked: String?
  private let lock = NSLock()

  func put(_ name: String) {
    lock.lock()
    picked = name
    lock.unlock()
    onPicked?()
  }

  func take() -> String? {
    lock.lock()
    defer { lock.unlock() }
    let name = picked
    picked = nil
    return name
  }
}
