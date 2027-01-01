import { signal } from "@preact/signals";

/** Handing files to the phone, for the iOS/Android apps. */
export interface NativeFiles {
  /** Opens the phone's share sheet with the file. */
  share: (file: File) => Promise<"shared" | "cancelled">;
  /**
   * Keeps the file on the phone: "saved" when it went straight to the
   * Documents folder, otherwise what happened to the share sheet that was
   * opened instead for the person to save it from.
   */
  save: (file: File) => Promise<"saved" | "shared" | "cancelled">;
}

/**
 * Null on the website, which shares and downloads through the browser. The
 * apps' web views can't do either with a file, so `standalone/native.ts`, the
 * only code that loads Capacitor, fills this in.
 */
export const nativeFiles = signal<NativeFiles | null>(null);
