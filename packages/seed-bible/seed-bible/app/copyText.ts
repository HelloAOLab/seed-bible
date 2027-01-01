/**
 * Puts `text` on the clipboard, and says whether it got there. The browsers
 * inside messaging apps often refuse the modern way, or don't have it, but
 * still allow the old one.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    console.warn("Couldn't copy with the Clipboard API.", error);
  }
  const area = document.createElement("textarea");
  area.value = text;
  // Keeps a phone from opening its keyboard, or scrolling to the field.
  area.readOnly = true;
  area.style.position = "fixed";
  area.style.opacity = "0";
  const focused = document.activeElement;
  document.body.append(area);
  area.select();
  // Older iPhones need the range as well.
  area.setSelectionRange(0, text.length);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
