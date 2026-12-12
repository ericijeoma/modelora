/** The village page. */
import './styles.css';

import { startVillage, type VillageProbe } from './app/village.ts';
import { browserStorage } from './storage/safe-storage.ts';
import { need } from './ui/dom.ts';
import { showProblem } from './ui/problem.ts';
import { applyTheme } from './ui/theme.ts';

declare global {
  interface Window {
    /** Read by the end-to-end tests: the page as it is at the moment of asking. Null until it is drawn. */
    __modelora?: (() => VillageProbe) | null;
  }
}

applyTheme(document.documentElement);
window.__modelora = null;

const fail = (error: unknown): void => {
  need('loading').hidden = true;
  showProblem(need('problem'), error, () => {
    window.location.reload();
  });
};

// Whatever goes wrong later, in a frame or a handler, the visitor is told in words.
window.addEventListener('error', (event) => {
  fail(event.error);
});

// A promise chain, not top-level await: a catch must rethrow (MODELORA.md 12.1), and here the failure
// is shown to the visitor instead.
void startVillage({
  fetch: (input, init) => window.fetch(input, init),
  now: () => Date.now(),
  storage: browserStorage,
  reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  createAudioContext: () => new AudioContext(),
  random: () => Math.random(),
}).then((probe) => { // NOSONAR
  window.__modelora = probe;
}, fail);
