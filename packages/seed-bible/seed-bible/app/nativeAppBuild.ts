import { signal } from "@preact/signals";

/**
 * The installed iOS/Android app's own build number (Android `versionCode`,
 * iOS `CFBundleVersion`), or null on the website. Filled in by
 * `standalone/native.ts`, which is the only code that loads Capacitor, so
 * the website never downloads it.
 */
export const nativeAppBuild = signal<string | null>(null);
