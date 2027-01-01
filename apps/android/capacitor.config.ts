import type { CapacitorConfig } from '@capacitor/cli';

// The app is a shell around the Oriel server on the home network, not a
// bundled copy of the client: the client depends on same-origin cookies, the
// event stream, and the server's own updater. The address is baked in at sync
// time, so changing it means running `npm run apk` again.
const serverUrl = process.env.ORIEL_SERVER_URL?.trim();
if (!serverUrl) {
  throw new Error('Set ORIEL_SERVER_URL to the Oriel server address, e.g. ORIEL_SERVER_URL=http://your-host.local:8080');
}

const config: CapacitorConfig = {
  appId: 'com.johndelong.oriel',
  appName: 'Oriel',
  webDir: 'www',
  server: {
    url: serverUrl,
    // Shown at launch and whenever the server URL cannot be loaded; it opens
    // the dashboard once the server answers.
    errorPath: 'index.html',
    // That page is served from this scheme, and an https page may not check on
    // a plain HTTP server.
    androidScheme: 'http',
    // The server is plain HTTP on a trusted home network.
    cleartext: true,
  },
  android: {
    // Lets `chrome://inspect` attach to the WebView from a computer over adb.
    webContentsDebuggingEnabled: true,
  },
};

export default config;
