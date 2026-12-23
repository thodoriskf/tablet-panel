package com.tabletpanel.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.WindowManager;

import org.json.JSONObject;

/**
 * Proximity: a short wave (hand near for 60..1500 ms, then gone) calls onWave.
 * Light: the room's lux sets the panel's own brightness (log scale between "lo" and "hi"),
 * capped at "night" while the page says it's night. Settings come from the page and are kept
 * here too, so they apply at boot before the page has loaded.
 */
final class RoomSensors implements SensorEventListener {
    interface WaveListener { void onWave(); }

    private static final String TAG = Termux.TAG;
    private static final float LUX_DARK = 3f, LUX_BRIGHT = 350f;   // below: darkest, above: brightest

    private final Activity act;
    private final SensorManager sm;
    private final Sensor prox, light;
    private final WaveListener wave;
    private final SharedPreferences prefs;
    private final Handler ui = new Handler(Looper.getMainLooper());

    // settings (from the page)
    private boolean auto = true;
    private float lo = 0.10f, hi = 0.80f, nightCap = 0.15f;
    private volatile boolean night;
    // state
    private float lux = -1, logLux = Float.NaN, applied = -1;
    private long nearSince, lastWave;
    private boolean near, running;

    RoomSensors(Activity act, WaveListener wave) {
        this.act = act;
        this.wave = wave;
        sm = (SensorManager) act.getSystemService(Context.SENSOR_SERVICE);
        prox = sm.getDefaultSensor(Sensor.TYPE_PROXIMITY);
        light = sm.getDefaultSensor(Sensor.TYPE_LIGHT);
        prefs = act.getSharedPreferences("sensors", Context.MODE_PRIVATE);
        String saved = prefs.getString("cfg", null);
        if (saved != null) configure(saved, false);
    }

    void start() {
        if (running) return;
        running = true;
        if (prox != null) sm.registerListener(this, prox, SensorManager.SENSOR_DELAY_UI);
        if (light != null) sm.registerListener(this, light, SensorManager.SENSOR_DELAY_NORMAL);
        ui.post(step);
    }

    void stop() {
        running = false;
        sm.unregisterListener(this);
        ui.removeCallbacks(step);
    }

    /** {"auto":true,"lo":0.1,"hi":0.8,"night":0.15} from the page's Settings. */
    void configure(String json, boolean save) {
        try {
            JSONObject o = new JSONObject(json);
            auto = o.optBoolean("auto", auto);
            lo = clamp((float) o.optDouble("lo", lo), 0.01f, 1f);
            hi = clamp((float) o.optDouble("hi", hi), lo, 1f);
            nightCap = clamp((float) o.optDouble("night", nightCap), 0f, 1f);   // 0 = no night cap
            if (save) prefs.edit().putString("cfg", json).apply();
            applied = -1;   // re-apply now
        } catch (Exception e) {
            Log.w(TAG, "bad sensor config " + json, e);
        }
    }

    void setNight(boolean on) {
        if (night != on) { night = on; applied = -1; }
    }

    String status() {
        try {
            return new JSONObject()
                    .put("light", light != null).put("prox", prox != null)
                    .put("lux", Math.round(lux)).put("near", near).put("night", night)
                    .put("bright", applied < 0 ? -1 : Math.round(applied * 100))
                    .toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        if (e.sensor.getType() == Sensor.TYPE_LIGHT) {
            lux = Math.max(0, e.values[0]);
            float l = (float) Math.log10(lux + 1);
            // smooth on a log scale; quick to brighten, slow to dim (a hand or shadow shouldn't dim it)
            if (Float.isNaN(logLux)) logLux = l;
            else logLux += (l - logLux) * (l > logLux ? 0.35f : 0.08f);
        } else if (e.sensor.getType() == Sensor.TYPE_PROXIMITY) {
            boolean n = e.values[0] < Math.min(e.sensor.getMaximumRange(), 3f);
            long now = SystemClock.elapsedRealtime();
            if (n && !near) nearSince = now;
            if (!n && near) {
                long held = now - nearSince;
                if (held >= 60 && held <= 1500 && now - lastWave > 1200) {   // a wave, not a resting hand
                    lastWave = now;
                    Log.i(TAG, "wave (" + held + " ms)");
                    ui.post(wave::onWave);
                }
            }
            near = n;
        }
    }

    @Override
    public void onAccuracyChanged(Sensor s, int a) {}

    /** 4x a second: ease the window brightness toward the target, so changes fade instead of jumping. */
    private final Runnable step = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            float target = target();
            WindowManager.LayoutParams lp = act.getWindow().getAttributes();
            if (target < 0) {
                if (lp.screenBrightness != WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE) {
                    lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                    act.getWindow().setAttributes(lp);
                }
                applied = -1;
            } else {
                float cur = applied < 0 ? target : applied;
                float next = Math.abs(target - cur) <= 0.015f ? target : cur + Math.signum(target - cur) * 0.015f;
                if (applied < 0 || Math.abs(next - applied) > 0.001f) {
                    applied = next;
                    lp.screenBrightness = Math.max(0.01f, applied);
                    act.getWindow().setAttributes(lp);
                }
            }
            ui.postDelayed(this, 250);
        }
    };

    /** Wanted brightness 0..1, or -1 for "leave it to the system". */
    private float target() {
        float t;
        if (auto && light != null && !Float.isNaN(logLux)) {
            float a = (float) Math.log10(LUX_DARK + 1), b = (float) Math.log10(LUX_BRIGHT + 1);
            t = lo + (hi - lo) * clamp((logLux - a) / (b - a), 0f, 1f);
        } else if (night && nightCap > 0) {
            t = systemBrightness();
        } else {
            return -1;
        }
        if (night && nightCap > 0) t = Math.min(t, nightCap);
        return t;
    }

    private float systemBrightness() {
        try {
            return Settings.System.getInt(act.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS) / 255f;
        } catch (Exception e) {
            return 0.5f;
        }
    }

    private static float clamp(float v, float a, float b) {
        return Math.max(a, Math.min(b, v));
    }
}
