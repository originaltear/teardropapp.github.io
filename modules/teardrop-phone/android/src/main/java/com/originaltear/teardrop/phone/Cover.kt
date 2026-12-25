package com.originaltear.teardrop.phone

import android.app.Activity
import android.app.Application
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import java.lang.ref.WeakReference

/**
 * Keeps the app's content out of the list of open apps, and off the screen in
 * the moment between coming back and the lock being up. Only while the lock is
 * on. Everything here runs on the main thread.
 */
internal object Cover : Application.ActivityLifecycleCallbacks {
  /** Never longer than this, whatever happens to the app's own code. */
  private const val AT_MOST_MS = 1500L

  private var on = false
  private var inFront = false
  private var cover: WeakReference<View>? = null

  fun set(on: Boolean, activity: Activity?) {
    this.on = on
    if (!on) remove()
    activity?.let { hideFromRecents(it, away = false) }
  }

  fun remove() {
    val view = cover?.get() ?: return
    (view.parent as? ViewGroup)?.removeView(view)
    cover = null
  }

  private fun ours(activity: Activity) = activity.javaClass.name == "${activity.packageName}.MainActivity"

  private fun hideFromRecents(activity: Activity, away: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(!on)
    } else if (on && away) {
      // Also stops screenshots, so only while the app is being left.
      activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    } else {
      activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }

  override fun onActivityResumed(activity: Activity) {
    if (!ours(activity)) return
    inFront = true
    hideFromRecents(activity, away = false)
    // Not if they have left again by then: the cover is needed there.
    activity.window.decorView.postDelayed({ if (inFront) remove() }, AT_MOST_MS)
  }

  override fun onActivityPaused(activity: Activity) {
    if (!ours(activity)) return
    inFront = false
    if (on) hideFromRecents(activity, away = true)
  }

  override fun onActivityStopped(activity: Activity) {
    if (!on || !ours(activity) || cover?.get()?.parent != null) return
    val view = View(activity).apply { setBackgroundColor(Color.parseColor("#0d1117")) }
    (activity.window.decorView as? ViewGroup)?.addView(
      view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
    )
    cover = WeakReference(view)
  }

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
  override fun onActivityStarted(activity: Activity) {}
  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
  override fun onActivityDestroyed(activity: Activity) {}
}
