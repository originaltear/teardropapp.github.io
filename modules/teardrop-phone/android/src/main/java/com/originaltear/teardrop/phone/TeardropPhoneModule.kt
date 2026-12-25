package com.originaltear.teardrop.phone

import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TeardropPhoneModule : Module() {
  private val main = Handler(Looper.getMainLooper())

  override fun definition() = ModuleDefinition {
    Name("TeardropPhone")
    Events("onShortcut")

    OnCreate {
      Shortcuts.onPicked = { sendEvent("onShortcut") }
    }
    OnDestroy {
      Shortcuts.onPicked = null
    }

    Function("takeShortcut") {
      return@Function Shortcuts.take()
    }

    Function("setHidden") { on: Boolean ->
      val activity = appContext.currentActivity
      main.post { Cover.set(on, activity) }
      return@Function null
    }

    Function("uncover") {
      main.post { Cover.remove() }
      return@Function null
    }
  }
}
