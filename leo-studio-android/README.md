# Leo Studio (Android)

Native Kotlin + Jetpack Compose companion for **Leo Studio**
(`https://leomabuku.me/studio/`). Same account, same API, same data as the web
Studio. No second backend and no WebView.

## Status — honest

| Area | State |
|---|---|
| Sign-in (one-time code → device token) | Written, server side verified against a live server |
| Token storage (Android Keystore, AES-GCM) | Written |
| Token expiry and revocation | Written, verified server side |
| Overview, Messages, Media list, Publishing history | Written |
| Content editing and publishing with undo | Written |
| Image upload and safe delete | Written (client), server verified |
| Notifications | Not started |
| **Compiled and run on a device** | **Not yet** |

**The Kotlin has never been compiled.** This project was written in an
environment with no JDK, Gradle or Android SDK, and no way to install them. Every
file has been checked for balanced delimiters, duplicate imports, unused imports,
and package/directory agreement, and the screens were designed against API
responses captured from a running server — but "it compiles" is not something
that has been verified. The first Gradle sync is the real test.

## Stack

- Kotlin 2.0.21, Jetpack Compose + Material 3, min SDK 26, target SDK 35
- Bearer-token auth against `https://leomabuku.me/api/studio/*`
- `SecureTokenStore`: AES-256-GCM via the Android Keystore; the key never leaves
  the device, and a restored backup cannot decrypt the token

## Signing in

1. Open `https://leomabuku.me/studio` in a browser, go to **Settings**.
2. Tap **Sign in a phone**. A one-time code appears.
3. Type it in the app. It works once and expires in five minutes.

The app never sees a GitHub password. The code is exchanged for a device token
that is stored encrypted and expires after 90 days.

If a phone is lost: **Settings → Sign out everywhere** in the browser. That
revokes the app token as well as every browser session.

## Building

```bash
# Requires a JDK 17 and the Android SDK.
cd leo-studio-android
./gradlew assembleDebug     # no wrapper is committed yet; use your installed Gradle
```

There is no Gradle wrapper in this repository, so build with an installed
Gradle 8.x. Adding the wrapper is a one-command change once a JDK is available:
`gradle wrapper --gradle-version 8.9`.

## Design decisions

- **Every editor field is multi-line.** A single-line field silently drops a
  newline; the web editor damaged the hero headline this way once, and a phone
  keyboard makes it easier to hit.
- **The editor edits the record as JSON text.** The manifest's records vary by
  section, so a generated form would guess at the shape and lose fields. The
  server validates what the app sends.
- **Deleting media is two requests.** The first is a dry run listing every page
  that uses the image. Nothing is deleted without an explicit confirmation.
- **A 401 always clears the token** and returns to sign-in, because an expired
  token can never start working again.
- **`allowBackup` is false.** A backup would carry an undecryptable token and one
  more place a credential could be copied from.
