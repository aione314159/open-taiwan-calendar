import React from "react";
import classNames from "classnames";
import { t } from "../i18n";
import type { MiniMonth } from "../util/yearMonths";

export interface MiniMonthGridProps {
  month: MiniMonth;
  /** Today's `YYYY-MM-DD` when it falls in this month, otherwise "" so other months do not repaint. */
  todayIso: string;
  /** The selected day when it falls in this month, otherwise "". */
  selectedIso: string;
  /** Unique per calendar, for the cells' accessible names. */
  labelPrefix: string;
  onPickDay: (iso: string) => void;
  /** The plugin's language: the grid is memoised, and its names change with it. */
  locale: string;
}

/**
 * The days of one month in the year view: numbers only, no lunar label.
 *
 * Memoised on its props, which are values: the month object is rebuilt only
 * when the year, the holiday overrides, the entries or the week start change,
 * and `todayIso` / `selectedIso` are blanked for every other month, so moving
 * the selection repaints two months at most. The cells are not tab stops (the
 * month heading is, and the arrow keys move between months); a click or tap
 * on a day opens the month view on it.
 */
const MiniMonthGrid: React.FC<MiniMonthGridProps> = ({
  month,
  todayIso,
  selectedIso,
  labelPrefix,
  onPickDay,
}) => (
  <div className="otc-mini-days" role="group" aria-label={month.key}>
    {Array.from({ length: month.leadBlanks }, (_, index) => (
      <span key={`b${index}`} className="otc-mini-blank" aria-hidden="true" />
    ))}
    {month.days.map((day) => (
      <span
        key={day.iso}
        role="button"
        tabIndex={-1}
        id={`${labelPrefix}-m${day.iso}`}
        aria-label={
          day.entries > 0 ? `${day.iso}, ${t("a11y.entries", { count: day.entries })}` : day.iso
        }
        className={classNames("otc-mini-day", {
          "is-today": day.iso === todayIso,
          "is-selected": day.iso === selectedIso,
          "is-holiday": day.holiday || day.weekend,
          "is-workday": day.workday,
          "has-event": day.entries > 0,
        })}
        data-mini-iso={day.iso}
        onClick={() => onPickDay(day.iso)}
      >
        {day.day}
      </span>
    ))}
  </div>
);

const equal = (a: MiniMonthGridProps, b: MiniMonthGridProps): boolean =>
  a.month === b.month &&
  a.todayIso === b.todayIso &&
  a.selectedIso === b.selectedIso &&
  a.labelPrefix === b.labelPrefix &&
  a.onPickDay === b.onPickDay &&
  a.locale === b.locale;

export default React.memo(MiniMonthGrid, equal);
