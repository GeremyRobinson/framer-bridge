// Undo and redo for what you do on the canvas: moving a block, drawing or removing a
// cable, adding or removing a block. Each step knows how to take itself back and how to
// do itself again. ⌘Z / ⇧⌘Z and the toolbar's arrows drive it.

import { say } from "./bridge.js";

const done = [], undone = [];
const listeners = new Set();
const tell = () => { for (const f of listeners) f(); };

export const undoState = () => ({ canUndo: done.length > 0, canRedo: undone.length > 0, last: done.at(-1)?.label, next: undone.at(-1)?.label });
export function onUndo(f) { listeners.add(f); return () => listeners.delete(f); }

/**
 * record({ label, undo, redo }): label says what was done, in a few words ("Moved
 * issei-en"); undo and redo apply it either way. Doing something new clears redo.
 */
export function record(step) {
  done.push(step);
  if (done.length > 100) done.shift();
  undone.length = 0;
  tell();
}
export function undo() {
  const s = done.pop();
  if (!s) return;
  s.undo();
  undone.push(s);
  say(`Undid: ${s.label}`, "");
  tell();
}
export function redo() {
  const s = undone.pop();
  if (!s) return;
  s.redo();
  done.push(s);
  say(`Did again: ${s.label}`, "");
  tell();
}
/** Forget everything (signing out). */
export function clearUndo() { done.length = 0; undone.length = 0; tell(); }
