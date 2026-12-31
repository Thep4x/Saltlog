import java.io.File
import java.io.StringReader
import java.util.Properties
import org.gradle.api.GradleException
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    providers.fileContents(layout.projectDirectory.file("tauri.properties")).asText.orNull?.let { text ->
        load(StringReader(text))
    }
}

val keystorePropFile = layout.projectDirectory.file("../keystore.properties").asFile
val keystoreProperties = Properties().apply {
    providers.fileContents(layout.projectDirectory.file("../keystore.properties")).asText.orNull?.let { text ->
        load(StringReader(text))
    }
}

fun resolveSigningValue(propKey: String, envKey: String, fallbackPropKey: String? = null): String? {
    val fromProp = keystoreProperties.getProperty(propKey)?.trim()?.takeIf { it.isNotEmpty() }
        ?: fallbackPropKey?.let { keystoreProperties.getProperty(it)?.trim()?.takeIf { v -> v.isNotEmpty() } }
    if (fromProp != null) return fromProp
    return listOf(envKey, envKey.replaceFirst("SALTLOG_", "STATELOG_"))
        .firstNotNullOfOrNull { providers.environmentVariable(it).orNull?.trim()?.takeIf(String::isNotEmpty) }
}

val releaseStoreFilePath = resolveSigningValue("storeFile", "SALTLOG_KEYSTORE_PATH")
val releaseStorePassword = resolveSigningValue("storePassword", "SALTLOG_KEYSTORE_PASSWORD", "password")
val releaseKeyAlias = resolveSigningValue("keyAlias", "SALTLOG_KEY_ALIAS")
val releaseKeyPassword = resolveSigningValue("keyPassword", "SALTLOG_KEY_PASSWORD") ?: releaseStorePassword
val releaseStoreFile = releaseStoreFilePath?.let { path ->
    val candidate = File(path)
    if (candidate.isAbsolute) candidate else rootProject.file(path)
}
val hasReleaseSigning = releaseStoreFile != null &&
    releaseStoreFile.isFile &&
    releaseStorePassword != null &&
    releaseKeyAlias != null &&
    releaseKeyPassword != null

android {
    compileSdk = 37
    compileSdkMinor = 0
    ndkVersion = "28.2.13676358"
    namespace = "com.statelog.desktop"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "com.statelog.desktop"
        minSdk = 24
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1000002").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0.2")
    }
    // Older worktrees may still contain the pre-rename library under src/main/jniLibs.
    packaging {
        jniLibs.excludes.add("**/libstate_log_lib.so")
    }
    androidResources {
        // Keep English, Simplified Chinese (zh-rCN / zh-Hans), and Japanese while stripping other ~70 library locales.
        localeFilters += listOf("en", "zh", "zh-rCN", "b+zh+Hans", "ja")
    }
    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = releaseStoreFile
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }
    buildTypes {
        getByName("debug") {
            applicationIdSuffix = ".debug"
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            // Keep the app/WebView debuggable, but don't ship native debug symbols.
            // Full Rust symbols remain in Cargo's target directory for diagnostics.
            isJniDebuggable = false
            isMinifyEnabled = false
        }
        getByName("release") {
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                *fileTree(".") {
                    include("**/*.pro")
                    exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

val checkReleaseSigning = tasks.register("checkReleaseSigning") {
    val configured = hasReleaseSigning
    val propPath = keystorePropFile.absolutePath
    val missingFile = releaseStoreFile != null && !releaseStoreFile.isFile
    val storePath = releaseStoreFile?.absolutePath ?: ""
    doLast {
        if (missingFile) {
            throw GradleException("正式版签名失败：找不到 Keystore 文件 $storePath")
        }
        if (!configured) {
            throw GradleException(
                "正式版构建必须配置签名：请创建 $propPath（包含 storeFile、storePassword、keyAlias、keyPassword），或设置 SALTLOG_KEYSTORE_* 环境变量。禁止回退到 debug 签名。"
            )
        }
    }
}

tasks.matching {
    it.name.contains("Release") &&
        (it.name.startsWith("assemble") || it.name.startsWith("bundle") || it.name.startsWith("package"))
}.configureEach {
    dependsOn(checkReleaseSigning)
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
