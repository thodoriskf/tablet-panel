package com.tabletpanel.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Full-screen shell for the panel page served by the Termux server on 127.0.0.1:8080.
 * The page itself is unchanged and keeps updating itself from the PC; this only adds what
 * Chrome couldn't: start at boot, start the server, recover from crashes, no browser chrome.
 */
public class MainActivity extends Activity {
    static final String PANEL = "http://127.0.0.1:8080/";
    private static final String TAG = Termux.TAG;
    private static final long KICK_EVERY_MS = 20_000;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private WebView web;
    private TextView status;
    private boolean loaded, waiting;
    private RoomSensors sensors;
    private CameraWave cam;
    private long lastWaveAt;
    private long lastKick, waitSince;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        setShowWhenLocked(true);          // a wall panel: show over the (non-secure) lock screen
        setTurnScreenOn(true);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        status = new TextView(this);
        status.setTextColor(0xFF8A93A8);
        status.setTextSize(18);
        status.setGravity(Gravity.CENTER);
        status.setText("Starting panel…");
        root.addView(status, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        hideBars();

        WebView.setWebContentsDebuggingEnabled(true);   // chrome://inspect over USB
        if (Termux.installed(this) && !Termux.allowed(this)) {
            requestPermissions(new String[] {Termux.PERMISSION}, 1);
        }
        createWeb();
        waitForServer();
        new Thread(this::watchLoop, "watch-server").start();
        sensors = new RoomSensors(this, this::wave);
        cam = new CameraWave(this, this::wave);
    }

    /** A wave from either the proximity sensor or the camera; one gesture can trip both, so count it once. */
    private void wave() {
        long now = SystemClock.elapsedRealtime();
        if (now - lastWaveAt < 1500) return;
        lastWaveAt = now;
        if (loaded && web != null) web.evaluateJavascript("window.onPanelWave && window.onPanelWave()", null);
    }

    /** While the page is up, check the server every 10 s; if it's gone twice in a row, ask Termux to restart it. */
    private void watchLoop() {
        int fails = 0;
        while (!isDestroyed()) {
            SystemClock.sleep(10_000);
            if (!loaded || waiting) { fails = 0; continue; }
            if (serverUp()) { fails = 0; continue; }
            long now = SystemClock.elapsedRealtime();
            if (++fails >= 2 && now - lastKick > KICK_EVERY_MS) {
                lastKick = now;
                Log.w(TAG, "panel server is down; restarting it");
                Termux.startServer(this);
            }
        }
    }

    // ---------- WebView

    private void createWeb() {
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setVisibility(View.INVISIBLE);   // until the page has drawn: no white flash
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);        // localStorage: page layout, Spotify tab, standby idle...
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);          // honour <meta viewport width=1280>
        s.setLoadWithOverviewMode(true);
        s.setTextZoom(100);                  // ignore the system font size: the layout is pixel-tuned
        s.setSupportZoom(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "PanelApp");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("127.0.0.1".equals(u.getHost()) || "localhost".equals(u.getHost())) return false;
                try {   // outside links (radar credits, Spotify...) open in their own app
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (loaded) {
                    web.setVisibility(View.VISIBLE);
                    status.setVisibility(View.GONE);
                }
                hideBars();
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (!r.isForMainFrame()) return;
                Log.w(TAG, "panel page failed: " + e.getDescription());
                loaded = false;
                web.setVisibility(View.INVISIBLE);
                showStatus("Panel server isn't answering…");
                waitForServer();
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                Log.w(TAG, "WebView renderer gone (crash=" + d.didCrash() + "); rebuilding");
                root.removeView(web);
                web.destroy();
                loaded = false;
                createWeb();
                waitForServer();
                return true;   // don't let the whole app die with it
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    Log.w(TAG, "js: " + m.message() + " @" + m.lineNumber());
                }
                return true;
            }
        });
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
    }

    private void showStatus(String text) {
        status.setText(text);
        status.setVisibility(View.VISIBLE);
    }

    // ---------- server

    /** Poll 127.0.0.1:8080 until it answers, asking Termux to start it now and then; then load the page. */
    private void waitForServer() {
        if (waiting) return;
        waiting = true;
        waitSince = SystemClock.elapsedRealtime();
        new Thread(this::waitLoop, "wait-server").start();
    }

    private void waitLoop() {
        while (!isDestroyed()) {
            if (serverUp()) {
                ui.post(() -> {
                    waiting = false;
                    loaded = true;
                    web.loadUrl(PANEL);
                });
                return;
            }
            long now = SystemClock.elapsedRealtime();
            if (now - lastKick > KICK_EVERY_MS) {
                lastKick = now;
                boolean asked = Termux.startServer(this);
                long secs = (now - waitSince) / 1000;
                String msg = !Termux.installed(this) ? "Termux isn't installed"
                        : !Termux.allowed(this) ? "Allow Panel to run Termux commands (Settings → Apps → Panel → Permissions)"
                        : asked ? (secs < 5 ? "Starting panel…" : "Starting the panel server in Termux…")
                        : "Termux refused to start the server";
                ui.post(() -> { if (!loaded) showStatus(msg); });
            }
            SystemClock.sleep(1500);
        }
    }

    private static boolean serverUp() {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(PANEL).openConnection();
            c.setRequestMethod("HEAD");   // any HTTP answer at all means it's up
            c.setConnectTimeout(1500);
            c.setReadTimeout(2500);
            c.getResponseCode();
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ---------- page bridge (window.PanelApp)

    final class Bridge {
        @JavascriptInterface
        public String version() {
            return "3";
        }

        /** Settings > Tablet: {"auto","lo","hi","night","cam","camDist"}. */
        @JavascriptInterface
        public void configure(String json) {
            ui.post(() -> {
                sensors.configure(json, true);
                cam.configure(json);
                if (cam.enabled() && !cam.permitted()) requestPermissions(new String[] {Manifest.permission.CAMERA}, 2);
                cam.apply();
            });
        }

        /** The page knows bedtime and sunrise; it tells the app when night starts and ends. */
        @JavascriptInterface
        public void setNight(boolean on) {
            ui.post(() -> sensors.setNight(on));
        }

        /** {"light","prox","lux","near","night","bright"} for the live readout in Settings. */
        @JavascriptInterface
        public String status() {
            try {
                return new org.json.JSONObject(sensors.status())
                        .put("cam", cam.state()).put("motion", Math.round(cam.motion() * 100)).toString();
            } catch (Exception e) {
                return sensors.status();
            }
        }

        @JavascriptInterface
        public void keepScreenOn(boolean on) {
            ui.post(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

    }

    // ---------- full screen

    private boolean barWatch;
    private final Runnable rehide = this::hideBars;

    @SuppressWarnings("deprecation")
    private void hideBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            View decor = getWindow().getDecorView();
            if (!barWatch) {   // some taps/reloads clear the flags on this tablet: hide the bar again
                barWatch = true;
                decor.setOnSystemUiVisibilityChangeListener(v -> {
                    if ((v & View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) == 0) {
                        ui.removeCallbacks(rehide);
                        ui.postDelayed(rehide, 2000);
                    }
                });
            }
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideBars();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        hideBars();
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideBars();
        sensors.start();
        cam.start();
        if (!loaded) waitForServer();
    }

    @Override
    protected void onPause() {
        sensors.stop();   // screen off or another app in front: no sensor power draw
        cam.stop();       // and the camera is released for other apps
        super.onPause();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        lastKick = 0;   // try Termux again right away
        cam.apply();    // camera permission may have just been granted
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();   // otherwise stay: it's a panel, not a browser
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
