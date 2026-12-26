// OverlayView: the base class for a mod that Herdr opens as an overlay (dialog, popup or window):
// it takes the keyboard when it opens, and Esc closes it.

import { View } from "gpui-kit";
import { props, closeOverlay } from "herdr";

/** A second Esc within this many ms is the same press (binding + key handler). */
export const ESCAPE_DEDUPE_MS = 80;

/** Plain Esc, no modifiers (ctrl-alt-shift-escape is Herdr's escape hatch). */
export function isEscape(e) {
  return (e?.keystroke ?? e?.key) === "escape";
}

/** Lets one call through per press: pass() is false within `ms` of the last pass. */
export class EscapeGate {
  constructor(ms = ESCAPE_DEDUPE_MS, now = () => Date.now()) {
    this.ms = ms;
    this.now = now;
    this.last = -Infinity;
  }

  pass() {
    const t = this.now();
    if (t - this.last < this.ms) return false;
    this.last = t;
    return true;
  }
}

export class OverlayView extends View {
  init(_props, cx) {
    this.overlayId = props()?.overlay ?? null;
    this.escapeGate = new EscapeGate();
    this.overlayFocus = null;
    if (!this.overlayId) return;
    // A window doesn't take the keyboard when it opens, and keys reach a mod only while it
    // has focus: take it, so Esc reaches this overlay.
    this.overlayFocus = cx.focus_handle();
    if (this.takesFocus()) this.overlayFocus.focus();
  }

  /** Whether the overlay takes the keyboard when it opens. */
  takesFocus() {
    return true;
  }

  /** Puts the keyboard back on the overlay's root (after an inner input had it). */
  focusOverlay() {
    this.overlayFocus?.focus();
  }

  /** Call on the overlay's root element: it tracks the overlay's focus and sends Esc to
   *  escape(). Returns `el` unchanged outside an overlay. */
  escapable(el) {
    if (!this.overlayFocus) return el;
    return el.track_focus(this.overlayFocus).on_key_down((e, cx) => {
      if (!isEscape(e)) return;
      cx.stop_propagation();
      this.escape(cx);
    });
  }

  /** One Esc press, from the root's key handler or a keys.json binding. */
  escape(cx) {
    if (!this.escapeGate) this.escapeGate = new EscapeGate();
    if (!this.escapeGate.pass()) return;
    this.onEscape(cx);
    if (cx) cx.notify();
  }

  /** What Esc does: close the overlay. Override to step back first (an inner menu) or to
   *  play a close animation; call super.onEscape(cx) to close. */
  onEscape(_cx) {
    if (this.overlayId) closeOverlay(this.overlayId);
  }
}
