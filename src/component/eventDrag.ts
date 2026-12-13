import type React from "react";
import { addDays, diffDays } from "../event/dateMath";
import type { CalendarEvent } from "../event/types";

/**
 * Dragging an entry row onto a date.
 *
 * The drag carries only the entry's id under a MIME type of this plugin's own,
 * so a date cell can tell its drags from anything else (text from the editor, a
 * file from the file explorer, another plugin's rows) and ignore the rest
 * without ever touching them. The entry itself is looked up again on drop.
 *
 * The browser hides the data of a drag until it is dropped, so what a cell
 * needs while hovering (how many days the entry spans, for the range hint) is
 * kept here for the length of the drag.
 *
 * Imports no Obsidian API and no React, so it can be asserted under plain node.
 */

/** The data type a drag of an entry carries. */
export const EVENT_DRAG_TYPE = "application/x-otc-event-id";

let dragging: { id: string; span: number } | null = null;

/** Begin a drag of `event`; call from the row's dragstart. */
export const beginEventDrag = (event: CalendarEvent, transfer: DataTransfer | null): void => {
  dragging = { id: event.id, span: diffDays(event.start, event.end) };
  if (!transfer) return;
  transfer.setData(EVENT_DRAG_TYPE, event.id);
  transfer.effectAllowed = "move";
};

/** The drag is over, dropped or not. */
export const endEventDrag = (): void => {
  dragging = null;
};

/** Whether a drag in flight is one of this plugin's entries. */
export const isEventDrag = (types: readonly string[] | undefined): boolean =>
  !!types && Array.prototype.includes.call(types, EVENT_DRAG_TYPE);

/** The days a drop on `iso` would cover, from the dragged entry's length. */
export const dropRange = (iso: string): string[] => {
  const span = dragging?.span ?? 0;
  return Array.from({ length: span + 1 }, (_, i) => addDays(iso, i));
};

/**
 * Mark the cells a drop would cover. Direct class changes rather than state:
 * the date cells are memoised, and a hover over 42 of them should not repaint
 * the grid.
 */
export const showDropRange = (root: ParentNode, iso: string): void => {
  const range = new Set(dropRange(iso));
  root.querySelectorAll<HTMLElement>("[data-iso]").forEach((cell) => {
    const day = cell.dataset.iso ?? "";
    cell.classList.toggle("is-drop-target", day === iso);
    cell.classList.toggle("is-drop-range", day !== iso && range.has(day));
  });
};

/** Remove every drop hint. */
export const clearDropRange = (root: ParentNode): void => {
  root.querySelectorAll<HTMLElement>(".is-drop-target, .is-drop-range").forEach((cell) => {
    cell.classList.remove("is-drop-target", "is-drop-range");
  });
};

/** The grid a cell belongs to, so a hint only touches that grid's cells. */
export const dragRootOf = (el: HTMLElement): ParentNode =>
  el.closest(".otc-calendar") ?? el.ownerDocument;

/**
 * Props that make a row or chip a drag source for its entry.
 *
 * Not for an occurrence of a repeating entry: moving one would have to move
 * the whole series, which dropping on a date does not say.
 */
export const dragSourceProps = (
  event: CalendarEvent
): {
  draggable: boolean;
  onDragStart: (e: React.DragEvent<HTMLElement>) => void;
  onDragEnd: (e: React.DragEvent<HTMLElement>) => void;
} => ({
  draggable: true,
  onDragStart: (e) => beginEventDrag(event, e.dataTransfer),
  onDragEnd: (e) => {
    endEventDrag();
    clearDropRange(e.currentTarget.ownerDocument);
  },
});
