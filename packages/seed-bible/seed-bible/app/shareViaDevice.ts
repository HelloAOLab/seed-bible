/**
 * Opens the device's own share sheet, where there is one. Never rejects:
 * closing the sheet without sharing rejects `navigator.share`, and that isn't
 * a failure.
 */
export async function shareViaDevice(data: ShareData): Promise<void> {
  try {
    await navigator.share?.(data);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    console.error("Failed to open the device's share sheet.", error);
  }
}
