import React from "react";
import classNames from "classnames";

/**
 * The foldable part of a section: its children stay mounted while it is closed
 * so the height can ease in both directions (see .otc-collapse in styles.css).
 *
 * Closed content is hidden with `visibility` (after the height has finished
 * closing), which also takes it out of the tab order and the accessibility
 * tree; `aria-hidden` states the same for the cases that read the attribute.
 */
const Collapse: React.FC<{ open: boolean; id?: string; children: React.ReactNode }> = ({
  open,
  id,
  children,
}) => (
  <div id={id} className={classNames("otc-collapse", { "is-collapsed": !open })} aria-hidden={!open}>
    <div className="otc-collapse-inner">{children}</div>
  </div>
);

export default Collapse;
