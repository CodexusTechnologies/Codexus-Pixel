<p align="center"><img src="images/icon.png" width="96" alt="Codexus Pixel"></p>

# Installing Codexus Pixel

All installers are available on the <a href="https://github.com/CodexusTechnologies/Codexus-Pixel/releases/latest"><b>Releases page</b></a>. Pick the section for your device.

## 🪟 Windows 10 and 11

1. Download **CodexusPixel_Setup_1.2.0_Windows_x64.exe**
2. Open the file. If Windows SmartScreen shows a notice, select **More info** and then **Run anyway**
3. Choose the installation folder and follow the setup steps
4. Start Codexus Pixel from the desktop shortcut or the Start menu

Prefer not to install? Download **CodexusPixel_Portable_1.2.0_Windows.exe** and run it from any folder or USB drive.

To uninstall, open **Settings**, then **Apps**, select **Codexus Pixel** and choose **Uninstall**.

## 🍎 macOS 12 and newer

1. Download **CodexusPixel_1.2.0_macOS_Universal.dmg**
2. Open the disk image and drag **Codexus Pixel** into the **Applications** folder
3. The first time, right click (or Control click) the app in Applications and choose **Open**, then confirm with **Open**. This is only needed once
4. If macOS still blocks the app, open **System Settings**, then **Privacy and Security**, and select **Open Anyway**

The same app runs natively on Apple silicon (M series) and Intel Macs.

## 🐧 Linux

**AppImage (works on most distributions)**

```bash
chmod +x CodexusPixel_1.2.0_Linux_x86_64.AppImage
./CodexusPixel_1.2.0_Linux_x86_64.AppImage
```

**Ubuntu and Debian**

```bash
sudo apt install ./CodexusPixel_1.2.0_Linux_amd64.deb
```

## 🤖 Android 7 and newer

1. On your phone or tablet, download **CodexusPixel_1.2.0_Android.apk**
2. Open the downloaded file from the notification or the Files app
3. If asked, allow your browser or Files app to **Install unknown apps**
4. Tap **Install**, then **Open**

Exported images open the Android share sheet, so you can save them to Gallery, Google Photos, Drive or send them to any app.

**Huawei and Honor devices with HarmonyOS 2, 3 or 4** install the same APK in exactly the same way.

## 📱 iPhone and iPad

Apple only allows apps from the App Store, TestFlight or a signed developer build on iPhone and iPad. Until Codexus Pixel is listed in the App Store you can use any of these options:

* **Use the web app (easiest).** Open <a href="https://codexustechnologies.github.io/Codexus-Pixel/">the web app</a> in Safari, tap **Share** and choose **Add to Home Screen**. It opens full screen like a regular app
* **Sideload the IPA.** Download **CodexusPixel_1.2.0_iOS.ipa** and install it with a sideloading tool such as AltStore or Sideloadly, which signs it with your own Apple ID
* **TestFlight and App Store.** Codexus Technologies can publish signed builds through the pipeline described in the [Build guide](BUILDING.md)

## 🔷 HarmonyOS NEXT (HarmonyOS 5 and newer)

HarmonyOS NEXT installs apps from AppGallery or from builds signed with a Huawei developer certificate.

1. Download **CodexusPixel_1.2.0_HarmonyOS_Project.zip** and unzip it
2. Open the `harmonyos` folder in **DevEco Studio**
3. Open **File**, then **Project Structure**, then **Signing Configs**, and select **Automatically generate signature** while signed in with a Huawei developer account
4. Connect the device with USB debugging enabled and press **Run**, or choose **Build**, then **Build Hap(s)/APP(s)** to create a package for AppGallery

## 🌐 Web app

Open <a href="https://codexustechnologies.github.io/Codexus-Pixel/"><b>the Codexus Pixel web app</b></a> in Chrome, Edge, Safari or Firefox. Nothing to install, and your photos never leave your device.

To keep it like an app: in Chrome or Edge choose **Install Codexus Pixel** from the address bar, and in Safari use **Add to Home Screen** or **Add to Dock**.

## System requirements

<table>
  <tr><th align="left">Platform</th><th align="left">Minimum</th><th align="left">Recommended</th></tr>
  <tr><td>Windows</td><td>Windows 10, 4 GB memory</td><td>Windows 11, 8 GB memory</td></tr>
  <tr><td>macOS</td><td>macOS 12 Monterey, 4 GB memory</td><td>Apple silicon, 8 GB memory</td></tr>
  <tr><td>Linux</td><td>64 bit distribution from 2020 or newer</td><td>8 GB memory</td></tr>
  <tr><td>Android</td><td>Android 7, 3 GB memory</td><td>Android 12 or newer</td></tr>
  <tr><td>iOS and iPadOS</td><td>iOS 15</td><td>iOS 17 or newer</td></tr>
  <tr><td>HarmonyOS</td><td>HarmonyOS NEXT 5 (API 12)</td><td>Latest HarmonyOS</td></tr>
  <tr><td>Web</td><td>Any current browser</td><td>Latest Chrome, Edge or Safari</td></tr>
</table>
