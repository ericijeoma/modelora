/** The status page. */
import './no-eval.ts';
import './styles.css';

import { DataClient } from './data/client.ts';
import { DISCLAIMER_FIRST_SENTENCE } from './ui/about.ts';
import { need } from './ui/dom.ts';
import { clearProblem, showProblem } from './ui/problem.ts';
import { renderStatus } from './ui/status-page.ts';
import { applyTheme } from './ui/theme.ts';

/** The report is fetched again this often: as long as the API lets it be cached. */
const REFRESH_MS = 60_000;

applyTheme(document.documentElement);
need('disclaimer').textContent = DISCLAIMER_FIRST_SENTENCE;

const client = new DataClient({ fetch: (input, init) => window.fetch(input, init), now: () => Date.now() });
const problem = need('problem');

function refresh(): void {
  // The manifest is asked for first: its answer tells how far the visitor's clock is from the server's.
  void client
    .manifest()
    .then(() => client.health())
    .then(
      (health) => {
        clearProblem(problem);
        renderStatus({ tiles: need('tiles'), asOf: need('status-as-of'), degradations: need('degradations'), degradationsPanel: need('degradations-panel') }, health, Date.now() + (client.clockOffsetMs ?? 0));
      },
      (error: unknown) => {
        showProblem(problem, error, refresh);
      },
    );
}

refresh();
setInterval(refresh, REFRESH_MS);
