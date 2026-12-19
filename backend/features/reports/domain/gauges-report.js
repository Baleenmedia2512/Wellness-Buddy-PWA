/**
 * Reports → Gauges: one card per downline member with their own numbers for each
 * day of a Mon–Sun week. Pure — no I/O.
 */

export const GAUGES_REPORT_SCOPES = Object.freeze({
  MINE: 'mine',
  DIRECT: 'direct',
  FULL: 'full',
});

export const GAUGES_REPORT_FIELDS = Object.freeze(['invites', 'day1', 'day2', 'day3', 'registered']);

export const GAUGES_REPORT_DEFAULT_LIMIT = 10;
export const GAUGES_REPORT_MAX_LIMIT = 20;

/**
 * @param {unknown} raw
 * @returns {'mine'|'direct'|'full'}
 */
export function normalizeGaugesReportScope(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === GAUGES_REPORT_SCOPES.MINE || value === 'self') return GAUGES_REPORT_SCOPES.MINE;
  if (value === GAUGES_REPORT_SCOPES.FULL || value === 'full-team') return GAUGES_REPORT_SCOPES.FULL;
  return GAUGES_REPORT_SCOPES.DIRECT;
}

/**
 * @param {{ page?: unknown, limit?: unknown }} raw
 * @returns {{ page: number, limit: number }}
 */
export function normalizeGaugesReportPage(raw) {
  const page = Number.parseInt(String(raw?.page ?? ''), 10);
  const limit = Number.parseInt(String(raw?.limit ?? ''), 10);
  return {
    page: Number.isFinite(page) && page > 0 ? page : 1,
    limit: Number.isFinite(limit) && limit > 0
      ? Math.min(limit, GAUGES_REPORT_MAX_LIMIT)
      : GAUGES_REPORT_DEFAULT_LIMIT,
  };
}

/**
 * Members in the report: scope (mine / direct / full) then name search.
 * `members` is the downline only; `self` is the viewer. Like Wellness Score:
 * Mine = the viewer, Direct = direct downline, Full = the viewer + the whole downline.
 * @param {Array<{ UserId: number, UserName?: string|null, isDirectToRoot?: boolean }>} members
 * @param {'mine'|'direct'|'full'} scope
 * @param {unknown} search
 * @param {{ UserId: number, UserName?: string|null }|null} [self]
 * @returns {{ selected: object[], counts: { mine: number, direct: number, full: number, matched: number } }}
 */
export function selectGaugesReportMembers(members, scope, search, self = null) {
  const downline = (members || []).filter((m) => Number.isFinite(Number(m?.UserId)));
  const me = self && Number.isFinite(Number(self.UserId)) ? self : null;
  const selfId = me ? Number(me.UserId) : null;
  const others = selfId == null ? downline : downline.filter((m) => Number(m.UserId) !== selfId);
  const direct = others.filter((m) => m.isDirectToRoot === true);

  let inScope;
  if (scope === GAUGES_REPORT_SCOPES.MINE) inScope = me ? [me] : [];
  else if (scope === GAUGES_REPORT_SCOPES.FULL) inScope = me ? [me, ...others] : others;
  else inScope = direct;

  const needle = String(search ?? '').trim().toLowerCase();
  const selected = needle
    ? inScope.filter((m) => String(m.UserName || '').toLowerCase().includes(needle))
    : inScope;
  return {
    selected,
    counts: {
      mine: me ? 1 : 0,
      direct: direct.length,
      full: others.length + (me ? 1 : 0),
      matched: selected.length,
    },
  };
}

/**
 * Members who entered numbers this week first; otherwise keep the incoming (name) order.
 * @param {Array<{ UserId: number }>} members
 * @param {Set<number>} enteredIds
 */
export function orderGaugesReportMembers(members, enteredIds) {
  const entered = [];
  const rest = [];
  for (const m of members || []) {
    (enteredIds?.has(Number(m.UserId)) ? entered : rest).push(m);
  }
  return [...entered, ...rest];
}

/**
 * @template T
 * @param {T[]} list
 * @param {{ page: number, limit: number }} paging
 * @returns {{ items: T[], page: number, limit: number, total: number, hasNextPage: boolean }}
 */
export function pageGaugesReportMembers(list, { page, limit }) {
  const total = (list || []).length;
  const start = (page - 1) * limit;
  return {
    items: (list || []).slice(start, start + limit),
    page,
    limit,
    total,
    hasNextPage: start + limit < total,
  };
}

/**
 * One card per member: their own numbers for each day of the week.
 * A field the member left empty stays null so the UI can show "–".
 * @param {{
 *   members: Array<{ UserId: number, UserName?: string|null }>,
 *   dates: string[],
 *   todayYmd: string,
 *   rows: Array<{ userId: number, date: string } & Record<string, number|null>>,
 * }} args
 * @returns {Array<{ userId: number, userName: string, days: Array<{ date: string, isToday: boolean, future: boolean, values: Record<string, number|null>|null }> }>}
 */
export function buildGaugesMemberCards({ members, dates, todayYmd, rows }) {
  const byUser = new Map();
  for (const row of rows || []) {
    const uid = Number(row.userId);
    if (!byUser.has(uid)) byUser.set(uid, new Map());
    byUser.get(uid).set(row.date, row);
  }

  return (members || []).map((m) => {
    const userId = Number(m.UserId);
    const entries = byUser.get(userId);
    return {
      userId,
      userName: String(m.UserName || '').trim() || `Member ${userId}`,
      days: (dates || []).map((date) => {
        const future = date > todayYmd;
        const row = future ? null : entries?.get(date) || null;
        const hasValue = Boolean(row) && GAUGES_REPORT_FIELDS.some((f) => row[f] != null);
        return {
          date,
          isToday: date === todayYmd,
          future,
          values: hasValue
            ? Object.fromEntries(GAUGES_REPORT_FIELDS.map((f) => [f, row[f] ?? null]))
            : null,
        };
      }),
    };
  });
}
