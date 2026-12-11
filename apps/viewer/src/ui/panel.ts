/** The panel that opens over the page: Episodes, About, Sound, a citizen's card, the notice board. */
import { fill, need, needOf, type Child } from './dom.ts';

export class Panel {
  readonly #dialog: HTMLDialogElement;
  readonly #title: HTMLElement;
  readonly #body: HTMLElement;
  #name: string | null = null;

  constructor(options: { onOpen: () => void; onClose: () => void }, root: Document = document) {
    this.#dialog = needOf('panel', HTMLDialogElement, root);
    this.#title = need('panel-title', root);
    this.#body = need('panel-body', root);
    need('panel-close', root).addEventListener('click', () => {
      this.close();
    });
    // Escape, or anything else that closes the dialog, ends here too.
    this.#dialog.addEventListener('close', () => {
      this.#name = null;
      options.onClose();
    });
    this.#onOpen = options.onOpen;
  }

  readonly #onOpen: () => void;

  /** Which panel is open. Null when none is. */
  get name(): string | null {
    return this.#name;
  }

  /** Opens the panel, or changes what an open panel shows. */
  show(name: string, title: string, content: readonly Child[]): void {
    this.#title.textContent = title;
    fill(this.#body, content);
    this.#dialog.dataset.panel = name;
    const opening = !this.#dialog.open;
    this.#name = name;
    if (opening) {
      this.#dialog.showModal();
      this.#onOpen();
    }
  }

  close(): void {
    if (this.#dialog.open) this.#dialog.close();
  }
}
