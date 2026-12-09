// Name + PIN sign-off sheet. First time a name signs, they set their PIN (entered twice).
// Resolves { name } when signed, or null when cancelled.
import { h, sheet, toast, field, selectEl } from './dom.js';
import { signerId, makeSigner, checkPin, createLockout, hasRole } from '../lib/pins.js';

const ROLE_NAME = { verifier: 'verifier', qc: 'QC', supervisor: 'supervisor' };

/**
 * @param {object} o
 * @param {string} o.title       what is being signed, e.g. "Verified / released by – hold point 1"
 * @param {string} [o.role]      only people with this role may sign ('verifier' | 'qc' | 'supervisor')
 * @param {(name:string)=>string|null} [o.exclude]  reason a name may not sign, or null
 */
export async function signSheet(ctx, { title, role, exclude } = {}) {
  const { site, area } = ctx.prefs;
  const settings = await ctx.settingsFor(site, area);
  const lock = createLockout(ctx.repo);
  const people = settings.people.filter((p) => p.active !== false && (!role || hasRole(settings, p.name, role))).map((p) => p.name).sort((a, b) => a.localeCompare(b));
  if (!people.length) {
    toast(role ? `Nobody is marked ${ROLE_NAME[role]} yet – tick it in Settings → People` : 'Add people in Settings → People first', 4000);
    return null;
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; d.close(); resolve(v); };
    const start = people.includes(ctx.prefs.inspector) ? ctx.prefs.inspector : '';
    const who = selectEl([['', '— choose your name —'], ...people.map((p) => [p, p])], start, { 'aria-label': 'Name' });
    const pin = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 4, pattern: '[0-9]*', 'aria-label': 'PIN' });
    const pin2 = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 4, pattern: '[0-9]*', 'aria-label': 'PIN again' });
    const second = field('Enter the new PIN again', pin2);
    const msg = h('p', { class: 'mut', role: 'alert' });
    const pinField = field('PIN', pin);
    let signer = null;
    const look = async () => {
      msg.textContent = '';
      signer = who.value ? await ctx.repo.get(signerId(site, who.value)) : null;
      const isNew = who.value && (!signer || signer.deleted);
      pinField.querySelector('label').textContent = isNew ? 'Set your 4-digit PIN (first time)' : 'PIN';
      second.style.display = isNew ? '' : 'none';
      if (isNew) msg.textContent = 'First signature for this name: choose a PIN only you know.';
    };
    who.addEventListener('change', look);
    const go = async () => {
      const name = who.value;
      if (!name) return (msg.textContent = 'Choose your name');
      const why = exclude?.(name);
      if (why) return (msg.textContent = why);
      const wait = await lock.blocked(name);
      if (wait) return (msg.textContent = `Too many wrong PINs – try again in ${wait} s`);
      if (!/^\d{4}$/.test(pin.value)) return (msg.textContent = 'The PIN is 4 digits');
      if (!signer || signer.deleted) {
        if (pin.value !== pin2.value) return (msg.textContent = 'The two PINs are different');
        await ctx.repo.save({ ...(await makeSigner(site, name, pin.value, name)), rev: (signer?.rev || 0) + 1 });
        ctx.sync?.soon?.();
        return finish({ name });
      }
      if (!(await checkPin(signer, pin.value))) {
        await lock.fail(name);
        pin.value = '';
        const left = await lock.blocked(name);
        return (msg.textContent = left ? `Too many wrong PINs – try again in ${left} s` : 'PIN not right – try again');
      }
      await lock.ok(name);
      finish({ name });
    };
    [pin, pin2].forEach((el) => el.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
    const d = sheet(title, h('div', {}, field('Name', who), h('div', { style: { height: '10px' } }), pinField, h('div', { style: { height: '10px' } }), second, msg),
      { actions: [h('button', { class: 'btn', onclick: () => finish(null) }, 'Cancel'), h('button', { class: 'btn pri', 'data-test': 'sign-ok', onclick: go }, 'Sign')] });
    const closeBtn = d.el.querySelector('[aria-label=Close]');
    closeBtn?.addEventListener('click', () => finish(null));
    look();
    setTimeout(() => { if (!d.el.contains(document.activeElement)) (who.value ? pin : who).focus(); }, 50);
  });
}
