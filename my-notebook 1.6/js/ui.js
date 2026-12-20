// Dialogs, pop-up menus and toast messages.

import { h } from './util.js';
import { icon } from './icons.js';

// ---------- Modal dialog ----------
export function modal({ title, body, actions = [{ label: 'Close', value: null }], wide = false, onOpen, className = '' }) {
  return new Promise(resolve => {
    const dlg = h('dialog', { class: `dlg ${wide ? 'wide' : ''} ${className}` });
    const close = value => {
      if (!dlg.open) return;
      dlg.close();
      dlg.remove();
      resolve(value);
    };
    const head = h('div', { class: 'dlg-head' },
      h('h2', { text: title }),
      h('button', { class: 'icon-btn', type: 'button', title: 'Close', html: icon('x'), onclick: () => close(null) }));
    const content = h('div', { class: 'dlg-body' }, body);
    const foot = h('div', { class: 'dlg-foot' });
    for (const a of actions) {
      const b = h('button', {
        type: 'button',
        class: `btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}`,
        text: a.label,
        onclick: async () => {
          if (a.validate && !(await a.validate())) return;
          close(typeof a.value === 'function' ? a.value() : a.value);
        }
      });
      if (a.id) b.id = a.id;
      foot.append(b);
    }
    dlg.append(head, content);
    if (actions.length) dlg.append(foot);
    dlg.addEventListener('cancel', e => { e.preventDefault(); close(null); });
    dlg.addEventListener('click', e => { if (e.target === dlg) close(null); });
    dlg._close = close;
    document.body.append(dlg);
    dlg.showModal();
    if (onOpen) onOpen(dlg, close);
  });
}

export async function promptText({ title, label = '', value = '', placeholder = '', multiline = false, okLabel = 'OK', hint = '' }) {
  const input = multiline
    ? h('textarea', { class: 'input', rows: 4, placeholder })
    : h('input', { class: 'input', type: 'text', placeholder, autocomplete: 'off' });
  input.value = value;
  const body = h('div', { class: 'field' }, label ? h('label', { text: label }) : null, input, hint ? h('p', { class: 'hint', text: hint }) : null);
  const res = await modal({
    title, body,
    actions: [{ label: 'Cancel', value: null }, { label: okLabel, primary: true, value: () => input.value, id: 'dlgOk' }],
    onOpen: (dlg, close) => {
      setTimeout(() => { input.focus(); input.select?.(); }, 30);
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); close(input.value); }
      });
    }
  });
  return res;
}

export function confirmBox({ title, message, okLabel = 'OK', danger = false }) {
  return modal({
    title,
    body: h('p', { class: 'dlg-msg', text: message }),
    actions: [{ label: 'Cancel', value: false }, { label: okLabel, primary: !danger, danger, value: true }]
  }).then(v => !!v);
}

// ---------- Pop-up menu ----------
let openMenu = null;
export function closeMenu() {
  if (openMenu) { openMenu.remove(); openMenu = null; }
}

// items: [{label, icon, onClick, danger, checked, disabled, sep, swatch, title}]
export function menu(anchor, items, { align = 'left', className = '' } = {}) {
  closeMenu();
  const m = h('div', { class: `menu ${className}`, role: 'menu' });
  for (const it of items) {
    if (it.sep) { m.append(h('div', { class: 'menu-sep' })); continue; }
    if (it.heading) { m.append(h('div', { class: 'menu-heading', text: it.heading })); continue; }
    if (it.element) { m.append(it.element); continue; }
    const b = h('button', {
      type: 'button', role: 'menuitem',
      class: `menu-item ${it.danger ? 'danger' : ''} ${it.checked ? 'checked' : ''}`,
      disabled: !!it.disabled,
      title: it.title || null,
      onclick: e => { e.stopPropagation(); closeMenu(); it.onClick?.(); }
    });
    b.addEventListener('pointerdown', e => e.preventDefault());
    if (it.swatch) b.append(h('span', { class: 'swatch', style: { background: it.swatch } }));
    else if (it.icon) b.insertAdjacentHTML('beforeend', icon(it.icon, 18));
    else b.append(h('span', { class: 'ic-space' }));
    b.append(h('span', { class: 'menu-label', text: it.label }));
    if (it.checked) b.insertAdjacentHTML('beforeend', icon('check', 16));
    m.append(b);
  }
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  let left = align === 'right' ? r.right - mw : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
  let top = r.bottom + 4;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4);
  m.style.left = left + 'px';
  m.style.top = top + 'px';
  openMenu = m;
  setTimeout(() => {
    const off = e => {
      if (openMenu === m && !m.contains(e.target)) { closeMenu(); }
      if (openMenu !== m) document.removeEventListener('pointerdown', off, true);
    };
    document.addEventListener('pointerdown', off, true);
  }, 0);
  return m;
}

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
window.addEventListener('resize', closeMenu);

// ---------- Toasts ----------
export function toast(message, { action, timeout = 4500, type = '' } = {}) {
  const box = document.getElementById('toasts');
  const t = h('div', { class: `toast ${type}` }, h('span', { text: message }));
  if (action) {
    t.append(h('button', { class: 'btn link', type: 'button', text: action.label, onclick: () => { t.remove(); action.onClick(); } }));
  }
  t.append(h('button', { class: 'icon-btn sm', type: 'button', title: 'Dismiss', html: icon('x', 16), onclick: () => t.remove() }));
  box.append(t);
  if (timeout) setTimeout(() => t.remove(), timeout);
  return t;
}

// ---------- Full-screen editor overlay (handwriting, flowchart, image viewer) ----------
export function overlay(className = '') {
  const el = h('div', { class: `overlay ${className}` });
  document.body.append(el);
  document.body.classList.add('overlay-open');
  el.closeOverlay = () => {
    el.remove();
    if (!document.querySelector('.overlay')) document.body.classList.remove('overlay-open');
  };
  return el;
}
