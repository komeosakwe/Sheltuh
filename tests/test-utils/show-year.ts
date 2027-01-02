/**
 * The year the tests' events are in: always one that hasn't started yet, so a date written as
 * `${SHOW_YEAR}-03-06` stays in the future whatever day the suite runs. It has 2027's calendar
 * (the same weekday for every date, no 29 February), so "Sat 6 Mar", the daylight-saving
 * changeovers and every other day-of-week a test names are the same as in 2027.
 */
export const SHOW_YEAR = yearLike(2027, new Date().getUTCFullYear() + 1);

/** The first year from `from` on with the same calendar as `like`. */
function yearLike(like: number, from: number): number {
  const calendar = (year: number) => `${new Date(Date.UTC(year, 0, 1)).getUTCDay()} ${new Date(Date.UTC(year, 1, 29)).getUTCMonth()}`;
  let year = from;
  while (calendar(year) !== calendar(like)) year += 1;
  return year;
}
