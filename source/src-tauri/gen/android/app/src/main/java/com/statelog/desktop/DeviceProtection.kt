package com.statelog.desktop

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Called only from native storage workers. Never expose this to the WebView.
object DeviceProtection {
  private const val ALIAS = "saltlog.local.v1"
  private const val IV_BYTES = 12

  @Synchronized
  private fun key(create: Boolean): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    check(create && !store.containsAlias(ALIAS))
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(KeyGenParameterSpec.Builder(ALIAS,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(256)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .build())
    return generator.generateKey()
  }

  @JvmStatic
  fun transform(bytes: ByteArray, encrypt: Boolean): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    if (encrypt) {
      try {
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        val iv = cipher.iv
        check(iv.size == IV_BYTES)
        return iv + cipher.doFinal(bytes)
      } finally {
        bytes.fill(0)
      }
    }
    require(bytes.size >= IV_BYTES + 16)
    cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, bytes, 0, IV_BYTES))
    return cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES)
  }
}
