/**
 * Expo Config Plugin: withDooduoWidgets
 *
 * Integrates native Android (Jetpack Glance + AppWidgetProvider + WorkManager)
 * and native iOS (WidgetKit + SwiftUI + App Group `group.com.dooduo.shared`)
 * home-screen widgets into Expo Development Builds & EAS Build (`expo prebuild`).
 *
 * Note: Expo Go does NOT support native home-screen widget extensions or
 * custom native modules. Always build with `expo run:android`, `expo run:ios`,
 * or `eas build --profile development`.
 */

const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withEntitlementsPlist,
  withMainApplication,
  withStringsXml,
} = require('@expo/config-plugins');

const DEFAULT_APP_GROUP = 'group.com.dooduo.shared';
const ANDROID_WIDGET_PKG = 'com.dooduo.app.widget';
const WIDGET_RECEIVER_CLASS = `${ANDROID_WIDGET_PKG}.DooduoWidgetReceiver`;

function copyFileSafe(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/**
 * 1. Android: Register DooduoWidgetReceiver in AndroidManifest.xml
 */
function withAndroidWidgetManifest(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (!app) return cfg;

    app.receiver = app.receiver ?? [];
    const alreadyExists = app.receiver.some(
      (r) => r.$?.['android:name'] === WIDGET_RECEIVER_CLASS
    );

    if (!alreadyExists) {
      app.receiver.push({
        $: {
          'android:name': WIDGET_RECEIVER_CLASS,
          'android:exported': 'true',
          'android:label': '@string/dooduo_widget_label',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } },
              { $: { 'android:name': 'com.dooduo.app.action.REFRESH_WIDGET' } },
            ],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.appwidget.provider',
              'android:resource': '@xml/dooduo_widget_info',
            },
          },
        ],
      });
    }

    return cfg;
  });
}

/**
 * 2. Android: Add widget strings to res/values/strings.xml
 */
function withAndroidWidgetStrings(config) {
  return withStringsXml(config, (cfg) => {
    const strings = cfg.modResults.resources.string ?? [];
    const upsert = (name, value) => {
      const idx = strings.findIndex((s) => s.$?.name === name);
      if (idx >= 0) {
        strings[idx]._ = value;
      } else {
        strings.push({ $: { name }, _: value });
      }
    };
    upsert('dooduo_widget_label', 'Dooduo');
    upsert(
      'dooduo_widget_description',
      'See the latest doodle from your connected person on your home screen.'
    );
    cfg.modResults.resources.string = strings;
    return cfg;
  });
}

/**
 * 3. Android: Add Jetpack Glance + WorkManager dependencies to app/build.gradle
 */
function withAndroidWidgetGradle(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;

    if (!contents.includes('androidx.glance:glance-appwidget')) {
      const glanceBlock = [
        '    // Dooduo Phase 5 Native Home-Screen Widget (Jetpack Glance + WorkManager)',
        '    implementation("androidx.glance:glance-appwidget:1.1.0")',
        '    implementation("androidx.glance:glance-material3:1.1.0")',
        '    implementation("androidx.work:work-runtime-ktx:2.9.1")',
      ].join('\n');

      contents = contents.replace(
        /dependencies\s*\{/,
        `dependencies {\n${glanceBlock}\n`
      );
    }

    if (!contents.includes('compose true') && !contents.includes('compose = true')) {
      contents = contents.replace(
        /buildFeatures\s*\{/,
        'buildFeatures {\n        compose = true\n'
      );
    }

    cfg.modResults.contents = contents;
    return cfg;
  });
}

/**
 * 4. Android: Register DooduoWidgetBridgePackage in MainApplication.kt
 */
function withAndroidWidgetBridgeRegistration(config) {
  return withMainApplication(config, (cfg) => {
    let src = cfg.modResults.contents;
    const importLine = `import ${ANDROID_WIDGET_PKG}.DooduoWidgetBridgePackage`;

    if (!src.includes(importLine)) {
      src = src.replace(/(package\s+[^\n]+\n)/, `$1${importLine}\n`);
    }

    if (!src.includes('DooduoWidgetBridgePackage()')) {
      src = src.replace(
        /PackageList\(this\)\.packages\.apply\s*\{/,
        'PackageList(this).packages.apply {\n              add(DooduoWidgetBridgePackage())'
      );
    }

    cfg.modResults.contents = src;
    return cfg;
  });
}

/**
 * 5. Android: Copy Kotlin widget sources & XML provider metadata during expo prebuild
 */
function withAndroidWidgetSourceFiles(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const srcDir = path.join(projectRoot, 'targets', 'android-widget');
      const androidMain = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main');
      const javaPkgDir = path.join(androidMain, 'java', 'com', 'dooduo', 'app', 'widget');

      const kotlinFiles = [
        'DooduoWidgetData.kt',
        'DooduoWidget.kt',
        'DooduoWidgetReceiver.kt',
        'DooduoWidgetRefreshWorker.kt',
        'DooduoWidgetBridgeModule.kt',
      ];

      for (const file of kotlinFiles) {
        const from = path.join(srcDir, file);
        if (fs.existsSync(from)) {
          copyFileSafe(from, path.join(javaPkgDir, file));
        }
      }

      const xmlFrom = path.join(srcDir, 'res', 'xml', 'dooduo_widget_info.xml');
      if (fs.existsSync(xmlFrom)) {
        copyFileSafe(xmlFrom, path.join(androidMain, 'res', 'xml', 'dooduo_widget_info.xml'));
      }

      return cfg;
    },
  ]);
}

/**
 * 6. iOS: Ensure App Group entitlement (`group.com.dooduo.shared`) on main app target
 */
function withIosAppGroupEntitlement(config, appGroup) {
  return withEntitlementsPlist(config, (cfg) => {
    const groups = cfg.modResults['com.apple.security.application-groups'] ?? [];
    if (!groups.includes(appGroup)) {
      groups.push(appGroup);
    }
    cfg.modResults['com.apple.security.application-groups'] = groups;
    return cfg;
  });
}

/**
 * 7. iOS: Copy Swift/ObjC native bridge into main iOS target & stage WidgetKit
 *    extension sources into ios/DooduoWidgetExtension during expo prebuild
 */
function withIosWidgetSourceFiles(config) {
  return withDangerousMod(config, [
    'ios',
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const iosRoot = cfg.modRequest.platformProjectRoot;
      const srcDir = path.join(projectRoot, 'targets', 'ios-widget');

      // Copy main-app bridge files
      const appName = cfg.modRequest.projectName || 'Dooduo';
      const mainTargetDir = path.join(iosRoot, appName);
      for (const bridgeFile of ['DooduoWidgetBridge.swift', 'DooduoWidgetBridge.m']) {
        const from = path.join(srcDir, bridgeFile);
        if (fs.existsSync(from)) {
          copyFileSafe(from, path.join(mainTargetDir, bridgeFile));
        }
      }

      // Stage WidgetKit extension target directory
      const extDir = path.join(iosRoot, 'DooduoWidgetExtension');
      const extFiles = [
        'DooduoWidgetData.swift',
        'DooduoTimelineProvider.swift',
        'DooduoWidgetViews.swift',
        'DooduoWidget.swift',
        'DooduoWidgetExtension.entitlements',
        'Info.plist',
      ];
      for (const file of extFiles) {
        const from = path.join(srcDir, file);
        if (fs.existsSync(from)) {
          copyFileSafe(from, path.join(extDir, file));
        }
      }

      return cfg;
    },
  ]);
}

module.exports = function withDooduoWidgets(config, options = {}) {
  const appGroup = options.appGroup || DEFAULT_APP_GROUP;

  config = withAndroidWidgetManifest(config);
  config = withAndroidWidgetStrings(config);
  config = withAndroidWidgetGradle(config);
  config = withAndroidWidgetBridgeRegistration(config);
  config = withAndroidWidgetSourceFiles(config);
  config = withIosAppGroupEntitlement(config, appGroup);
  config = withIosWidgetSourceFiles(config);

  return config;
};
