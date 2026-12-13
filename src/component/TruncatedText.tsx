import React from "react";
import { setTooltip } from "obsidian";

/**
 * A run of text that may be cut by the stylesheet (an ellipsis or a line
 * clamp), with Obsidian's own tooltip carrying the full text, and only when the
 * text really is cut.
 *
 * Whether it is cut is read off the element, not guessed from the length: the
 * same title fits at 600px and is cropped at 280px. The check runs when the
 * pointer arrives, not on render, so a long list does not pay a layout read per
 * row. `title` is not used for the same reason as everywhere else here: it is
 * an operating-system box that ignores the theme.
 */
const TruncatedText: React.FC<{ text: string; className?: string }> = ({ text, className }) => (
  <span
    className={className}
    onPointerEnter={(event) => {
      const el = event.currentTarget;
      const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
      setTooltip(el, cut ? text : "", { placement: "top" });
    }}
  >
    {text}
  </span>
);

export default TruncatedText;
