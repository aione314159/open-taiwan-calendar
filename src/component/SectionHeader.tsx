import React, { useEffect, useRef } from "react";
import classNames from "classnames";
import { setIcon } from "obsidian";

/**
 * The heading of a foldable section: the holiday statistics, the day panel, the
 * "coming up" list, and (as `sub`) a fold line inside one of them.
 *
 * One component so the three look and behave the same: the toggle is a real
 * button whose name is the title (plus the optional `aside`, e.g. a count) and
 * whose state is `aria-expanded`, pointing at the body it folds through
 * `aria-controls`. The fold indicator is Obsidian's chevron icon, hidden from
 * assistive technology and rotated by CSS with the state; nothing here (or in
 * the stylesheet) puts a glyph such as a triangle into the text.
 *
 * `actions` sit after the toggle, outside it: a button cannot contain buttons.
 */
const SectionHeader: React.FC<{
  title: string;
  expanded: boolean;
  onToggle: () => void;
  /** The id of the folded body, for aria-controls. */
  controls: string;
  /** Secondary text at the right edge of the toggle, such as an entry count. */
  aside?: string;
  /** Buttons at the far right. */
  actions?: React.ReactNode;
  /** The smaller variant used for a fold line inside a section. */
  sub?: boolean;
  className?: string;
}> = ({ title, expanded, onToggle, controls, aside, actions, sub = false, className }) => {
  const chevron = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (chevron.current) setIcon(chevron.current, "chevron-down");
  }, []);
  return (
    <div className={classNames("otc-section-head", className, { "is-collapsed": !expanded, "is-sub": sub })}>
      <button
        type="button"
        className="otc-section-toggle"
        aria-expanded={expanded}
        aria-controls={controls}
        onClick={onToggle}
      >
        <span ref={chevron} className="otc-section-chevron" aria-hidden="true" />
        <span className="otc-section-title">{title}</span>
        {aside && <span className="otc-section-aside">{aside}</span>}
      </button>
      {actions && <div className="otc-section-actions">{actions}</div>}
    </div>
  );
};

export default SectionHeader;
