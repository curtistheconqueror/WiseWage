package io.github.curtistheconqueror.wisewage;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The phone forgets what it was watching when it restarts or the app is updated. */
public class BootReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    if (Places.on(context)) Places.watch(context, () -> {}, why -> {});
  }
}
