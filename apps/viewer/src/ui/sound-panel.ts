/** The sound panel (MODELORA.md 10.3): on or off, and the master, music, ambient and effects volumes. */
import type { Volumes } from '../audio/settings.ts';
import { button, el } from './dom.ts';

const SLIDERS: readonly { key: keyof Volumes; label: string }[] = [
  { key: 'master', label: 'Master' },
  { key: 'music', label: 'Music' },
  { key: 'ambient', label: 'Ambient' },
  { key: 'effects', label: 'Effects' },
];

export function soundPanel(options: { on: boolean; volumes: Volumes; onToggle: () => void; onVolumes: (volumes: Volumes) => void }): HTMLElement {
  let volumes = { ...options.volumes };
  return el('div', { class: 'sound' }, [
    el('p', { text: options.on ? 'Sound is on.' : 'Sound is off.', attrs: { id: 'sound-state' } }),
    button(options.on ? 'Turn sound off' : 'Turn sound on', options.onToggle, { id: 'sound-toggle' }),
    ...SLIDERS.map(({ key, label }) => {
      const shown = el('output', { text: `${String(Math.round(volumes[key] * 100))} %`, attrs: { for: `volume-${key}` } });
      const input = el('input', { id: `volume-${key}`, attrs: { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(volumes[key] * 100)) } });
      input.addEventListener('input', () => {
        volumes = { ...volumes, [key]: Number(input.value) / 100 };
        shown.textContent = `${input.value} %`;
        options.onVolumes(volumes);
      });
      return el('label', { class: 'slider', attrs: { for: `volume-${key}` } }, [el('span', { text: label }), input, shown]);
    }),
  ]);
}
