package app.dayflow.preview;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
    private FrameLayout root;
    private WebView web;
    private ProgressBar progress;
    private View disconnected;
    private boolean failed;
    private final Runnable timeout = () -> showReconnect();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.surface));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        progress = new ProgressBar(this);
        root.addView(progress, new FrameLayout.LayoutParams(dp(42), dp(42), Gravity.CENTER));
        disconnected = reconnectPanel();
        root.addView(disconnected, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
        configureWeb();
        connect();
    }

    private void configureWeb() {
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !UsbOrigin.accepts(request.getUrl().toString());
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (UsbOrigin.accepts(request.getUrl().toString())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame()) showReconnect();
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse response) {
                if (req.isForMainFrame()) showReconnect();
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (failed || isDestroyed() || !UsbOrigin.accepts(url)) return;
                root.removeCallbacks(timeout);
                progress.setVisibility(View.GONE);
                web.setVisibility(View.VISIBLE);
            }
        });
    }

    private void connect() {
        failed = false;
        disconnected.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        web.setVisibility(View.INVISIBLE);
        root.removeCallbacks(timeout);
        root.postDelayed(timeout, 15000);
        web.loadUrl(UsbOrigin.HOME);
    }

    private void showReconnect() {
        if (isDestroyed() || failed) return;
        failed = true;
        root.removeCallbacks(timeout);
        web.stopLoading();
        web.setVisibility(View.INVISIBLE);
        progress.setVisibility(View.GONE);
        disconnected.setVisibility(View.VISIBLE);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView line(String message, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(message);
        view.setTextSize(size);
        view.setTextColor(getColor(color));
        if (bold) view.setTypeface(Typeface.DEFAULT_BOLD);
        view.setPadding(0, 0, 0, dp(14));
        view.setLineSpacing(dp(3), 1f);
        return view;
    }

    private View reconnectPanel() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(dp(26), dp(24), dp(26), dp(24));
        box.addView(line("DayFlow 预览  ·  USB", 15, R.color.secondary, true));
        box.addView(line("连接电脑上的 DayFlow", 24, R.color.ink, true));
        box.addView(line("请用数据线连接电脑，并确认电脑的验收窗口显示“USB 已连接”。", 16, R.color.secondary, false));
        box.addView(line("窗口已关闭时，在项目目录重新运行 npm.cmd run acceptance:joint，然后使用新的临时口令。", 15, R.color.secondary, false));
        Button retry = new Button(this);
        retry.setText("重新连接");
        retry.setTextColor(Color.WHITE);
        retry.setMinHeight(dp(52));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(getColor(R.color.brand));
        shape.setCornerRadius(dp(14));
        retry.setBackground(shape);
        retry.setOnClickListener(v -> connect());
        box.addView(retry, new LinearLayout.LayoutParams(-1, -2));
        scroll.addView(box);
        return scroll;
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        root.setBackgroundColor(getColor(R.color.surface));
        root.removeView(disconnected);
        disconnected = reconnectPanel();
        disconnected.setVisibility(failed ? View.VISIBLE : View.GONE);
        root.addView(disconnected, new FrameLayout.LayoutParams(-1,-1));
        root.requestApplyInsets();
    }

    @Override public void onBackPressed() {
        navigateBack();
    }

    private void navigateBack() {
        if (failed || !UsbOrigin.accepts(web.getUrl())) {
            moveTaskToBack(true);
            return;
        }
        // Dispatch the same cancel event handled by WorkspaceDialog. Never bypass a
        // pending save by unconditionally closing a dialog.
        web.evaluateJavascript("(()=>{const a=document.querySelectorAll('dialog[open]');"
            + "if(!a.length)return false;"
            + "a[a.length-1].dispatchEvent(new Event('cancel',{cancelable:true}));return true;})()", handled -> {
            if (isDestroyed() || "true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
    }

    @Override protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override protected void onDestroy() {
        root.removeCallbacks(timeout);
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
