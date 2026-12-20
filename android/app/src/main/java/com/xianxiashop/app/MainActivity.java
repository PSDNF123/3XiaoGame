package com.xianxiashop.app;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final String JS_AUDIO_BACKGROUND =
        "(function(){try{window.isAppBackground=true;"
            + "if(window.__pfAppLifecycle){window.__pfAppLifecycle.background('native-pause');}"
            + "}catch(e){}})();";
    private static final String JS_AUDIO_FOREGROUND =
        "(function(){try{"
            + "if(window.__pfAppLifecycle){window.__pfAppLifecycle.foreground('native-resume');}"
            + "}catch(e){}})();";
    private static final String JS_AUDIO_SHUTDOWN =
        "(function(){try{window.isAppBackground=true;"
            + "if(window.__pfAppLifecycle){window.__pfAppLifecycle.shutdown('native-destroy');}"
            + "var m=document.querySelectorAll('audio,video');"
            + "for(var i=0;i<m.length;i++){try{m[i].pause();}catch(_){}}"
            + "}catch(e){}})();";

    private long lastBackPressMs = 0L;
    private int lastSafeTopDp = -1;
    private int lastSafeBottomDp = -1;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkUpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        applyEdgeToEdgeCutoutMode();
        optimizeWebView();
        installWindowInsetsBridge();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                long now = System.currentTimeMillis();
                if (now - lastBackPressMs < 2000L) {
                    finish();
                } else {
                    lastBackPressMs = now;
                    Toast.makeText(MainActivity.this, "再按一次退出小卖铺（进度已自动保存）", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    @Override
    public void onPause() {
        super.onPause();
        WebView webView = getBridgeWebView();
        if (webView == null) return;
        try {
            // 先让前端立即挂起 AudioContext / 暂停 BGM，再冻结 WebView 的媒体与 JS 定时器
            webView.evaluateJavascript(JS_AUDIO_BACKGROUND, null);
            webView.onPause();
            webView.pauseTimers();
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        WebView webView = getBridgeWebView();
        if (webView == null) return;
        try {
            webView.onResume();
            webView.resumeTimers();
            webView.evaluateJavascript(JS_AUDIO_FOREGROUND, null);
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onDestroy() {
        WebView webView = getBridgeWebView();
        if (webView != null) {
            try {
                // 销毁前彻底停止音频：前端关闭 AudioContext，再暂停 WebView 媒体
                webView.evaluateJavascript(JS_AUDIO_SHUTDOWN, null);
                webView.onPause();
                if (isFinishing()) {
                    // 返回键退出 / 划掉任务：卸载页面，确保不会有残留音频线程继续发声
                    webView.stopLoading();
                    webView.loadUrl("about:blank");
                }
            } catch (Exception ignored) {
            }
        }
        super.onDestroy();
    }

    private WebView getBridgeWebView() {
        if (getBridge() == null) return null;
        return getBridge().getWebView();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyEdgeToEdgeCutoutMode();
        }
    }

    private void applyEdgeToEdgeCutoutMode() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);

        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
            window,
            window.getDecorView()
        );
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
        }
    }

    private void installWindowInsetsBridge() {
        View rootView = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(rootView, (v, insets) -> {
            Insets sys = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            float density = getResources().getDisplayMetrics().density;
            if (density <= 0f) density = 1f;
            int topDp = Math.round(sys.top / density);
            int bottomDp = Math.round(sys.bottom / density);

            if (topDp != lastSafeTopDp || bottomDp != lastSafeBottomDp) {
                lastSafeTopDp = topDp;
                lastSafeBottomDp = bottomDp;
                pushSafeAreaToWebView(topDp, bottomDp);
            }
            return insets;
        });
        ViewCompat.requestApplyInsets(rootView);
    }

    private void pushSafeAreaToWebView(int topDp, int bottomDp) {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        final String js = "document.documentElement.style.setProperty('--android-safe-top','" + topDp + "px');"
            + "document.documentElement.style.setProperty('--android-safe-bottom','" + bottomDp + "px');"
            + "if(window.__syncPlayfieldLayout){window.__syncPlayfieldLayout();}";
        webView.post(() -> {
            webView.evaluateJavascript(js, null);
            webView.postDelayed(() -> webView.evaluateJavascript(js, null), 600);
        });
    }

    private void optimizeWebView() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;

        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
    }
}
