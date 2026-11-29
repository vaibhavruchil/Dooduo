import type { ConfigContext, ExpoConfig } from 'expo/config';

const APP_ENV = process.env.EXPO_PUBLIC_APP_ENV ?? 'development';
const IOS_APP_GROUP = process.env.EXPO_PUBLIC_IOS_APP_GROUP ?? 'group.com.dooduo.shared';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: APP_ENV === 'production' ? 'Dooduo' : 'Dooduo Dev',
  slug: 'dooduo',
  version: '0.1.0',
  scheme: process.env.EXPO_PUBLIC_APP_SCHEME ?? 'dooduo',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  newArchEnabled: true,
  ios: {
    bundleIdentifier: APP_ENV === 'production' ? 'com.dooduo.app' : 'com.dooduo.app.dev',
    supportsTablet: false,
    entitlements: {
      'com.apple.security.application-groups': [IOS_APP_GROUP],
    },
    infoPlist: {
      UIBackgroundModes: ['remote-notification', 'fetch'],
      NSPhotoLibraryUsageDescription:
        'Dooduo uses your photo library only when you choose photos to share in your private two-person space.',
      NSCameraUsageDescription:
        'Dooduo uses your camera only when you capture a photo to share with your connected person.',
      NSPhotoLibraryAddUsageDescription:
        'Dooduo saves shared photos to your device only when you choose to download them.',
    },
  },
  android: {
    package: APP_ENV === 'production' ? 'com.dooduo.app' : 'com.dooduo.app.dev',
    adaptiveIcon: {
      backgroundColor: '#FAF9FB',
    },
    permissions: ['POST_NOTIFICATIONS', 'CAMERA', 'READ_MEDIA_IMAGES'],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [
          {
            scheme: 'dooduo',
            host: 'doodle',
          },
          {
            scheme: 'dooduo',
            host: 'invite',
          },
          {
            scheme: 'dooduo',
            host: 'memories',
          },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-sqlite',
    [
      'expo-image-picker',
      {
        photosPermission:
          'Allow Dooduo to access photos you pick for your private two-person memories.',
        cameraPermission:
          'Allow Dooduo to take a photo for your private two-person memories.',
      },
    ],
    [
      'expo-notifications',
      {
        color: '#A83C5B',
      },
    ],
    [
      './plugins/withDooduoWidgets',
      {
        appGroup: IOS_APP_GROUP,
      },
    ],
  ],
  extra: {
    appEnv: APP_ENV,
    iosAppGroup: IOS_APP_GROUP,
    eas: {
      projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID ?? '',
    },
  },
});
