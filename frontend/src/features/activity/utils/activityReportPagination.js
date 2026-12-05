/**
 * Activity Report client pagination helpers (10 records per page).
 * Works with server-paginated API responses (`limit=10`) and also slices
 * legacy/un-sliced responses if more than `pageSize` rows are returned.
 */

export const ACTIVITY_REPORT_PAGE_SIZE = 10;

export function emptyActivityReportPagination(page = 1, pageSize = ACTIVITY_REPORT_PAGE_SIZE) {
  return {
    totalRecords: 0,
    totalPages: 0,
    currentPage: page,
    pageSize,
    hasNextPage: false,
    hasPreviousPage: false,
  };
}

/**
 * Resolve page records and pagination metadata for the Activity Report table.
 *
 * @template T
 * @param {T[]} records
 * @param {object|null|undefined} apiPagination
 * @param {number} [requestedPage=1]
 * @param {number} [pageSize=ACTIVITY_REPORT_PAGE_SIZE]
 * @returns {{ records: T[], pagination: ReturnType<typeof emptyActivityReportPagination> }}
 */
export function resolveActivityReportPageState(
  records,
  apiPagination,
  requestedPage = 1,
  pageSize = ACTIVITY_REPORT_PAGE_SIZE,
) {
  const list = Array.isArray(records) ? records : [];
  const size = Math.max(1, Number(pageSize) || ACTIVITY_REPORT_PAGE_SIZE);

  if (apiPagination && typeof apiPagination === 'object') {
    const effectiveSize = Math.max(1, Number(apiPagination.pageSize) || size);
    const totalRecords = Math.max(0, Number(apiPagination.totalRecords) || list.length);
    const totalPages = totalRecords === 0
      ? 0
      : Math.max(1, Number(apiPagination.totalPages) || Math.ceil(totalRecords / effectiveSize));
    const rawPage = Math.max(1, Number(apiPagination.currentPage) || Number(requestedPage) || 1);
    const currentPage = totalPages > 0 ? Math.min(rawPage, totalPages) : 1;

    // Fallback: if an endpoint returned all rows un-sliced despite pagination metadata, slice locally.
    const shouldSliceLocally = list.length > effectiveSize;
    const offset = (currentPage - 1) * effectiveSize;
    const pageRecords = shouldSliceLocally
      ? list.slice(offset, offset + effectiveSize)
      : list;

    return {
      records: pageRecords,
      pagination: {
        totalRecords,
        totalPages,
        currentPage,
        pageSize: effectiveSize,
        hasNextPage: totalPages > 0 && currentPage < totalPages,
        hasPreviousPage: totalPages > 0 && currentPage > 1,
      },
    };
  }

  const totalRecords = list.length;
  const totalPages = totalRecords === 0 ? 0 : Math.ceil(totalRecords / size);
  const rawPage = Math.max(1, Number(requestedPage) || 1);
  const currentPage = totalPages > 0 ? Math.min(rawPage, totalPages) : 1;
  const offset = (currentPage - 1) * size;

  return {
    records: list.slice(offset, offset + size),
    pagination: {
      totalRecords,
      totalPages,
      currentPage,
      pageSize: size,
      hasNextPage: totalPages > 0 && currentPage < totalPages,
      hasPreviousPage: totalPages > 0 && currentPage > 1,
    },
  };
}

/**
 * Build compact page number list with ellipsis (`'…'`) for pagination controls.
 *
 * @param {number} currentPage
 * @param {number} totalPages
 * @returns {Array<number|'…'>}
 */
export function buildActivityReportPageNumbers(currentPage, totalPages) {
  if (totalPages <= 0) return [];
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set([1, totalPages, currentPage]);
  for (let p = currentPage - 1; p <= currentPage + 1; p += 1) {
    if (p >= 1 && p <= totalPages) pages.add(p);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const withGaps = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) withGaps.push('…');
    withGaps.push(sorted[i]);
  }
  return withGaps;
}
