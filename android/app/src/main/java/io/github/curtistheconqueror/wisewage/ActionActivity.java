package io.github.curtistheconqueror.wisewage;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/** A button on the notification: note which one, then open the app, which does the clocking. */
public class ActionActivity extends Activity {
  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    String action = getIntent().getAction();
    if (action != null && action.startsWith("ww.")) Arrival.tapped(this, action.substring(3));
    startActivity(new Intent(this, MainActivity.class)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP
            | Intent.FLAG_ACTIVITY_SINGLE_TOP));
    finish();
  }
}
