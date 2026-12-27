package io.github.curtistheconqueror.wisewage;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** WiseWage for Android: the web page, packaged, plus what a web page cannot do. */
public class MainActivity extends Activity {
  // A name Android reserves for serving an app's own files; nothing is ever fetched from it.
  private static final String HOST = "appassets.androidplatform.net";
  private static final int PICK_FILE = 1, SAVE_FILE = 2;
  private static final int ASK_LOCATION = 11, ASK_ALWAYS = 12, ASK_NOTIFY = 13;

  private WebView web;
  private ValueCallback<Uri[]> chooser;
  private String saving;
  private int wantedRadius = 201;

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    web = new WebView(this);
    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(Color.BLACK);
    root.addView(web);
    // Keep the page clear of the status bar, the gesture bar and the keyboard.
    root.setOnApplyWindowInsetsListener((view, insets) -> {
      if (Build.VERSION.SDK_INT >= 30) {
        android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars()
            | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        view.setPadding(i.left, i.top, i.right, i.bottom);
        return WindowInsets.CONSUMED;
      }
      view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
          insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
      return insets.consumeSystemWindowInsets();
    });
    setContentView(root);

    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setDatabaseEnabled(true);
    settings.setAllowFileAccess(false);
    if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
      WebView.setWebContentsDebuggingEnabled(true);
    }
    web.addJavascriptInterface(new Bridge(), "WiseWageAndroid");
    web.setWebViewClient(new Pages());
    web.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (chooser != null) chooser.onReceiveValue(null);
        chooser = callback;
        try {
          startActivityForResult(params.createIntent(), PICK_FILE);
        } catch (android.content.ActivityNotFoundException e) {
          chooser = null;
          return false;
        }
        return true;
      }
    });
    web.loadUrl("https://" + HOST + "/index.html");
    Places.renew(this);
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
  }

  @Override
  protected void onResume() {
    super.onResume();
    web.onResume();
    run("window.wwArrival && window.wwArrival()");
  }

  @Override
  protected void onPause() {
    web.onPause();
    super.onPause();
  }

  private void run(String script) {
    web.post(() -> web.evaluateJavascript(script, null));
  }

  /** Serves the packaged page. Anything that is not the app's own opens in the browser. */
  private class Pages extends WebViewClient {
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
      Uri url = request.getUrl();
      if (!HOST.equals(url.getHost())) return null;
      String path = url.getPath() == null ? "" : url.getPath().replaceFirst("^/", "");
      if (path.isEmpty()) path = "index.html";
      String type = path.endsWith(".html") ? "text/html" : path.endsWith(".png") ? "image/png"
          : path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".js") ? "text/javascript"
          : "application/json";
      try {
        return new WebResourceResponse(type, "utf-8", getAssets().open(path));
      } catch (IOException e) {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null,
            new ByteArrayInputStream(new byte[0]));
      }
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      if (HOST.equals(request.getUrl().getHost())) return false;
      try {
        startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
      } catch (android.content.ActivityNotFoundException e) {
        // Nothing on the phone can open it.
      }
      return true;
    }
  }

  /** What the page can ask of the phone. Only the packaged page is ever loaded here. */
  private class Bridge {
    @JavascriptInterface
    public String status() {
      try {
        return new JSONObject()
            .put("on", Places.on(MainActivity.this) && Places.allowed(MainActivity.this)
                && Arrival.mayNotify(MainActivity.this))
            .put("radius", Places.radius(MainActivity.this))
            .put("waiting", Arrival.waiting(MainActivity.this))
            .toString();
      } catch (JSONException e) {
        return "{}";
      }
    }

    @JavascriptInterface
    public String takeAction() {
      return Arrival.takeTap(MainActivity.this);
    }

    @JavascriptInterface
    public void done() {
      Arrival.done(MainActivity.this);
    }

    @JavascriptInterface
    public void sync(String json) {
      Arrival.sync(MainActivity.this, json);
    }

    @JavascriptInterface
    public void setPlace(int radius) {
      runOnUiThread(() -> {
        wantedRadius = radius;
        nextStep();
      });
    }

    @JavascriptInterface
    public void setRadius(int radius) {
      Arrival.prefs(MainActivity.this).edit().putInt("radius", radius).apply();
      runOnUiThread(() -> Places.watch(MainActivity.this, () -> {}, why -> tell(false, why)));
    }

    @JavascriptInterface
    public void turnOff() {
      Places.stop(MainActivity.this);
    }

    @JavascriptInterface
    public void test() {
      Arrival.show(MainActivity.this, true);
    }

    @JavascriptInterface
    public void saveFile(String name, String text, String type) {
      runOnUiThread(() -> {
        saving = text;
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type.split(";")[0])
            .putExtra(Intent.EXTRA_TITLE, name);
        try {
          startActivityForResult(create, SAVE_FILE);
        } catch (android.content.ActivityNotFoundException e) {
          Toast.makeText(MainActivity.this, "No app here can save files.", Toast.LENGTH_LONG).show();
        }
      });
    }
  }

  /* ---- turning it on: one permission at a time, then where "here" is ---- */

  private void nextStep() {
    if (!Places.has(this, Manifest.permission.ACCESS_FINE_LOCATION)) {
      requestPermissions(new String[] {
          Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, ASK_LOCATION);
    } else if (Build.VERSION.SDK_INT >= 29 && !Places.has(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
      // Said before the system asks: what is collected, when, and why.
      new AlertDialog.Builder(this)
          .setTitle("Location while the app is closed")
          .setMessage("WiseWage uses your location in the background, even when it is closed, only to "
              + "notice that you have arrived at work and ask if you want to clock in. It stays on this "
              + "phone and is never sent anywhere.\n\nOn the next screen choose “Allow all the time”.")
          .setPositiveButton("Continue", (d, w) -> requestPermissions(
              new String[] {Manifest.permission.ACCESS_BACKGROUND_LOCATION}, ASK_ALWAYS))
          .setNegativeButton("Not now", (d, w) -> tell(false, "Left off."))
          .setOnCancelListener(d -> tell(false, "Left off."))
          .show();
    } else if (Build.VERSION.SDK_INT >= 33 && !Arrival.mayNotify(this)) {
      requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, ASK_NOTIFY);
    } else {
      markHere();
    }
  }

  @Override
  public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
    boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
    if (granted) nextStep();
    else if (code == ASK_LOCATION) tell(false, "Allow precise location so it can tell when you are at work.");
    else if (code == ASK_ALWAYS) tell(false, "Choose “Allow all the time” so it can notice you arriving. "
        + "If nothing opened, change it in the phone’s Settings under Apps, WiseWage, Permissions.");
    else if (code == ASK_NOTIFY) tell(false, "Allow notifications so it can ask you.");
  }

  private void markHere() {
    try {
      LocationServices.getFusedLocationProviderClient(this)
          .getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null)
          .addOnSuccessListener(this, here -> {
            if (here == null) {
              tell(false, "Could not find you. Check that Location is on and try again.");
              return;
            }
            Places.save(this, here.getLatitude(), here.getLongitude(), wantedRadius);
            Places.watch(this, () -> tell(true, "Saved. You will be asked the next time you arrive."),
                why -> tell(false, why));
          })
          .addOnFailureListener(this, e -> tell(false, "Could not find you. Check that Location is on."));
    } catch (SecurityException e) {
      tell(false, "Location was not allowed.");
    }
  }

  private void tell(boolean ok, String message) {
    run("window.wwPlace && window.wwPlace(" + ok + "," + JSONObject.quote(message) + ")");
  }

  @Override
  protected void onActivityResult(int code, int result, Intent data) {
    super.onActivityResult(code, result, data);
    if (code == PICK_FILE && chooser != null) {
      chooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
      chooser = null;
    } else if (code == SAVE_FILE) {
      if (result == RESULT_OK && data != null && data.getData() != null && saving != null) {
        try (OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) {
          out.write(saving.getBytes(StandardCharsets.UTF_8));
          Toast.makeText(this, "Saved.", Toast.LENGTH_SHORT).show();
        } catch (IOException | NullPointerException e) {
          Toast.makeText(this, "Could not save the file.", Toast.LENGTH_LONG).show();
        }
      }
      saving = null;
    }
  }
}
