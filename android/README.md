# WiseWage for Android (test app)

The web app (`../index.html`) packaged as an Android app, plus one thing a web page cannot do:
notice that you have arrived at work and ask whether to clock in.

## Install (testers)

1. On the Android phone, open
   <https://github.com/curtistheconqueror/WiseWage/releases/download/android-test/WiseWage-test.apk>
2. Open the downloaded file. Android asks to allow installs from your browser; allow it, then Install.
   Play Protect may say it does not know this developer: choose "Install anyway".
3. Open WiseWage and go through setup. It starts empty.
4. At work, turn on **Ask me to clock in when I get to work** ("Use where I am now").
   Allow precise location, then **Allow all the time**, then notifications.
5. Tap **Show me a test notification** to see it. Its buttons clock you in for real.
6. The real test: leave the area and come back. It can take a few minutes after you arrive.

Later builds install over the old one and keep your data.

## What it does with location

The phone watches one circle (1/8 or 1/4 mile) around the spot you saved. The spot is stored only
on the phone, is left out of cloud backup, and is deleted when you turn the feature off. The web
page never receives a location. Google Play services does the watching.

## Building

GitHub Actions builds it (`.github/workflows/android.yml`) and attaches the APK to the
`android-test` pre-release.

`test-signing.keystore` is public on purpose, so every test build installs over the last one.
Anyone could sign with it, so testers should install only from the link above, and it must
**never** be used for Google Play. A Play release needs a new private key, a privacy policy and
Google's background-location declaration.
