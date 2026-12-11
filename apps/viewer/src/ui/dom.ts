/**
 * Building the page (MODELORA.md S7.31): every piece of text, the model's included, goes into the
 * page as text. Nothing in the viewer parses a string as markup.
 */

export type Child = Node | string | null | false | undefined;

export type Props = {
  class?: string;
  /** Set as text, never as markup. */
  text?: string;
  id?: string;
  attrs?: Readonly<Record<string, string>>;
  on?: Partial<{ [K in keyof HTMLElementEventMap]: (event: HTMLElementEventMap[K]) => void }>;
};

/** An element with its attributes, listeners and children. Strings become text nodes. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, children: readonly Child[] = []): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.class !== undefined) element.className = props.class;
  if (props.id !== undefined) element.id = props.id;
  if (props.text !== undefined) element.textContent = props.text;
  for (const [name, value] of Object.entries(props.attrs ?? {})) element.setAttribute(name, value);
  for (const [type, listener] of Object.entries(props.on ?? {})) element.addEventListener(type, listener as EventListener);
  append(element, children);
  return element;
}

export function append(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
}

/** Replaces everything inside an element. */
export function fill(parent: Element, children: readonly Child[]): void {
  parent.replaceChildren();
  append(parent, children);
}

/** A button that says what it does. */
export function button(label: string, onClick: () => void, props: Props = {}): HTMLButtonElement {
  return el('button', { ...props, text: label, attrs: { type: 'button', ...props.attrs }, on: { ...props.on, click: onClick } });
}

/** A bar that shows a share of a whole, with the number for those who cannot see the bar. */
export function meter(label: string, value: number, max = 100): HTMLElement {
  const share = Math.min(1, Math.max(0, max <= 0 ? 0 : value / max));
  const bar = el('span', { class: 'meter-fill' });
  bar.style.width = `${String(Math.round(share * 100))}%`;
  return el('span', { class: 'meter', attrs: { role: 'meter', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-valuenow': String(Math.round(value)) } }, [bar]);
}

/** The element with an id, which the page is known to hold. */
export function need(id: string, root: Document | HTMLElement = document): HTMLElement {
  const found = root.querySelector<HTMLElement>(`#${id}`);
  if (found === null) throw new Error(`the page has no element with the id "${id}"`);
  return found;
}

/** The element with an id, which the page is known to hold as an element of one kind: a canvas, an input, a dialog. */
export function needOf<T extends HTMLElement>(id: string, kind: abstract new () => T, root: Document | HTMLElement = document): T {
  const found = need(id, root);
  if (!(found instanceof kind)) throw new Error(`the element with the id "${id}" is not the kind of element the page expects`);
  return found;
}

/** Words for a key of the vocabulary: `master_the_craft` reads "master the craft". */
export function words(key: string): string {
  return key.replaceAll('_', ' ');
}

export function capitalised(text: string): string {
  return text.length === 0 ? text : `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}
