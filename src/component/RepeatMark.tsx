import React from "react";
import { formatRepeat } from "../event/repeatText";
import type { RepeatRule } from "../event/types";

/** The small "repeats" glyph in front of a row's time; its accessible name says how often. */
const RepeatMark: React.FC<{ rule: RepeatRule }> = ({ rule }) => (
  <span className="otc-repeat-mark" role="img" aria-label={formatRepeat(rule)}>
    ↻{" "}
  </span>
);

export default RepeatMark;
