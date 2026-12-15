# Getting 5letters into the app stores

The store apps are the website's own files wrapped with
[Capacitor](https://capacitorjs.com). The iOS project is in `ios/`, the Android
project in `android/`. Neither has been built or run on a device yet.

## Building

Needs Node 24 or newer.

```bash
npm install
npm run cap:sync      # builds the CSS, fills dist/, copies it into ios/ and android/
npx cap open ios      # opens Xcode (Mac only)
npx cap open android  # opens Android Studio
```

Run `npm run cap:sync` again after any change to the web files. The website
does not use `dist/`; it is served straight from the repository.

In Xcode: select the App target, choose your team under Signing & Capabilities,
then run on a simulator or phone.

## Things that are decided but easy to change before the first upload

| What | Value | Where |
|---|---|---|
| App name | 5letters | `capacitor.config.json` |
| App ID | `fun.fiveletters.app` | `capacitor.config.json`, then `ios/` and `android/` (search for it) |
| Icon and splash | generated from `tools/app-icon.svg` | see below |
| Version | 1.0 | Xcode / `android/app/build.gradle` |

The app ID cannot be changed once an app is published under it.

To change the icon: edit `tools/app-icon.svg`, then

```bash
npm i --no-save playwright
npm run build:icons                 # website icons
node tools/build-native-art.js      # sources in resources/
npx @capacitor/assets generate --assetPath resources --ios --android
```

## What differs inside the app

- Invite links point at `https://www.5letters.fun/` (`publicUrl` in `config.js`),
  because the app's own address is not a web address.
- Sharing and haptics use the phone's own (Capacitor Share and Haptics plugins).
- No service worker: the app carries its files with it.

## Still to do before submitting

- [ ] Run on a real iPhone and Android phone; play a two-player game between them.
- [ ] Opening an invite link should open the app when it is installed
      (universal links on iOS, app links on Android). Until then the link opens
      the website, which works but is a different "device" from the app.
- [ ] Put a contact address on `support.html` (marked "to be added") and read
      `privacy.html` through — it is a draft describing what the code does.
- [ ] App Store Connect / Play Console listings: description, screenshots,
      privacy "nutrition label" (data collected: user content and usage data,
      not linked to identity), age rating, support and privacy URLs
      (`https://www.5letters.fun/support.html`, `/privacy.html`).
- [ ] Decide whether portrait-only is wanted (iPhone currently allows landscape).
- [ ] A way to delete your data from inside the app would smooth Apple review.
