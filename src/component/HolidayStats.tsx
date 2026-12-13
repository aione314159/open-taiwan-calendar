import React, { useId, useMemo } from "react";
import classNames from "classnames";
import { moment } from "../util/moment";
import type { Moment } from "../util/moment";
import { holidayStats } from "../holiday/holidayStats";
import type { RocHolidayEntry } from "../holiday/types";
import { t } from "../i18n";
import { formatUi } from "../util/uiMoment";
import { patchSettings, useSetting } from "../state/settings";
import Collapse from "./Collapse";
import SectionHeader from "./SectionHeader";

/**
 * Days off and long weekends for what the grid shows: the month in the month
 * view, the whole year in the year view. Read-only; it follows the grid's
 * anchor and the holiday overrides, so it always agrees with the cells above.
 */
const HolidayStats: React.FC<{
  mode: "month" | "year";
  anchor: Moment;
  overrides?: Record<number, RocHolidayEntry[]>;
  onSaveSettings: () => void;
}> = ({ mode, anchor, overrides, onSaveSettings }) => {
  const bodyId = `otc-holiday-stats-${useId().replace(/:/g, "")}`;
  const collapsed = useSetting((state) => state.appearance.holidayStatsCollapsed);
  const unit = mode === "month" ? "month" : "year";
  const startIso = anchor.clone().startOf(unit).format("YYYY-MM-DD");
  const stats = useMemo(() => {
    const start = moment(startIso, "YYYY-MM-DD");
    return holidayStats(
      start.toDate(),
      start.clone().endOf(unit).toDate(),
      overrides
    );
  }, [startIso, unit, overrides]);

  const period = formatUi(
    anchor,
    t(mode === "month" ? "holidayStats.periodMonth" : "holidayStats.periodYear")
  );
  const dateFormat = t("holidayStats.runDateFormat");
  const day = (iso: string) => formatUi(moment(iso, "YYYY-MM-DD"), dateFormat);

  const toggle = () => {
    patchSettings({ appearance: { holidayStatsCollapsed: !collapsed } });
    onSaveSettings();
  };

  return (
    <div className={classNames("otc-holiday-stats", { "is-collapsed": collapsed })}>
      {/* The same section header as the day panel and the upcoming list */}
      <SectionHeader
        title={t("holidayStats.title", { period })}
        expanded={!collapsed}
        onToggle={toggle}
        controls={bodyId}
      />
      <Collapse open={!collapsed} id={bodyId}>
      <div className="otc-holiday-stats-summary">
        {t("holidayStats.summary", {
          total: stats.daysOff,
          weekend: stats.weekendDays,
          holiday: stats.holidayDays,
        })}
      </div>
      <div className="otc-holiday-stats-summary">
        {stats.runs.length > 0
          ? t("holidayStats.longWeekends", { count: stats.runs.length })
          : t("holidayStats.noLongWeekends")}
      </div>
      {stats.runs.length > 0 && (
        <ul className="otc-holiday-stats-runs">
          {stats.runs.map((run) => (
            <li key={run.start} className="otc-holiday-stats-run">
              <span className="otc-holiday-stats-range">
                {day(run.start)} – {day(run.end)}
              </span>
              <span className="otc-holiday-stats-days">
                {t("holidayStats.runDays", { count: run.days })}
              </span>
              {run.name && <span className="otc-holiday-stats-name">{run.name}</span>}
            </li>
          ))}
        </ul>
      )}
      </Collapse>
    </div>
  );
};

export default HolidayStats;
