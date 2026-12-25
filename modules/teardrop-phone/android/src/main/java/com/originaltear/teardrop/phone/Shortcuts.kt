package com.originaltear.teardrop.phone

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** What was picked on the app icon, until the app has asked for it. Once. */
internal object Shortcuts {
  private var picked: String? = null
  var onPicked: (() -> Unit)? = null

  @Synchronized
  fun take(): String? = picked.also { picked = null }

  fun put(name: String) {
    synchronized(this) { picked = name }
    onPicked?.invoke()
  }
}

/**
 * Where the shortcuts lead. It only notes which one it was and opens the app
 * the usual way. If they led to the app's own screen, Android would remember
 * the shortcut as the reason that screen exists, and do it again whenever the
 * screen has to be made anew.
 */
class ShortcutActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (savedInstanceState == null) {
      intent?.action?.substringAfterLast('.')?.let { Shortcuts.put(it) }
    }
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    finish()
  }
}
