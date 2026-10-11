package com.webdrop

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        },
      // Expo's Metro config serves from the monorepo root, so the entry is
      // asked for by its path from there (same URL `expo start --web` uses).
      jsMainModulePath = "apps/app/index",
    )
  }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}
