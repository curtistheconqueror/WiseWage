package io.github.curtistheconqueror.wisewage;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.text.format.DateFormat;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Calendar;

/** What the phone remembers about arriving, and the notification that asks about it. */
final class Arrival {
  private static final String CHANNEL = "arrival";
  private static final int NOTE = 1;
  private static final long MINUTE = 60_000L, HOUR = 60 * MINUTE;

  private Arrival() {}

  static SharedPreferences prefs(Context c) {
    return c.getSharedPreferences("arrival", Context.MODE_PRIVATE);
  }

  static void arrived(Context c) {
    SharedPreferences p = prefs(c);
    long now = System.currentTimeMillis();
    // A fix can wander across the edge and back. That is one arrival, not two.
    if (now - p.getLong("arrivedAt", 0) < 30 * MINUTE) return;
    boolean busy = onTheClock(c) || autoStarted(c, now);
    p.edit().putLong("arrivedAt", now).putBoolean("inside", true).putBoolean("answered", busy).apply();
    if (!busy) show(c, false);
  }

  static void left(Context c) {
    prefs(c).edit().putBoolean("inside", false).apply();
    clear(c);
  }

  /** At work, not yet answered, and recently enough to still be worth asking. */
  static boolean waiting(Context c) {
    SharedPreferences p = prefs(c);
    return p.getBoolean("inside", false) && !p.getBoolean("answered", true)
        && System.currentTimeMillis() - p.getLong("arrivedAt", 0) < 4 * HOUR;
  }

  static void done(Context c) {
    prefs(c).edit().putBoolean("answered", true).apply();
    clear(c);
  }

  static void clear(Context c) {
    NotificationManagerCompat.from(c).cancel(NOTE);
  }

  /** The page tells the phone whether the clock runs and when each weekday starts. */
  static void sync(Context c, String json) {
    prefs(c).edit().putString("sync", json).apply();
    if (onTheClock(c)) done(c);
  }

  private static JSONObject synced(Context c) {
    try {
      return new JSONObject(prefs(c).getString("sync", "{}"));
    } catch (JSONException e) {
      return new JSONObject();
    }
  }

  private static boolean onTheClock(Context c) {
    JSONObject s = synced(c);
    return s.optBoolean("clockedIn") || s.optLong("pendingIn") > System.currentTimeMillis();
  }

  /**
   * Auto clock-in only fills its punch in when the app is next opened, so past that time the
   * page's last word can still say "clocked out". It is not a reason to ask.
   */
  private static boolean autoStarted(Context c, long now) {
    org.json.JSONArray auto = synced(c).optJSONArray("auto");
    long start = todayStart(c);
    Calendar cal = Calendar.getInstance();
    if (auto == null || !auto.optBoolean(cal.get(Calendar.DAY_OF_WEEK) - 1)) return false;
    String today = String.format(java.util.Locale.US, "%04d-%02d-%02d",
        cal.get(Calendar.YEAR), cal.get(Calendar.MONTH) + 1, cal.get(Calendar.DAY_OF_MONTH));
    // Already dealt with today means it ran, or was turned down and the clock is as synced.
    return start != 0 && now >= start && now - start < 8 * HOUR
        && !today.equals(synced(c).optString("autoLast"));
  }

  /** Today's start as a moment, or 0 for a day off. */
  private static long todayStart(Context c) {
    Calendar cal = Calendar.getInstance();
    org.json.JSONArray starts = synced(c).optJSONArray("starts");
    int minutes = starts == null ? -1 : starts.optInt(cal.get(Calendar.DAY_OF_WEEK) - 1, -1);
    if (minutes < 0) return 0;
    cal.set(Calendar.HOUR_OF_DAY, minutes / 60);
    cal.set(Calendar.MINUTE, minutes % 60);
    cal.set(Calendar.SECOND, 0);
    cal.set(Calendar.MILLISECOND, 0);
    return cal.getTimeInMillis();
  }

  /** A button pressed on the notification, kept for the page to pick up. */
  static void tapped(Context c, String what) {
    prefs(c).edit().putString("tap", what).putLong("tapAt", System.currentTimeMillis()).apply();
    clear(c);
  }

  static String takeTap(Context c) {
    SharedPreferences p = prefs(c);
    String what = p.getString("tap", null);
    long at = p.getLong("tapAt", 0);
    if (what == null) return "";
    p.edit().remove("tap").remove("tapAt").apply();
    if (System.currentTimeMillis() - at > 10 * MINUTE) return "";
    try {
      return new JSONObject().put("action", what).put("at", at).toString();
    } catch (JSONException e) {
      return "";
    }
  }

  static boolean mayNotify(Context c) {
    return android.os.Build.VERSION.SDK_INT < 33
        || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
  }

  static void show(Context c, boolean test) {
    if (!mayNotify(c)) return;
    NotificationChannel channel =
        new NotificationChannel(CHANNEL, "Arriving at work", NotificationManager.IMPORTANCE_HIGH);
    c.getSystemService(NotificationManager.class).createNotificationChannel(channel);

    long start = todayStart(c);
    String time = start == 0 ? "" : DateFormat.getTimeFormat(c).format(start);
    String text = start == 0 ? "No scheduled start to go by today."
        : (start > System.currentTimeMillis() ? "Your shift starts at " : "Your shift started at ") + time + ".";

    NotificationCompat.Builder note = new NotificationCompat.Builder(c, CHANNEL)
        .setSmallIcon(R.drawable.ic_stat)
        .setContentTitle("You're at work. Clock in?")
        .setContentText(text)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setAutoCancel(true)
        .setContentIntent(button(c, "ask", 1))
        .addAction(0, "Clock in now", button(c, "now", 2));
    if (start != 0) {
      note.addAction(0, (start > System.currentTimeMillis() ? "At " : "From ") + time, button(c, "sched", 3));
    }
    note.addAction(0, "Other time", button(c, "other", 4));
    if (!test) note.setTimeoutAfter(4 * HOUR);
    try {
      NotificationManagerCompat.from(c).notify(NOTE, note.build());
    } catch (SecurityException e) {
      // The permission was taken back between the check and here.
    }
  }

  private static PendingIntent button(Context c, String what, int code) {
    Intent i = new Intent(c, ActionActivity.class).setAction("ww." + what);
    return PendingIntent.getActivity(c, code, i,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }
}
