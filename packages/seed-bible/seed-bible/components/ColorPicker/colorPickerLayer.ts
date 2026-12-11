import { computed, signal } from "@preact/signals";

/**
 * The open picker's id. Only one picker is open at a time: opening another
 * (or this same instance) replaces the previous, so a settings list of
 * swatches can't stack dialogs. Kept apart from the (lazily loaded) picker so
 * a page can react to it opening without loading the picker itself.
 */
export const activePickerId = signal<string | null>(null);

export const isColorPickerOpen = computed(() => activePickerId.value !== null);

export const COLOR_PICKER_HOST_ID = "sb-color-picker-host";
