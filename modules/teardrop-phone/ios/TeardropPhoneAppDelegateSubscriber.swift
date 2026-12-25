import ExpoModulesCore
import UIKit

public class TeardropPhoneAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  // Also when the shortcut is what started the app: iOS calls this right after
  // launching, before the app's own code is ready. That is why it is kept.
  public func application(
    _ application: UIApplication,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    Shortcuts.shared.put(shortcutItem.type)
    completionHandler(true)
  }

  public func applicationDidEnterBackground(_ application: UIApplication) {
    Cover.shared.add()
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    Cover.shared.removeSoon()
  }
}
