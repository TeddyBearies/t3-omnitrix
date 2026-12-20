/** Whole percent, 0 (no limit) to 100. */
export const clampReserve = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0;

/** The percentage a horizontal pointer position names on a bar that spans `rect`. */
export function reserveFromPointer(clientX: number, rect: { left: number; width: number }): number {
  return rect.width > 0 ? clampReserve(((clientX - rect.left) / rect.width) * 100) : 0;
}

/** The new reserve a key press asks for, or null when the key does nothing here. */
export function reserveAfterKey(key: string, shiftKey: boolean, value: number): number | null {
  const step = shiftKey ? 5 : 1;
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return clampReserve(value - step);
    case "ArrowRight":
    case "ArrowUp":
      return clampReserve(value + step);
    case "Home":
      return 0;
    case "End":
      return 100;
    default:
      return null;
  }
}

export type ReserveSentence =
  | { readonly kind: "none" }
  | { readonly kind: "pausesNow"; readonly left: number; readonly names: readonly string[] }
  | {
      readonly kind: "holding";
      readonly value: number;
      readonly left: number;
      readonly names: readonly string[];
    }
  | { readonly kind: "pauses"; readonly value: number; readonly usable: number | null };

/**
 * What `value` does to the accounts it covers. `inEffect` is true for a saved limit and false for
 * one still being dragged. `usable` is how much of the lowest account's quota stays usable, and is
 * null when several accounts are covered.
 */
export function reserveSentence(
  value: number,
  accounts: ReadonlyArray<{ readonly name: string; readonly left: number }>,
  inEffect = false,
): ReserveSentence {
  if (value <= 0) return { kind: "none" };
  const paused = accounts.filter(({ left }) => left <= value);
  if (paused.length > 0) {
    const left = Math.min(...paused.map(({ left }) => left));
    const names = accounts.length > 1 ? paused.map(({ name }) => name) : [];
    return inEffect ? { kind: "holding", value, left, names } : { kind: "pausesNow", left, names };
  }
  return {
    kind: "pauses",
    value,
    usable:
      accounts.length === 1 && accounts[0] !== undefined
        ? Math.max(0, accounts[0].left - value)
        : null,
  };
}
