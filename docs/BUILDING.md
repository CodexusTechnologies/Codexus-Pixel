# Building Codexus Pixel

Codexus Pixel uses one shared editor (in `src`) that is packaged for every platform:

<table>
  <tr><th align="left">Platform</th><th align="left">Technology</th><th align="left">Location</th></tr>
  <tr><td>Web</td><td>Vite production build</td><td><code>dist</code></td></tr>
  <tr><td>AI</td><td>ONNX Runtime Web with the U2Net small model</td><td><code>src/ai</code> and <code>public/models</code></td></tr>
  <tr><td>Windows, macOS, Linux</td><td>Electron with electron builder</td><td><code>desktop</code></td></tr>
  <tr><td>Android and iOS</td><td>Capacitor 8</td><td>Generated into <code>android</code> and <code>ios</code></td></tr>
  <tr><td>HarmonyOS NEXT</td><td>ArkTS with ArkWeb</td><td><code>harmonyos</code></td></tr>
</table>

## Requirements

* Node.js 22 or newer
* For Android: JDK 21 and the Android SDK (Android Studio)
* For iOS: a Mac with Xcode 26 or newer
* For HarmonyOS: DevEco Studio 5 or newer

## Web and desktop

```bash
npm install
npm run dev          # development server with live reload
npm run build        # production build in dist
npm run desktop      # run the desktop app
npm run dist:win     # Windows installer and portable app in release
npm run dist:mac     # macOS disk image in release (run on a Mac)
npm run dist:linux   # AppImage and deb in release
```

## Android

```bash
npm run build
npx cap add android                       # first time only
npx capacitor-assets generate --android   # icons and splash screens from assets
npx cap sync android
npx cap open android                      # build and run from Android Studio
```

## iOS

```bash
npm run build
npx cap add ios                           # first time only
npx capacitor-assets generate --ios
npx cap sync ios
npx cap open ios                          # select your team, then build and run from Xcode
```

## HarmonyOS NEXT

```bash
npm run harmony:sync
```

Then open the `harmonyos` folder in DevEco Studio, configure signing and build. The app serves the editor from its own package through ArkWeb, so it runs completely offline. Saving uses the system document picker and opening images uses the system photo picker.

## Automatic releases

The workflow in `.github/workflows/release.yml` builds everything when a tag that starts with `v` is pushed, or when it is started manually from the **Actions** tab. A second workflow, `.github/workflows/pages.yml`, publishes the web app to GitHub Pages on every push to `main`. The workflow in `.github/workflows/ci.yml` builds and tests every change.

To enable the web app the first time, open **Settings**, then **Pages**, and set **Source** to **GitHub Actions**.

## Code signing (optional, recommended for public distribution)

Add these as repository secrets under **Settings**, then **Secrets and variables**, then **Actions**. Builds work without them, but signed builds install without security notices and can be published in stores.

<table>
  <tr><th align="left">Platform</th><th align="left">Secrets</th><th align="left">Result</th></tr>
  <tr><td>Android</td><td><code>ANDROID_KEYSTORE_BASE64</code>, <code>ANDROID_KEYSTORE_PASSWORD</code>, <code>ANDROID_KEY_ALIAS</code>, <code>ANDROID_KEY_PASSWORD</code></td><td>Release signed APK plus an AAB for Google Play and Huawei AppGallery</td></tr>
  <tr><td>macOS</td><td><code>CSC_LINK</code>, <code>CSC_KEY_PASSWORD</code></td><td>Developer ID signed disk image</td></tr>
  <tr><td>Windows</td><td>A code signing certificate configured for electron builder</td><td>Installer without SmartScreen notices</td></tr>
  <tr><td>iOS</td><td>Apple Developer Program membership</td><td>TestFlight and App Store builds from Xcode or a signing step</td></tr>
  <tr><td>HarmonyOS</td><td>Huawei developer account</td><td>Signed HAP and APP packages for AppGallery</td></tr>
</table>

Create an Android keystore once and keep it safe, because every future update must be signed with the same key:

```bash
keytool -genkeypair -v -keystore codexus-pixel.jks -alias codexuspixel -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 codexus-pixel.jks   # paste the output into ANDROID_KEYSTORE_BASE64
```

## Tests

```bash
npm run build
pip install playwright && python3 -m playwright install chromium
python3 tests/smoke_test.py
python3 tests/features_test.py
python3 tests/pro_test.py
python3 tests/audit_test.py
```

## Screenshots

`npm run screenshots` regenerates every image in `docs/screenshots` and the README banner from the current build.
