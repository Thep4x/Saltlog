package com.statelog.desktop

import android.app.ActivityOptions
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File
import java.lang.ref.WeakReference
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

// Called only from native update workers and MainActivity. Never expose this to the WebView.
object AppUpdater {
  private const val ACTION_INSTALL_RESULT = "com.statelog.desktop.action.INSTALL_UPDATE_RESULT"
  private const val EXTRA_TOKEN = "saltlog_install_token"
  private const val UPDATE_DIR = "updates"

  private val lock = Any()
  @Volatile
  private var activityRef: WeakReference<MainActivity>? = null
  private var activeSessionId: Int = -1
  private var activeToken: String? = null

  fun attachActivity(activity: MainActivity) {
    activityRef = WeakReference(activity)
  }

  fun detachActivity(activity: MainActivity) {
    if (activityRef?.get() === activity) {
      activityRef = null
    }
  }

  private fun sha256Hex(bytes: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    val chars = CharArray(digest.size * 2)
    val hex = "0123456789abcdef"
    for (i in digest.indices) {
      val value = digest[i].toInt() and 0xff
      chars[i * 2] = hex[value ushr 4]
      chars[i * 2 + 1] = hex[value and 0x0f]
    }
    return String(chars)
  }

  private fun randomToken(): String {
    val bytes = ByteArray(16)
    SecureRandom().nextBytes(bytes)
    return sha256Hex(bytes).substring(0, 32)
  }

  private fun versionCodeOf(info: PackageInfo): Long {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      info.longVersionCode
    } else {
      @Suppress("DEPRECATION")
      info.versionCode.toLong()
    }
  }

  private fun signingFlags(): Int {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES
    } else {
      @Suppress("DEPRECATION")
      PackageManager.GET_SIGNATURES
    }
  }

  private fun packageInfo(pm: PackageManager, pkg: String, flags: Int): PackageInfo? {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(pkg, flags)
      }
    } catch (_: Throwable) {
      null
    }
  }

  private fun archiveInfo(pm: PackageManager, path: String, flags: Int): PackageInfo? {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageArchiveInfo(path, flags)
      }
    } catch (_: Throwable) {
      null
    }
  }

  private fun extractCerts(info: PackageInfo?, fallback: () -> PackageInfo?): List<String> {
    if (info == null) return emptyList()
    val signers = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val signingInfo = info.signingInfo
      val modern = if (signingInfo != null) {
        if (signingInfo.hasMultipleSigners()) signingInfo.apkContentsSigners else signingInfo.signingCertificateHistory
      } else {
        null
      }
      if (!modern.isNullOrEmpty()) {
        modern
      } else {
        @Suppress("DEPRECATION")
        fallback()?.signatures
      }
    } else {
      @Suppress("DEPRECATION")
      info.signatures
    }
    if (signers.isNullOrEmpty()) return emptyList()
    return signers.map { sha256Hex(it.toByteArray()) }
  }

  @JvmStatic
  fun verifyApk(
    context: Context,
    apkPath: String,
    expectedVersionCode: Long,
    expectedCertSha256: String
  ): String {
    val file = File(apkPath)
    if (!file.isFile || file.length() <= 0L) return "invalid"
    val pm = context.packageManager
    val flags = signingFlags()
    val installed = packageInfo(pm, context.packageName, flags) ?: return "invalid"
    val archive = archiveInfo(pm, file.absolutePath, flags) ?: return "invalid"
    if (archive.packageName != context.packageName) return "mismatch"
    val archiveVersion = versionCodeOf(archive)
    val installedVersion = versionCodeOf(installed)
    if (archiveVersion != expectedVersionCode || archiveVersion <= installedVersion) {
      return "invalid"
    }
    val expected = expectedCertSha256.lowercase()
    @Suppress("DEPRECATION")
    val installedCerts = extractCerts(installed) { packageInfo(pm, context.packageName, PackageManager.GET_SIGNATURES) }
    @Suppress("DEPRECATION")
    val archiveCerts = extractCerts(archive) { archiveInfo(pm, file.absolutePath, PackageManager.GET_SIGNATURES) }
    if (archiveCerts.size != 1 || archiveCerts[0] != expected) return "mismatch"
    if (installedCerts.size != 1 || installedCerts[0] != expected) return "mismatch"
    return "ok"
  }

  private fun abandonSessionSafe(installer: PackageInstaller, sessionId: Int) {
    if (sessionId < 0) return
    try {
      installer.abandonSession(sessionId)
    } catch (_: Throwable) {
      // Session may already be abandoned or completed.
    }
  }

  private fun abandonStaleSessions(context: Context, keepSessionId: Int = -1) {
    try {
      val installer = context.packageManager.packageInstaller
      for (info in installer.mySessions) {
        if (info.sessionId != keepSessionId) {
          abandonSessionSafe(installer, info.sessionId)
        }
      }
    } catch (_: Throwable) {
      // Best-effort cleanup.
    }
  }

  private fun deleteUpdateCache(context: Context) {
    try {
      val dir = File(context.cacheDir, UPDATE_DIR)
      if (dir.exists()) dir.deleteRecursively()
    } catch (_: Throwable) {
      // Best-effort cleanup.
    }
  }

  @JvmStatic
  fun cleanupStaleUpdates(context: Context) {
    val keepId = synchronized(lock) { activeSessionId }
    abandonStaleSessions(context, keepId)
    if (keepId == -1) {
      deleteUpdateCache(context)
    }
  }

  private fun startActivitySafe(context: Context, intent: Intent): Boolean {
    val activity = activityRef?.get()?.takeIf { !it.isFinishing && !it.isDestroyed }
    if (activity != null) {
      val latch = CountDownLatch(1)
      val ok = AtomicBoolean(false)
      activity.runOnUiThread {
        try {
          if (!activity.isFinishing && !activity.isDestroyed) {
            activity.startActivity(intent)
            ok.set(true)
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
    return try {
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      true
    } catch (_: Throwable) {
      false
    }
  }

  @JvmStatic
  fun installApk(
    context: Context,
    apkPath: String,
    expectedVersionCode: Long,
    expectedCertSha256: String
  ): String {
    val check = verifyApk(context, apkPath, expectedVersionCode, expectedCertSha256)
    if (check != "ok") return check

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
      val intent = Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.parse("package:${context.packageName}")
      )
      return if (startActivitySafe(context, intent)) "permission" else "failed"
    }

    val file = File(apkPath)
    val installer = context.packageManager.packageInstaller
    val previousId = synchronized(lock) {
      val prev = activeSessionId
      activeSessionId = -1
      activeToken = null
      prev
    }
    abandonSessionSafe(installer, previousId)
    abandonStaleSessions(context)

    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
      setAppPackageName(context.packageName)
      setSize(file.length())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
      }
    }

    val token = randomToken()
    var sessionId = -1
    return try {
      sessionId = installer.createSession(params)
      synchronized(lock) {
        activeSessionId = sessionId
        activeToken = token
      }
      installer.openSession(sessionId).use { session ->
        file.inputStream().use { input ->
          session.openWrite("saltlog-update.apk", 0L, file.length()).use { output ->
            input.copyTo(output)
            session.fsync(output)
          }
        }
        val callbackIntent = Intent(context, MainActivity::class.java).apply {
          action = ACTION_INSTALL_RESULT
          putExtra(EXTRA_TOKEN, token)
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val pendingIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          val opts = ActivityOptions.makeBasic()
            .setPendingIntentCreatorBackgroundActivityStartMode(
              ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
            )
            .toBundle()
          PendingIntent.getActivity(context, sessionId, callbackIntent, piFlags, opts)
        } else {
          PendingIntent.getActivity(context, sessionId, callbackIntent, piFlags)
        }
        session.commit(pendingIntent.intentSender)
      }
      "installing"
    } catch (_: Throwable) {
      synchronized(lock) {
        if (activeSessionId == sessionId) {
          activeSessionId = -1
          activeToken = null
        }
      }
      abandonSessionSafe(installer, sessionId)
      "failed"
    }
  }

  fun handleInstallIntent(activity: MainActivity, intent: Intent) {
    if (intent.action != ACTION_INSTALL_RESULT) return
    val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
    val token = intent.getStringExtra(EXTRA_TOKEN)
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    val valid = synchronized(lock) {
      activeSessionId != -1 &&
        sessionId == activeSessionId &&
        activeToken != null &&
        token == activeToken
    }
    if (!valid) return

    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      val confirmIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
      } else {
        @Suppress("DEPRECATION")
        intent.getParcelableExtra(Intent.EXTRA_INTENT)
      }
      if (confirmIntent != null && confirmIntent.component?.packageName != activity.packageName) {
        try {
          activity.startActivity(confirmIntent)
          return
        } catch (_: Throwable) {
          // Fall through to report failure.
        }
      }
    }

    synchronized(lock) {
      if (activeSessionId == sessionId) {
        activeSessionId = -1
        activeToken = null
      }
    }

    if (status == PackageInstaller.STATUS_SUCCESS) {
      deleteUpdateCache(activity)
      return
    }

    abandonSessionSafe(activity.packageManager.packageInstaller, sessionId)
    val code = when (status) {
      PackageInstaller.STATUS_FAILURE_ABORTED -> "cancelled"
      PackageInstaller.STATUS_FAILURE_STORAGE -> "storage"
      PackageInstaller.STATUS_FAILURE_CONFLICT,
      PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "conflict"
      else -> "failed"
    }
    activity.notifyUpdateStatus(code)
  }
}
