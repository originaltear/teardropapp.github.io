/**
 * What modules/teardrop-phone needs in the app itself: the shortcuts have to be
 * named on the app's own first screen, and the bar behind the phone's buttons
 * follows the app's theme.
 */
const { AndroidConfig, withAndroidManifest, withAndroidStyles } = require('expo/config-plugins');

const SHORTCUTS = 'android.app.shortcuts';

function withShortcuts(config) {
  return withAndroidManifest(config, cfg => {
    const main = AndroidConfig.Manifest.getMainActivityOrThrow(cfg.modResults);
    main['meta-data'] = [
      ...(main['meta-data'] ?? []).filter(m => m.$['android:name'] !== SHORTCUTS),
      { $: { 'android:name': SHORTCUTS, 'android:resource': '@xml/shortcuts' } },
    ];
    return cfg;
  });
}

/** See-through with light buttons, over our own dark background. */
function withDarkNavigationBar(config) {
  return withAndroidStyles(config, cfg => {
    const parent = AndroidConfig.Styles.getAppThemeGroup();
    const set = (name, value) => {
      cfg.modResults = AndroidConfig.Styles.setStylesItem({
        xml: cfg.modResults, parent, item: AndroidConfig.Resources.buildResourceItem({ name, value }),
      });
    };
    set('android:enforceNavigationBarContrast', 'false');
    set('android:windowLightNavigationBar', 'false');
    return cfg;
  });
}

module.exports = config => withDarkNavigationBar(withShortcuts(config));
