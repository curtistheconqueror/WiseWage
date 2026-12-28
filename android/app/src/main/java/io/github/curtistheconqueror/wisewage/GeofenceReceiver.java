package io.github.curtistheconqueror.wisewage;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingEvent;

public class GeofenceReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    GeofencingEvent event = GeofencingEvent.fromIntent(intent);
    if (event == null || event.hasError() || !Places.on(context)) return;
    int transition = event.getGeofenceTransition();
    if (transition == Geofence.GEOFENCE_TRANSITION_ENTER) Arrival.arrived(context);
    else if (transition == Geofence.GEOFENCE_TRANSITION_EXIT) Arrival.left(context);
  }
}
