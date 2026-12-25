package com.originaltear.teardrop.phone

import android.content.Intent
import android.util.Log
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Lets expo-notifications show every push itself.
 *
 * Expo's pushes carry a ready-made notification. While the app is not running
 * Android shows that one, and if Android had closed the app in the background,
 * a tap on it opens the app without saying what was tapped. Without the
 * ready-made part the push comes to expo-notifications, whose taps do arrive.
 * See https://github.com/expo/expo/issues/49254.
 */
class TeardropMessagingService : ExpoFirebaseMessagingService() {
  override fun handleIntent(intent: Intent?) {
    super.handleIntent(leftToExpo(intent) ?: intent)
  }

  private fun leftToExpo(intent: Intent?): Intent? = try {
    val extras = intent?.extras
    if (extras == null || !(extras.containsKey("scopeKey") || extras.containsKey("experienceId"))) {
      null
    } else {
      val readyMade = extras.keySet().filter { it.startsWith("gcm.n.") || it.startsWith("gcm.notification.") }
      if (readyMade.isEmpty()) null else Intent(intent).apply { readyMade.forEach { removeExtra(it) } }
    }
  } catch (e: Exception) {
    // A push shown the ordinary way is better than none.
    Log.w("TeardropPhone", "Push left as it was", e)
    null
  }
}
