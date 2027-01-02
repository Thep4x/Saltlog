package com.statelog.desktop

import android.app.UiModeManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var currentWebView: WebView? = null
  private var appliedNightMode: Int? = null

  private val appearancePreferences by lazy { getSharedPreferences("appearance", MODE_PRIVATE) }

  private fun themePreference(): String = appearancePreferences.getString("theme", "system") ?: "system"

  private fun syncApplicationNightMode(theme: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val mode = when (theme) {
      "dark" -> UiModeManager.MODE_NIGHT_YES
      "light", "business", "pinkblue" -> UiModeManager.MODE_NIGHT_NO
      else -> UiModeManager.MODE_NIGHT_AUTO
    }
    if (appliedNightMode == mode) return
    val manager = getSystemService(UiModeManager::class.java) ?: return
    // Android uses the persisted app mode to choose resources for the next system splash.
    manager.setApplicationNightMode(mode)
    appliedNightMode = mode
  }

  private fun isDarkMode(config: Configuration): Boolean {
    return (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
  }

  private fun applyWindowAppearance(config: Configuration) {
    val pref = themePreference()
    val effective = if (pref == "system") {
      if (isDarkMode(config)) "dark" else "light"
    } else {
      pref
    }
    val dark = effective == "dark"
    val bgRes = when (effective) {
      "dark" -> R.color.paper_bg_dark
      "business" -> R.color.paper_bg_business
      "pinkblue" -> R.color.paper_bg_pinkblue
      else -> R.color.paper_bg_light
    }
    val bg = ContextCompat.getColor(this, bgRes)
    window.decorView.setBackgroundColor(bg)
    findViewById<View>(android.R.id.content)?.setBackgroundColor(bg)
    currentWebView?.setBackgroundColor(bg)
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = !dark
      isAppearanceLightNavigationBars = !dark
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    syncApplicationNightMode(themePreference())
    enableEdgeToEdge(androidx.activity.SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    AppUpdater.attachActivity(this)
    if (Build.VERSION.SDK_INT >= 33) {
      setRecentsScreenshotEnabled(false)
    } else {
      window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    }
    applyWindowAppearance(resources.configuration)

    val content = findViewById<View>(android.R.id.content)
    val safeArea = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val padding = insets.getInsets(safeArea)
      view.setPadding(padding.left, padding.top, padding.right, padding.bottom)
      // Older WebViews don't expose these in CSS. Handle them in the parent,
      // including the keyboard, once. Forward the remaining inset types.
      WindowInsetsCompat.Builder(insets).setInsets(safeArea, Insets.NONE).build()
    }
    ViewCompat.requestApplyInsets(content)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    currentWebView = webView
    webView.settings.setSupportZoom(true)
    webView.settings.builtInZoomControls = true
    webView.settings.displayZoomControls = false
    if (Build.VERSION.SDK_INT >= 29) {
      // Reserve a short edge segment for the drawer. System Back remains available above and below.
      var lastWidth = -1
      var lastHeight = -1
      webView.addOnLayoutChangeListener { view, _, _, _, _, _, _, _, _ ->
        if (view.width == lastWidth && view.height == lastHeight) return@addOnLayoutChangeListener
        lastWidth = view.width
        lastHeight = view.height
        val density = resources.displayMetrics.density
        val edge = (32 * density).toInt().coerceAtMost(view.width)
        val half = (72 * density).toInt().coerceAtMost(view.height / 2)
        val mid = view.height / 2
        view.systemGestureExclusionRects = listOf(
          android.graphics.Rect(0, mid - half, edge, mid + half)
        )
      }
    }
    webView.addJavascriptInterface(AppearanceBridge(), "SaltlogAppearance")
    webView.addJavascriptInterface(ClipboardBridge(), "SaltlogClipboard")
    applyWindowAppearance(resources.configuration)
  }

  // This bridge accepts only known palette names and exposes no data or file operations.
  private inner class AppearanceBridge {
    @JavascriptInterface
    fun setTheme(theme: String) {
      if (theme !in setOf("dark", "light", "business", "pinkblue", "system")) return
      runOnUiThread {
        if (themePreference() != theme) appearancePreferences.edit().putString("theme", theme).apply()
        syncApplicationNightMode(theme)
        applyWindowAppearance(resources.configuration)
      }
    }
  }

  // Exposes write-only plain-text clipboard copy for period status export.
  private inner class ClipboardBridge {
    @JavascriptInterface
    fun copyText(text: String?): Boolean {
      if (text == null) return false
      val latch = CountDownLatch(1)
      val ok = AtomicBoolean(false)
      runOnUiThread {
        try {
          if (!isFinishing && !isDestroyed) {
            val manager = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            if (manager != null) {
              val clip = ClipData.newPlainText("Saltlog", text)
              clip.description.extras = android.os.PersistableBundle().apply {
                putBoolean("android.content.extra.IS_SENSITIVE", true)
              }
              manager.setPrimaryClip(clip)
              ok.set(true)
            }
          }
        } catch (_: Throwable) {
          ok.set(false)
        } finally {
          latch.countDown()
        }
      }
      return try {
        latch.await(2, TimeUnit.SECONDS) && ok.get()
      } catch (_: InterruptedException) {
        false
      }
    }
  }

  override fun onResume() {
    super.onResume()
    AppUpdater.attachActivity(this)
  }

  override fun onDestroy() {
    AppUpdater.detachActivity(this)
    super.onDestroy()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    AppUpdater.handleInstallIntent(this, intent)
  }

  fun notifyUpdateStatus(status: String) {
    if (status !in setOf("cancelled", "storage", "conflict", "failed")) return
    runOnUiThread {
      currentWebView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('saltlog-android-update',{detail:'$status'}));",
        null
      )
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyWindowAppearance(newConfig)
  }
}
