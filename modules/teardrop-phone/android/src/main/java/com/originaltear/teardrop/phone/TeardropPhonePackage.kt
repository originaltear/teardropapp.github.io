package com.originaltear.teardrop.phone

import android.app.Application
import android.content.Context
import androidx.appcompat.app.AppCompatDelegate
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

class TeardropPhonePackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        // The app is always dark. Said before the first screen is made: that is
        // when the bar behind the phone's own buttons gets its colour, and on a
        // phone in light mode it came out white.
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES)
        application.registerActivityLifecycleCallbacks(Cover)
      }
    })
}
