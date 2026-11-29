import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.urbeat.app',
  appName: 'urbeat',
  webDir: 'dist/frontend/browser',
  server: {
    // Pinned explicitly: the WebView origin is part of the API's CORS allow-list and of the
    // refresh-cookie decision, so it must not drift when Capacitor changes a default.
    // Android serves the bundle from `https://localhost`; iOS uses `capacitor://localhost`.
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
};

export default config;
