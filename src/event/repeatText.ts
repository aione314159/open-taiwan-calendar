import { t } from "../i18n";
import type { RepeatRule } from "./types";

/** "Repeats weekly" / "Repeats monthly until 2027-01-15", for popovers and the dialog. */
export const formatRepeat = (rule: RepeatRule): string =>
  rule.until
    ? t("repeat.summaryUntil", { freq: t(`repeat.${rule.freq}`), until: rule.until })
    : t("repeat.summary", { freq: t(`repeat.${rule.freq}`) });
