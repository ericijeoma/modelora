/** Puts the theme on the page: the style sheet reads every colour from these custom properties (10.1). */
import { cssVariables } from '../theme/tokens.ts';

export function applyTheme(root: HTMLElement): void {
  for (const [name, value] of Object.entries(cssVariables())) root.style.setProperty(name, value);
}
