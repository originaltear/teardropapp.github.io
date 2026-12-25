import ExpoModulesCore

public class TeardropPhoneModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TeardropPhone")
    Events("onShortcut")

    OnCreate {
      Shortcuts.shared.onPicked = { [weak self] in self?.sendEvent("onShortcut") }
    }
    OnDestroy {
      Shortcuts.shared.onPicked = nil
    }

    Function("takeShortcut") { () -> String? in
      return Shortcuts.shared.take()
    }

    Function("setHidden") { (on: Bool) in
      DispatchQueue.main.async { Cover.shared.on = on }
    }

    Function("uncover") {
      DispatchQueue.main.async { Cover.shared.remove() }
    }
  }
}
