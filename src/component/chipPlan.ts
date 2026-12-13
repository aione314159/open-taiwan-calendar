/**
 * How many chips of each kind a cell lists. Own entries come first and
 * external ones take the rows left over; when everything fits all show,
 * otherwise the last row is taken by "N more".
 */
export const chipPlan = (
  ownCount: number,
  externalCount: number,
  rows: number
): { own: number; external: number; hidden: number } => {
  if (ownCount + externalCount <= rows) return { own: ownCount, external: externalCount, hidden: 0 };
  const own = Math.min(ownCount, Math.max(0, rows - 1));
  const external = Math.max(0, rows - 1 - own);
  return { own, external, hidden: ownCount + externalCount - own - external };
};
