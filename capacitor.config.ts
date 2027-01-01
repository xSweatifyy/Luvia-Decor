import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'cz.luviadecor.admin',
  appName: 'Luvia Decor Administrace',
  webDir: 'dist',
  server: {
    url: 'https://www.luvia-decor.cz/#admin',
    cleartext: false,
    allowNavigation: ['www.luvia-decor.cz', 'luvia-decor.cz'],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
