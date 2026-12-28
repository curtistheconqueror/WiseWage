package io.github.curtistheconqueror.wisewage;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationServices;

import java.util.function.Consumer;

/** The one place the phone watches for. Its position stays on the phone. */
final class Places {
  private Places() {}

  static boolean allowed(Context c) {
    return has(c, Manifest.permission.ACCESS_FINE_LOCATION)
        && (Build.VERSION.SDK_INT < 29 || has(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION));
  }

  static boolean has(Context c, String permission) {
    return c.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
  }

  static boolean on(Context c) {
    return Arrival.prefs(c).getBoolean("on", false);
  }

  static int radius(Context c) {
    return Arrival.prefs(c).getInt("radius", 201);
  }

  static void save(Context c, double latitude, double longitude, int radius) {
    Arrival.prefs(c).edit()
        .putBoolean("on", true)
        .putLong("lat", Double.doubleToLongBits(latitude))
        .putLong("lng", Double.doubleToLongBits(longitude))
        .putInt("radius", radius)
        .apply();
  }

  /** Switching Location off and on drops the watch without a word, so it is renewed now and then. */
  static void renew(Context c) {
    long last = Arrival.prefs(c).getLong("watchedAt", 0);
    if (on(c) && allowed(c) && System.currentTimeMillis() - last > 12 * 3_600_000L) {
      watch(c, () -> {}, why -> {});
    }
  }

  static void watch(Context c, Runnable ok, Consumer<String> failed) {
    if (!on(c) || !allowed(c)) {
      failed.accept("Location is not allowed all the time.");
      return;
    }
    SharedPreferences p = Arrival.prefs(c);
    Geofence fence = new Geofence.Builder()
        .setRequestId("work")
        .setCircularRegion(Double.longBitsToDouble(p.getLong("lat", 0)),
            Double.longBitsToDouble(p.getLong("lng", 0)), radius(c))
        .setExpirationDuration(Geofence.NEVER_EXPIRE)
        .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER | Geofence.GEOFENCE_TRANSITION_EXIT)
        .build();
    // No trigger for already being there: turning it on at work must not ask at once.
    GeofencingRequest request = new GeofencingRequest.Builder()
        .setInitialTrigger(0)
        .addGeofence(fence)
        .build();
    try {
      LocationServices.getGeofencingClient(c).addGeofences(request, intent(c))
          .addOnSuccessListener(v -> {
            p.edit().putLong("watchedAt", System.currentTimeMillis()).apply();
            ok.run();
          })
          .addOnFailureListener(e -> failed.accept("The phone would not start watching. Check that Location is on."));
    } catch (SecurityException e) {
      failed.accept("Location is not allowed all the time.");
    }
  }

  static void stop(Context c) {
    Arrival.prefs(c).edit().putBoolean("on", false).putBoolean("inside", false)
        .remove("lat").remove("lng").apply();
    LocationServices.getGeofencingClient(c).removeGeofences(intent(c));
    Arrival.clear(c);
  }

  private static PendingIntent intent(Context c) {
    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;   // the system fills it in
    return PendingIntent.getBroadcast(c, 0, new Intent(c, GeofenceReceiver.class), flags);
  }
}
