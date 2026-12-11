import { paginationLine, paginationPerPage } from '../src/format-pagination.js';

describe('paginationLine', () => {
  test('prints the page, page count and total', () => {
    expect(paginationLine({ current_page: 2, per_page: 25, total_count: 30, total_pages: 2 })).toBe(
      'Page 2 of 2 (30 total) — use --page N to navigate'
    );
  });

  test.each([null, undefined, 'page 1', 42, ['x']])('%p says the pagination is unknown', (pagination) => {
    expect(paginationLine(pagination)).toBe(
      'Pagination unknown (the server sent none the CLI can read) — use --page N to navigate'
    );
  });

  test('a missing or non-numeric field prints as ?', () => {
    expect(paginationLine({ current_page: 1, total_pages: null, total_count: '30' })).toBe(
      'Page 1 of ? (? total) — use --page N to navigate'
    );
  });
});

describe('paginationPerPage', () => {
  test('returns the numeric per_page', () => {
    expect(paginationPerPage({ per_page: 25 })).toBe(25);
  });

  test.each([null, undefined, {}, { per_page: '25' }, { per_page: Number.NaN }])('%p has no page size', (pagination) => {
    expect(paginationPerPage(pagination)).toBeUndefined();
  });
});
