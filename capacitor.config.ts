import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.workoutlog.app',
  appName: 'Workout Log',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
  },
  plugins: {
    CapacitorHttp: {
      enabled: false,
    },
    LocalNotifications: {
      iconColor: '#1d4ed8',
    },
  },
};

export default config;
