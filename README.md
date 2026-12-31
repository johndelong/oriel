# Oriel

Oriel is a private, wall-mounted family dashboard for shared calendars and
kids' chore boards. It syncs Google Calendar into a local cache, keeps chore and
reward data in SQLite, and is designed for full-screen touch displays and
tablets on a home network.

Calendar events remain available when Google is unreachable. Chore boards can
reset nightly or weekly without a scheduled reset job, and extra jobs feed a
points-and-rewards system. Kids can claim jobs and redeem earned rewards;
parents configure the catalog and household rules. Configuration and parent
controls can be protected with a PIN.

## Install at home

Oriel is distributed as a container image. The host needs Docker and curl:

```bash
curl -fsSL https://raw.githubusercontent.com/johndelong/oriel/main/scripts/install.sh | bash
cd ~/oriel
```

Edit `~/oriel/.env` and set at least:

```dotenv
TZ=America/Detroit
COOKIE_SECRET=replace-with-a-long-random-value
```

Then start Oriel:

```bash
./scripts/update.sh
```

Open `http://your-host.local:8080` on each tablet or wall display and add it to
the home screen. Household data is stored in the `oriel-data` Docker volume and
survives application updates.

An install from before the rename (in `~/hearth`) moves over with
`./scripts/migrate-from-hearth.sh`. It copies the data into the `oriel-data`
volume and leaves the old volume and a backup in place.

The optional macOS update agent enables the update button inside Settings:

```bash
./scripts/install-updater.sh
```

## Android wall display

`apps/android` is a Capacitor app that loads Oriel from your server, keeps the
screen on, and hides the system bars. Server changes reach it without a new
APK. Building it needs JDK 21 and the Android SDK, from Android Studio or the
SDK command-line tools. Point `JAVA_HOME` at the JDK and `ANDROID_HOME` at the
SDK, then build against your server's address:

```bash
cd apps/android
ORIEL_SERVER_URL=http://your-host.local:8080 npm run apk
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. To
install it, turn on Developer options and USB debugging on the device, connect
it, and run `adb install -r` with that path. Alternatively, copy the APK to the
device and open it, allowing installs from unknown sources when asked. The
server address is fixed when the app is built, so rebuild if it changes.

To open Oriel when the device boots, allow it to display over other apps, either
in Android's app settings or with
`adb shell appops set com.johndelong.oriel SYSTEM_ALERT_WINDOW allow`.

To keep wireless debugging on across reboots, grant
`adb shell pm grant com.johndelong.oriel android.permission.WRITE_SECURE_SETTINGS`;
Oriel then turns it back on at boot. Its port changes at every boot, and
`./connect.sh <device-ip>` finds it and reconnects a computer already paired
with the device.

To add Google accounts from the app, create a second OAuth client of type
Android in the same Google Cloud project as the [web client](#google-calendar),
with package name `com.johndelong.oriel` and the SHA-1 of the key that signed
the APK. Oriel needs nothing from it. For a debug build:

```bash
keytool -list -v -keystore ~/.android/debug.keystore -storepass android
```

Accounts added this way are also signed in to Android on the device.

### Voice

Once a [voice engine](https://github.com/johndelong/voice-engine) is connected
under Settings → Home → Voice, the Android app listens for a wake word on the
device and, once it hears one, streams the conversation to that engine through
the Oriel server. For an engine on the same computer as Oriel's server, its
address is `ws://host.docker.internal:8899/ws`. Until then, audio never leaves the device. It needs the microphone
permission, granted when the app first asks or with
`adb shell pm grant com.johndelong.oriel android.permission.RECORD_AUDIO`.
The wake word is currently "hey jarvis".

## Google Calendar

1. Enable the Google Calendar API in a Google Cloud project.
2. Configure an External OAuth consent screen and add the participating adults
   as test users. Publish the app if refresh tokens should not expire after the
   testing period.
3. Create a Web application OAuth client with this redirect URI:

   ```text
   http://localhost:8080/api/google/callback
   ```

4. Add the credentials to `~/oriel/.env`:

   ```dotenv
   GOOGLE_CLIENT_ID=your-client-id
   GOOGLE_CLIENT_SECRET=your-client-secret
   ```

5. Restart Oriel, open it through `http://localhost:8080` on the host, and use
   **Settings › Calendar › Add a Google account**. Google only accepts a
   `localhost` or public HTTPS address here, so a browser that opens Oriel by
   its LAN address cannot sign in; the [Android app](#android-wall-display) can. If the
   host has no browser, forward the port from another computer:

   ```bash
   ssh -L 8080:localhost:8080 you@your-host.local
   ```

6. Assign each imported calendar to a family member in Settings.

## Local development

Requires Node 24 or newer.

```bash
npm install
npm run dev
```

The web client runs at `http://localhost:5173` and proxies API requests to port
8080. To run the production build locally:

```bash
npm run build
npm start
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATABASE_PATH` | `./data/dashboard.db` | SQLite database path |
| `PUBLIC_URL` | `http://localhost:$PORT` | Public base URL and OAuth redirect base |
| `GOOGLE_CLIENT_ID` | — | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | — | Google OAuth client secret |
| `COOKIE_SECRET` | development value | Cookie plugin secret; set a random production value |
| `CREDENTIAL_ENCRYPTION_KEY` | `COOKIE_SECRET` | Key used to encrypt stored Google tokens; keep stable across updates |
| `TRUST_PROXY` | `false` | Enable only behind a trusted reverse proxy |
| `TZ` | system timezone | Chore reset and calendar day boundaries |
| `APP_VERSION` | `dev` | Version reported by the server |
| `UPDATE_REPO` | `johndelong/oriel` | GitHub repository used for update checks |
| `UPDATE_CHECK_TOKEN` | — | Optional GitHub token for a higher rate limit |
| `ORIEL_IMAGE` | `ghcr.io/johndelong/oriel` | Container image installed by the updater |
| `UPDATE_CONTROL_DIR` | `/control` | Container-side update-agent directory |
| `ORIEL_CONTROL_DIR` | `./.oriel-control` | Host-side update-agent directory |

Oriel is intended for a trusted home network. Put it behind HTTPS and normal
network access controls before exposing it outside that network.
