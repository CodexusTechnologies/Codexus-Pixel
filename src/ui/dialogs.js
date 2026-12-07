// Modal dialogs, forms and toasts.
import { icon } from './icons.js';

const root = () => document.getElementById('modal-root');

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fieldHtml(f) {
  const id = `f_${f.id}`;
  const v = f.value ?? '';
  switch (f.type) {
    case 'range':
      return `<label class="field range"><span>${esc(f.label)}</span>
        <div class="range-row"><input type="range" id="${id}" min="${f.min}" max="${f.max}" step="${f.step ?? 1}" value="${v}">
        <input type="number" class="range-num" data-for="${id}" min="${f.min}" max="${f.max}" step="${f.step ?? 1}" value="${v}"><em>${esc(f.unit || '')}</em></div></label>`;
    case 'select':
      return `<label class="field"><span>${esc(f.label)}</span><select id="${id}">${f.options
        .map(([val, lab]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`)
        .join('')}</select></label>`;
    case 'check':
      return `<label class="field check"><input type="checkbox" id="${id}" ${v ? 'checked' : ''}><span>${esc(f.label)}</span></label>`;
    case 'textarea':
      return `<label class="field"><span>${esc(f.label)}</span><textarea id="${id}" rows="${f.rows || 3}">${esc(v)}</textarea></label>`;
    case 'color':
      return `<label class="field"><span>${esc(f.label)}</span><input type="color" id="${id}" value="${esc(v)}"></label>`;
    case 'row':
      return `<div class="field-row">${f.fields.map(fieldHtml).join('')}</div>`;
    case 'html':
      return f.html;
    default:
      return `<label class="field"><span>${esc(f.label)}</span><input type="${f.type || 'text'}" id="${id}" value="${esc(v)}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} ${f.step !== undefined ? `step="${f.step}"` : ''}></label>`;
  }
}

function flat(fields) {
  return fields.flatMap((f) => (f.type === 'row' ? flat(f.fields) : f.type === 'html' ? [] : [f]));
}

export function openForm({ title, fields, ok = 'OK', cancel = 'Cancel', wide = false, onChange, onOpen }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header><h3>${esc(title)}</h3><button class="icon-btn" data-x>${icon('close', 18)}</button></header>
      <div class="modal-body">${fields.map(fieldHtml).join('')}</div>
      <footer>${cancel ? `<button class="btn ghost" data-cancel>${esc(cancel)}</button>` : ''}<button class="btn primary" data-ok>${esc(ok)}</button></footer>
    </div>`;
    root().appendChild(wrap);
    const all = flat(fields);
    const read = () => {
      const o = {};
      all.forEach((f) => {
        const el = wrap.querySelector(`#f_${f.id}`);
        if (!el) return;
        if (f.type === 'check') o[f.id] = el.checked ? 1 : 0;
        else if (f.type === 'range' || f.type === 'number') o[f.id] = parseFloat(el.value);
        else o[f.id] = el.value;
      });
      return o;
    };
    const changed = () => onChange && onChange(read(), wrap);
    wrap.querySelectorAll('input[type=range]').forEach((r) => {
      const num = wrap.querySelector(`[data-for="${r.id}"]`);
      r.addEventListener('input', () => { num.value = r.value; changed(); });
      num.addEventListener('input', () => { r.value = num.value; changed(); });
    });
    wrap.querySelectorAll('input:not([type=range]):not(.range-num),select,textarea').forEach((el) => {
      el.addEventListener('input', changed);
      el.addEventListener('change', changed);
    });
    const close = (val) => {
      wrap.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.stopPropagation(); e.preventDefault(); close(read()); }
    };
    document.addEventListener('keydown', onKey, true);
    wrap.querySelector('[data-ok]').onclick = () => close(read());
    wrap.querySelector('[data-x]').onclick = () => close(null);
    const c = wrap.querySelector('[data-cancel]');
    if (c) c.onclick = () => close(null);
    wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(null); });
    const first = wrap.querySelector('input,select,textarea');
    if (first && first.type !== 'range') setTimeout(() => first.focus(), 30);
    if (onOpen) onOpen(wrap, read);
  });
}

export async function confirmBox(title, message, ok = 'Continue') {
  const r = await openForm({ title, ok, fields: [{ type: 'html', html: `<p class="muted">${esc(message)}</p>` }] });
  return !!r;
}

export function info(title, html) {
  return openForm({ title, ok: 'Close', cancel: null, wide: true, fields: [{ type: 'html', html }] });
}

let toastTimer;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
