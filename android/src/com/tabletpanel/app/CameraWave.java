package com.tabletpanel.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.Range;
import android.util.Size;

import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.util.Collections;

/**
 * Wave detection with the front camera, for waves from further away than the proximity sensor allows.
 * Works on the camera's smallest YUV stream at its lowest frame rate, looks at ~9 frames a second,
 * and keeps nothing: each frame is boiled down to a 32x24 grid of brightness values in memory.
 * A wave = a big part of the picture changes suddenly (a hand close in front) and settles back
 * within 1.8 s. Global brightness changes (lights switching, auto exposure) are cancelled out.
 */
final class CameraWave {
    private static final String TAG = Termux.TAG;
    private static final int GW = 32, GH = 24;

    private final Activity act;
    private final Runnable onWave;
    private final Handler ui = new Handler(Looper.getMainLooper());

    private volatile boolean enabled, wanted;
    private volatile float level = 0.40f;      // share of the picture that must change (Medium)
    private volatile float motion;
    private volatile String state = "off";

    private HandlerThread thread;
    private Handler bg;
    private CameraDevice dev;
    private CameraCaptureSession session;
    private ImageReader reader;
    private boolean opening;

    private float[] bgm;
    private long lastFrame, burstStart, lastWave, quietUntil;
    private boolean inBurst;
    private float noise = 0.05f;   // typical "motion" with nothing happening (sensor noise in a dim room)

    CameraWave(Activity act, Runnable onWave) {
        this.act = act;
        this.onWave = onWave;
        SharedPreferences prefs = act.getSharedPreferences("sensors", Context.MODE_PRIVATE);
        String saved = prefs.getString("cfg", null);
        if (saved != null) configure(saved);
    }

    /** Reads "cam" (on/off) and "camDist" (close|medium|far) from the Settings JSON. */
    void configure(String json) {
        try {
            JSONObject o = new JSONObject(json);
            enabled = o.optBoolean("cam", enabled);
            String d = o.optString("camDist", "medium");
            level = "close".equals(d) ? 0.55f : "far".equals(d) ? 0.28f : 0.40f;
        } catch (Exception e) {
            Log.w(TAG, "bad camera config", e);
        }
    }

    boolean enabled() { return enabled; }

    boolean permitted() {
        return act.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    float motion() { return motion; }

    String state() { return state; }

    void start() { wanted = true; apply(); }

    void stop() { wanted = false; apply(); }

    /** Open or close the camera to match "wanted && enabled". */
    void apply() {
        if (wanted && enabled) open();
        else close();
    }

    // ---------- camera

    private void open() {
        if (dev != null || opening) return;
        if (!permitted()) { state = "needs camera permission"; return; }
        try {
            CameraManager cm = (CameraManager) act.getSystemService(Context.CAMERA_SERVICE);
            String id = null;
            for (String c : cm.getCameraIdList()) {
                Integer f = cm.getCameraCharacteristics(c).get(CameraCharacteristics.LENS_FACING);
                if (f != null && f == CameraCharacteristics.LENS_FACING_FRONT) { id = c; break; }
            }
            if (id == null) { state = "no front camera"; return; }
            CameraCharacteristics cc = cm.getCameraCharacteristics(id);
            StreamConfigurationMap map = cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            Size best = null;
            for (Size s : map.getOutputSizes(ImageFormat.YUV_420_888)) {
                if (s.getWidth() < 160 || s.getHeight() < 120) continue;
                if (best == null || (long) s.getWidth() * s.getHeight() < (long) best.getWidth() * best.getHeight()) best = s;
            }
            if (best == null) { state = "no small camera size"; return; }
            Range<Integer> fps = null;
            Range<Integer>[] ranges = cc.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
            if (ranges != null) for (Range<Integer> r : ranges) {   // the slowest: least power
                if (fps == null || r.getUpper() < fps.getUpper()
                        || (r.getUpper().equals(fps.getUpper()) && r.getLower() < fps.getLower())) fps = r;
            }
            final Range<Integer> fpsRange = fps;

            thread = new HandlerThread("camwave");
            thread.start();
            bg = new Handler(thread.getLooper());
            reader = ImageReader.newInstance(best.getWidth(), best.getHeight(), ImageFormat.YUV_420_888, 2);
            reader.setOnImageAvailableListener(r -> {
                Image im = r.acquireLatestImage();
                if (im == null) return;
                try { process(im); } catch (Exception e) { Log.w(TAG, "camwave frame", e); } finally { im.close(); }
            }, bg);
            opening = true;
            state = "starting";
            final Size size = best;
            cm.openCamera(id, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice d) {
                    opening = false;
                    if (!wanted || !enabled) { d.close(); ui.post(CameraWave.this::close); return; }   // turned off meanwhile
                    dev = d;
                    try {
                        d.createCaptureSession(Collections.singletonList(reader.getSurface()), new CameraCaptureSession.StateCallback() {
                            @Override
                            public void onConfigured(CameraCaptureSession s) {
                                session = s;
                                try {
                                    CaptureRequest.Builder b = d.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                                    b.addTarget(reader.getSurface());
                                    if (fpsRange != null) b.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange);
                                    s.setRepeatingRequest(b.build(), null, bg);
                                    state = "on";
                                    bgm = null;
                                    noise = 0.05f;
                                    quietUntil = SystemClock.elapsedRealtime() + 2500;   // auto exposure settles first
                                    Log.i(TAG, "camera motion on: " + size + " @" + fpsRange);
                                } catch (Exception e) {
                                    state = "failed";
                                    Log.w(TAG, "camwave request", e);
                                }
                            }

                            @Override
                            public void onConfigureFailed(CameraCaptureSession s) { state = "failed"; }
                        }, bg);
                    } catch (Exception e) {
                        state = "failed";
                        Log.w(TAG, "camwave session", e);
                    }
                }

                @Override
                public void onDisconnected(CameraDevice d) { opening = false; d.close(); dev = null; state = "camera busy"; }

                @Override
                public void onError(CameraDevice d, int err) { opening = false; d.close(); dev = null; state = "camera error " + err; }
            }, bg);
        } catch (Exception e) {
            opening = false;
            state = "failed";
            Log.w(TAG, "camwave open", e);
        }
    }

    private void close() {
        if (opening) return;   // onOpened sees it's no longer wanted, closes the camera and comes back here
        try { if (session != null) session.close(); } catch (Exception ignored) {}
        try { if (dev != null) dev.close(); } catch (Exception ignored) {}
        try { if (reader != null) reader.close(); } catch (Exception ignored) {}
        if (thread != null) thread.quitSafely();
        session = null; dev = null; reader = null; thread = null; bg = null;
        motion = 0;
        inBurst = false;
        state = enabled ? (permitted() ? "paused" : "needs camera permission") : "off";
    }

    // ---------- motion

    private void process(Image im) {
        long now = SystemClock.elapsedRealtime();
        if (now - lastFrame < 110) return;   // ~9 looks a second is plenty
        lastFrame = now;
        Image.Plane p = im.getPlanes()[0];   // Y = brightness
        ByteBuffer buf = p.getBuffer();
        int rs = p.getRowStride(), ps = p.getPixelStride(), w = im.getWidth(), h = im.getHeight();
        int bw = w / GW, bh = h / GH;
        float[] g = new float[GW * GH];
        float mean = 0;
        for (int gy = 0; gy < GH; gy++) {
            for (int gx = 0; gx < GW; gx++) {
                int sum = 0, n = 0;
                for (int y = gy * bh; y < (gy + 1) * bh; y += 2) {
                    int row = y * rs;
                    for (int x = gx * bw; x < (gx + 1) * bw; x += 2) { sum += buf.get(row + x * ps) & 0xff; n++; }
                }
                float v = n > 0 ? (float) sum / n : 0;
                g[gy * GW + gx] = v;
                mean += v;
            }
        }
        mean /= g.length;
        for (int i = 0; i < g.length; i++) g[i] -= mean;   // cancel global changes: lights, auto exposure

        if (bgm == null || now < quietUntil) { bgm = g; motion = 0; return; }
        float thr = 10 + 0.12f * mean;   // darker picture = noisier: need a bigger change
        int changed = 0;
        for (int i = 0; i < g.length; i++) if (Math.abs(g[i] - bgm[i]) > thr) changed++;
        float frac = (float) changed / g.length;
        motion = frac;

        // thresholds sit above the room's own flicker, whatever the light
        float start = Math.max(level, noise + 0.25f), end = Math.max(level * 0.45f, noise * 1.5f + 0.05f);
        if (!inBurst) {
            for (int i = 0; i < g.length; i++) bgm[i] += (g[i] - bgm[i]) * 0.08f;   // follow slow changes
            noise += (frac - noise) * (frac > noise ? 0.03f : 0.1f);
            if (frac >= start) { inBurst = true; burstStart = now; }
        } else if (frac < end) {
            inBurst = false;
            long held = now - burstStart;
            if (held >= 80 && held <= 1800 && now - lastWave > 1500) {
                lastWave = now;
                quietUntil = now + 2500;   // the lights may change after this: let the picture settle
                Log.i(TAG, "camera wave (" + held + " ms)");
                ui.post(onWave);
            }
        } else if (now - burstStart > 2500) {
            inBurst = false;               // something stayed in view (someone sat down): it's the new normal
            bgm = g;
        }
    }
}
