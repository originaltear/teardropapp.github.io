/**
 * Turns on the R8 settings Play lists as missing under "Optimer din apps
 * hukommelse og ydeevne med R8-optimering", measured against release 14:
 *
 *   R8-konfiguration
 *     ✅ Optimeret tilstand            (full mode, on by default since AGP 8.0)
 *     ✅ Ressourcekomprimering         (expo-build-properties)
 *     ⊖ Ressourcekomprimering er optimeret   ← this file
 *     ⊖ Klasser til ompakning                ← extraProguardRules in app.json
 *
 * Optimized resource shrinking hands resource shrinking to R8 so it sees code
 * and resources as one graph, instead of aapt2 keeping every resource that any
 * removed code might once have referenced. It arrived in AGP 8.12 behind this
 * flag and becomes the default in AGP 9.0, which Expo will bring later.
 *
 * The third part is code optimization itself, which Play requires from February
 * 2027. Expo's template starts from proguard-android.txt, and that file says
 * -dontoptimize, so R8 shrinks and renames but never optimizes. The template
 * for SDK 58 uses proguard-android-optimize.txt; until then it is swapped here.
 *
 * expo-build-properties has no option for either, and android/ is generated fresh
 * by prebuild on EAS, so editing the Gradle files by hand would be thrown
 * away. A config plugin is the only place this survives.
 *
 * Release builds only, so it cannot be tested from the dev client: check the
 * next production build starts, its images and icons are intact, and that Play
 * reports the lines as enabled.
 */
const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

const PROPERTIES = [
  ['android.r8.optimizedResourceShrinking', 'true'],
];

const OPTIMIZED = 'proguard-android-optimize.txt';

function withOptimizedCode(config) {
  return withAppBuildGradle(config, cfg => {
    cfg.modResults.contents = cfg.modResults.contents.replace(
      /(getDefaultProguardFile\(["'])proguard-android\.txt(?=["']\))/g, `$1${OPTIMIZED}`,
    );
    // Without this a changed template would turn optimization off unnoticed.
    if (!cfg.modResults.contents.includes(OPTIMIZED)) {
      throw new Error(`withR8Extras: could not switch app/build.gradle to ${OPTIMIZED}`);
    }
    return cfg;
  });
}

module.exports = function withR8Extras(config) {
  return withGradleProperties(withOptimizedCode(config), cfg => {
    for (const [key, value] of PROPERTIES) {
      const existing = cfg.modResults.find(
        item => item.type === 'property' && item.key === key,
      );
      if (existing) {
        existing.value = value;
      } else {
        cfg.modResults.push({ type: 'property', key, value });
      }
    }
    return cfg;
  });
};
