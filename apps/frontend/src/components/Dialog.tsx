import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface Layer {
  node: HTMLElement;
  priority: number;
  close: () => void;
  dismissible: () => boolean;
  previous: HTMLElement | null;
  focused: HTMLElement | null;
}

const layers: Layer[] = [];
let previousOverflow = "";
let rootWasInert = false;
let originalFocus: HTMLElement | null = null;

function topLayer(): Layer | undefined {
  return layers.reduce<Layer | undefined>((top, layer) => !top || layer.priority >= top.priority ? layer : top, undefined);
}

function focusable(node: HTMLElement): HTMLElement[] {
  return Array.from(node.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href], [tabindex]:not([tabindex='-1'])"))
    .filter(element => element.getClientRects().length > 0 && !element.closest("[hidden], [inert]") &&
      (typeof element.checkVisibility !== "function" || element.checkVisibility()));
}

function focusLayer(layer: Layer): void {
  const target = layer.focused?.isConnected && !layer.focused.closest("[hidden], [inert]") && !layer.focused.matches(":disabled")
    ? layer.focused : layer.node.querySelector<HTMLElement>("[data-dialog-close]") ?? focusable(layer.node)[0] ?? layer.node;
  target.focus({ preventScroll: true });
}

function updateLayers(): void {
  const top = topLayer();
  for (const layer of layers) {
    layer.node.inert = layer !== top;
    if (layer === top) layer.node.removeAttribute("aria-hidden");
    else layer.node.setAttribute("aria-hidden", "true");
  }
  if (top) focusLayer(top);
}

function onKeyDown(event: KeyboardEvent): void {
  const layer = topLayer();
  if (!layer) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    if (layer.dismissible()) layer.close();
  } else if (event.key === "Tab") {
    const nodes = focusable(layer.node);
    const first = nodes[0], last = nodes.at(-1);
    if (!first) { event.preventDefault(); layer.node.focus(); }
    else if (event.shiftKey && (document.activeElement === first || !layer.node.contains(document.activeElement))) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !layer.node.contains(document.activeElement))) {
      event.preventDefault(); first.focus();
    }
  }
}

function onFocus(event: FocusEvent): void {
  const layer = topLayer();
  if (!layer) return;
  if (event.target instanceof HTMLElement && layer.node.contains(event.target)) layer.focused = event.target;
  else focusLayer(layer);
}

/** Shared modal layers keep background forms mounted when an ending appears. */
export function Dialog({ open = true, titleId, className = "", maskClassName = "", priority = 70, dismissible = true, onClose, children }: {
  open?: boolean;
  titleId: string;
  className?: string;
  maskClassName?: string;
  priority?: number;
  dismissible?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const latest = useRef({ onClose, dismissible });
  latest.current = { onClose, dismissible };
  useEffect(() => {
    if (!open || !panel.current) return;
    const root = document.getElementById("root");
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!layers.length) {
      originalFocus = previous;
      previousOverflow = document.body.style.overflow;
      rootWasInert = root?.inert ?? false;
      document.body.style.overflow = "hidden";
      if (root) root.inert = true;
      document.addEventListener("keydown", onKeyDown, true);
      document.addEventListener("focusin", onFocus);
    }
    const layer: Layer = { node: panel.current, priority, close: () => latest.current.onClose(), dismissible: () => latest.current.dismissible,
      previous, focused: null };
    layers.push(layer);
    updateLayers();
    return () => {
      const wasTop = topLayer() === layer;
      layers.splice(layers.indexOf(layer), 1);
      layer.node.inert = false;
      layer.node.removeAttribute("aria-hidden");
      if (layers.length) { if (wasTop) updateLayers(); }
      else {
        document.body.style.overflow = previousOverflow;
        if (root) root.inert = rootWasInert;
        document.removeEventListener("keydown", onKeyDown, true);
        document.removeEventListener("focusin", onFocus);
        const target = layer.previous?.isConnected && !layer.previous.closest("[hidden], [inert]") ? layer.previous : originalFocus;
        if (target?.isConnected) target.focus({ preventScroll: true });
        originalFocus = null;
      }
    };
  }, [open, priority]);

  return createPortal(<div className={`modal-mask ${maskClassName}`} hidden={!open} style={{ zIndex: priority }}
    onMouseDown={event => { if (event.target === event.currentTarget && dismissible) onClose(); }}>
    <section className={`modal ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={panel}>
      {children}
    </section>
  </div>, document.body);
}
