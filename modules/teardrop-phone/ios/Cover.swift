import UIKit

/// Keeps the app's content out of the app switcher, and off the screen in the
/// moment between coming back and the lock being up. Only while the lock is on.
/// Everything here runs on the main thread.
final class Cover {
  static let shared = Cover()

  /// Never longer than this, whatever happens to the app's own code.
  private let atMost: TimeInterval = 1.5

  var on = false {
    didSet { if !on { remove() } }
  }
  private var views: [UIView] = []

  /// iOS takes its picture when the app has finished going to the background.
  func add() {
    guard on, views.isEmpty else { return }
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    for window in windows where !window.isHidden {
      let view = UIView(frame: window.bounds)
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      view.backgroundColor = UIColor(red: 13 / 255, green: 17 / 255, blue: 23 / 255, alpha: 1)
      window.addSubview(view)
      views.append(view)
    }
  }

  func removeSoon() {
    DispatchQueue.main.asyncAfter(deadline: .now() + atMost) { [weak self] in
      if UIApplication.shared.applicationState == .active { self?.remove() }
    }
  }

  func remove() {
    views.forEach { $0.removeFromSuperview() }
    views = []
  }
}
