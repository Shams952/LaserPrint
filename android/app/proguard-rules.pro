# Methods called from JavaScript must keep their names.
-keepclassmembers class app.thermik.PrinterBridge {
    @android.webkit.JavascriptInterface <methods>;
}
