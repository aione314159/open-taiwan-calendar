import React, { useRef } from "react";
import classNames from "classnames";
import { t } from "../i18n";
import type { TranslationKey } from "../i18n";
import { useSetting, UiStyle } from "../state/settings";
import { uiWeekdaysMin } from "../util/uiMoment";
import { normalizeUiStyle, uiStyleClasses } from "../util/uiStyle";

/** One choice: the stored value, its name and its one-line description. */
const CHOICES: Array<{ style: UiStyle; name: TranslationKey; desc: TranslationKey }> = [
  { style: UiStyle.Classic, name: "settings.uiStyleClassic", desc: "settings.uiStyleClassicDesc" },
  { style: UiStyle.Translucent, name: "settings.uiStyleTranslucent", desc: "settings.uiStyleTranslucentDesc" },
  { style: UiStyle.Liquid, name: "settings.uiStyleLiquid", desc: "settings.uiStyleLiquidDesc" },
];

/** Day numbers of the sample: the first row of a month and the one after it. */
const SAMPLE_DAYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const SAMPLE_TODAY = 9;
const SAMPLE_EVENT = 11;

/**
 * A small piece of calendar drawn with the calendar's own classes.
 *
 * Not a picture: the cells, the weekday row and the style class are the real
 * ones, so the sample follows the theme and the light / dark scheme and cannot
 * drift from what choosing the style actually produces.
 */
const StyleSample: React.FC<{ style: UiStyle }> = ({ style }) => {
  // Monday first, in the plugin's language
  const names = uiWeekdaysMin();
  const weekdays = [...names.slice(1), names[0]];
  return (
    <div className={classNames("otc-style-preview", uiStyleClasses(style))} aria-hidden="true">
      <div className="otc-aura" />
      <div className={classNames("otc-calendar", "otc-compact", uiStyleClasses(style))}>
        <div className="otc-weekdays">
          {weekdays.map((name) => (
            <div key={name} className="otc-weekday">
              {name}
            </div>
          ))}
        </div>
        <div className="otc-days">
          {SAMPLE_DAYS.map((day) => (
            <div
              key={day}
              className={classNames("otc-cell", "otc-day", {
                "is-today": day === SAMPLE_TODAY,
                "has-event": day === SAMPLE_EVENT,
              })}
            >
              <div className="otc-day-number">{day}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/**
 * The interface-style choice as a row of cards, each showing a live sample.
 *
 * A radio group: the selected card is the one tab stop, the arrow keys move the
 * selection (and apply it, as radios do), and every card names itself and its
 * description for a screen reader.
 */
export default function UiStyleCards({
  title,
  subTitle,
  onChange,
}: {
  title: string;
  subTitle: string;
  onChange: (style: UiStyle) => void;
}) {
  const current = normalizeUiStyle(useSetting((s) => s.appearance.uiStyle));
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const move = (from: number, step: number) => {
    const next = (from + step + CHOICES.length) % CHOICES.length;
    onChange(CHOICES[next].style);
    refs.current[next]?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") move(index, 1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") move(index, -1);
    else return;
    event.preventDefault();
  };

  return (
    <>
      <div className="otc-style-picker-head">
        <div className="setting-item-info">
          <div className="setting-item-name">{title}</div>
          <div className="setting-item-description">{subTitle}</div>
        </div>
      </div>
      <div className="otc-style-cards" role="radiogroup" aria-label={title}>
        {CHOICES.map(({ style, name, desc }, index) => {
          const selected = style === current;
          return (
            <button
              key={style}
              ref={(el) => {
                refs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-labelledby={`otc-style-${style}-name`}
              aria-describedby={`otc-style-${style}-desc`}
              tabIndex={selected ? 0 : -1}
              className={classNames("otc-style-card", { "is-selected": selected })}
              onClick={() => onChange(style)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              <StyleSample style={style} />
              <span id={`otc-style-${style}-name`} className="otc-style-card-name">
                {t(name)}
              </span>
              <span id={`otc-style-${style}-desc`} className="otc-style-card-desc">
                {t(desc)}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
