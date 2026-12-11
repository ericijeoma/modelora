/**
 * Every statement the viewer API runs (MODELORA.md R9). It reads the `published_*` tables and
 * nothing else; `sql.test.ts` scans this package to prove it.
 */
export const SQL = {
  manifest: 'SELECT body FROM published_manifest WHERE id = 1',
  day: 'SELECT body, closed FROM published_days WHERE date = ?',
  hour: 'SELECT body, rev FROM published_hours WHERE hour_id = ?',
  state: 'SELECT body FROM published_states WHERE hour_id = ?',
  citizen: 'SELECT body FROM published_citizens WHERE id = ?',
  recap: 'SELECT body FROM published_recap WHERE id = 1',
  health: 'SELECT body FROM published_health WHERE id = 1',
} as const;
