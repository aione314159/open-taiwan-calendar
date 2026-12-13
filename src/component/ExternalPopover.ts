import type { App } from "obsidian";
import { moment } from "../util/moment";
import { formatUi } from "../util/uiMoment";
import { bindUiStyle } from "../util/uiStyle";
import { diffDays, shortDate } from "../event/dateMath";
import { formatEventTime } from "../event/eventTime";
import { openQuickAddEvent } from "../event/commands";
import type { ExternalEvent } from "../sync/external";
import { t } from "../i18n";
import { EDGE, placePopover } from "../util/popoverPlacement";

/**
 * The info card of an event from an external calendar.
 *
 * Read-only by construction: it shows the title, the time and the source, and
 * its one action copies the event into a new entry of the user's own. There is
 * no edit and no delete, because the event is not stored anywhere in the vault.
 */

const MAX_WIDTH = 260;

let current: { close: (restoreFocus: boolean) => void } | null = null;

const boundsOf = (anchor: HTMLElement): DOMRect => {
  const container = anchor.closest<HTMLElement>(".workspace-leaf-content, .otc-floating-panel");
  return (container ?? anchor.ownerDocument.documentElement).getBoundingClientRect();
};

const dateLine = (event: ExternalEvent): string => {
  if (event.start === event.end) {
    return formatUi(moment(event.start, "YYYY-MM-DD"), t("tooltip.dateFormat"));
  }
  return `${t("event.dateRange", { start: shortDate(event.start), end: shortDate(event.end) })} · ${t(
    "popover.days",
    { count: diffDays(event.start, event.end) + 1 }
  )}`;
};

export const openExternalPopover = (app: App, event: ExternalEvent, anchor: HTMLElement): void => {
  current?.close(false);
  const doc = anchor.ownerDocument;
  const el = doc.body.createDiv({ cls: "otc-popover is-external" });
  el.setAttr("role", "dialog");
  el.setAttr("aria-label", event.title);
  el.tabIndex = -1;
  const unbindStyle = bindUiStyle(el);

  const head = el.createDiv({ cls: "otc-popover-head" });
  const dot = head.createSpan({ cls: "otc-popover-dot is-external" });
  dot.setCssProps({ "--otc-event-color": event.color });
  head.createSpan({ cls: "otc-popover-title", text: event.title });
  el.createDiv({
    cls: "otc-popover-line",
    text: [dateLine(event), formatEventTime(event)].filter(Boolean).join(" · "),
  });
  el.createDiv({ cls: "otc-popover-line is-muted", text: t("external.source", { name: event.sourceName }) });
  el.createDiv({ cls: "otc-popover-line is-muted", text: t("external.readOnly") });

  const actions = el.createDiv({ cls: "otc-popover-actions" });
  const copy = actions.createEl("button", { cls: "otc-popover-action", text: t("external.copy") });
  copy.type = "button";
  copy.addEventListener("click", () => {
    close(false);
    openQuickAddEvent(app, {
      date: event.start,
      end: event.end,
      title: event.title,
      ...(event.startTime ? { startTime: event.startTime } : {}),
      ...(event.endTime ? { endTime: event.endTime } : {}),
    });
  });

  const win = doc.defaultView ?? window;
  const bounds = boundsOf(anchor);
  el.setCssProps({ "--otc-popover-w": `${Math.max(160, Math.min(MAX_WIDTH, bounds.width - EDGE * 2))}px` });
  const rect = anchor.getBoundingClientRect();
  const size = el.getBoundingClientRect();
  const pos = placePopover(rect, { width: size.width, height: size.height }, boundsOf(anchor));
  el.setCssProps({ left: `${pos.left}px`, top: `${pos.top}px` });

  const onKey = (key: KeyboardEvent): void => {
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopPropagation();
    close(true);
  };
  const onPointer = (pointer: Event): void => {
    if (!el.contains(pointer.target as Node)) close(false);
  };
  const onResize = (): void => close(false);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onPointer, true);
  win.addEventListener("resize", onResize);

  function close(restoreFocus: boolean): void {
    if (current?.close !== close) return;
    current = null;
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("pointerdown", onPointer, true);
    win.removeEventListener("resize", onResize);
    unbindStyle();
    el.remove();
    if (restoreFocus && anchor.isConnected) anchor.focus();
  }
  current = { close };
  el.focus();
};
