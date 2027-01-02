# Tauri Android plugins discover @TauriPlugin / @Command / @ActivityCallback / @InvokeArg via reflection at runtime.
# Keep annotations and base Plugin commands (e.g. registerListener / removeListener for back-button events) under R8 full mode.
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod

-keep class app.tauri.plugin.Plugin {
  @app.tauri.annotation.Command <methods>;
  @app.tauri.annotation.PermissionCallback <methods>;
  @app.tauri.annotation.ActivityCallback <methods>;
}

-keep @app.tauri.annotation.InvokeArg class * {
  *;
}

-keepclassmembers class com.statelog.desktop.MainActivity$AppearanceBridge {
    @android.webkit.JavascriptInterface <methods>;
}

-keepclassmembers class com.statelog.desktop.MainActivity$ClipboardBridge {
    @android.webkit.JavascriptInterface <methods>;
}

-keep class com.statelog.desktop.DeviceProtection {
    public static byte[] transform(byte[], boolean);
}

-keep class com.statelog.desktop.AppUpdater {
    public static java.lang.String verifyApk(android.content.Context, java.lang.String, long, java.lang.String);
    public static java.lang.String installApk(android.content.Context, java.lang.String, long, java.lang.String);
    public static void cleanupStaleUpdates(android.content.Context);
}
