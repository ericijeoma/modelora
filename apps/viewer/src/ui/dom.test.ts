// S7.31: model text is put on the page as text, never as markup.
import { describe, expect, it } from 'vitest';

import { append, button, capitalised, el, fill, meter, need, words } from './dom.ts';

const ATTACK = '<script>alert(1)</script><img src=x onerror=alert(2)>';

describe('building the page (S7.31)', () => {
  it('writes text as text: markup in it appears literally and makes no element', () => {
    const line = el('p', { text: ATTACK });
    expect(line.textContent).toBe(ATTACK);
    expect(line.children).toHaveLength(0);
    expect(line.querySelector('script, img')).toBeNull();
    expect(line.innerHTML).toContain('&lt;script&gt;');

    const viaChild = el('p', {}, [ATTACK, el('b', { text: ATTACK })]);
    expect(viaChild.textContent).toBe(ATTACK + ATTACK);
    expect(viaChild.querySelectorAll('script, img')).toHaveLength(0);
    expect(viaChild.children).toHaveLength(1);
  });

  it('sets class, id, attributes and listeners', () => {
    let clicks = 0;
    const made = el('button', { class: 'a b', id: 'x', attrs: { type: 'button', 'data-k': ATTACK }, on: { click: () => { clicks += 1; } } });
    expect([made.className, made.id, made.getAttribute('type'), made.getAttribute('data-k')]).toEqual(['a b', 'x', 'button', ATTACK]);
    made.click();
    expect(clicks).toBe(1);
    expect(el('div').attributes).toHaveLength(0);
  });

  it('skips children that are not there', () => {
    const list = el('ul', {}, [null, false, undefined, el('li', { text: 'one' }), '', 'two']);
    expect(list.childNodes).toHaveLength(3);
    expect(list.textContent).toBe('onetwo');
    append(list, [el('li', { text: 'three' })]);
    expect(list.lastElementChild?.textContent).toBe('three');
  });

  it('replaces what an element holds', () => {
    const box = el('div', {}, [el('p', { text: 'old' })]);
    fill(box, [el('p', { text: 'new' }), 'text']);
    expect(box.textContent).toBe('newtext');
    fill(box, []);
    expect(box.childNodes).toHaveLength(0);
  });

  it('makes a button that says what it does', () => {
    let pressed = 0;
    const made = button('Follow', () => { pressed += 1; }, { class: 'follow', attrs: { 'aria-pressed': 'false' } });
    expect([made.tagName, made.type, made.textContent, made.className, made.getAttribute('aria-pressed')]).toEqual(['BUTTON', 'button', 'Follow', 'follow', 'false']);
    made.click();
    expect(pressed).toBe(1);
  });

  it('draws a meter with its number for those who cannot see the bar', () => {
    const bar = meter('Tension 62 of 100', 62.4);
    expect([bar.getAttribute('role'), bar.getAttribute('aria-label'), bar.getAttribute('aria-valuemin'), bar.getAttribute('aria-valuemax'), bar.getAttribute('aria-valuenow')]).toEqual(['meter', 'Tension 62 of 100', '0', '100', '62']);
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('62%');
    expect((meter('x', 150).firstElementChild as HTMLElement).style.width).toBe('100%');
    expect((meter('x', -5).firstElementChild as HTMLElement).style.width).toBe('0%');
    expect((meter('x', 5, 0).firstElementChild as HTMLElement).style.width).toBe('0%');
    expect((meter('x', 1, 4).firstElementChild as HTMLElement).style.width).toBe('25%');
  });

  it('finds an element the page must hold, and says which is missing', () => {
    document.body.innerHTML = '<p id="here">x</p>';
    expect(need('here').textContent).toBe('x');
    expect(() => need('gone')).toThrow('the page has no element with the id "gone"');
  });

  it('turns keys into words', () => {
    expect(words('master_the_craft')).toBe('master the craft');
    expect(capitalised('rivalry')).toBe('Rivalry');
    expect(capitalised('')).toBe('');
  });
});
