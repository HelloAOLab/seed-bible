import { effect, type ReadonlySignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";

/**
 * Calls `onChange` when someone signs out or another account signs in while
 * the component is showing, so it can take a private photo off the screen.
 */
export function useOnAccountChange(
  userId: ReadonlySignal<string | null> | undefined,
  onChange: () => void
) {
  const latest = useRef(onChange);
  latest.current = onChange;
  // Read while drawing, since the effect runs a moment later and would take
  // someone who signed out in between for the one it was shown to.
  const shownFor = useMemo(() => ({ userId: userId?.peek() }), [userId]);
  useEffect(() => {
    if (!userId) return;
    return effect(() => {
      const now = userId.value;
      if (now === shownFor.userId) return;
      shownFor.userId = now;
      latest.current();
    });
  }, [userId]);
}
