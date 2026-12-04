/// Single source of truth for the mobile app version.
///
/// Keep in sync with:
///  * `mobile/pubspec.yaml` (`version:`)
///  * `src/lib/version.ts` (desktop / web)
///  * `src-tauri/tauri.conf.json`
///  * `package.json`
const String seleneAppVersion = '0.6.5';
const String seleneAppVersionTag = 'v$seleneAppVersion';
const String seleneEdition = 'Titan Edition';
