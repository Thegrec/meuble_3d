/** Dialogue de confirmation HTML (remplace window.confirm, indisponible ou laid dans Tauri). */
import { h } from './dom';

export interface ConfirmOptions {
  title: string;
  message: string | Node;
  okLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = h('dialog', { className: 'confirm-dialog' });
    const cancel = h('button', { type: 'button' }, opts.cancelLabel ?? 'Annuler');
    const ok = h('button', { type: 'button', className: opts.danger ? 'danger' : 'primary' }, opts.okLabel ?? 'Confirmer');
    dialog.append(
      h('h3', {}, opts.title),
      h('div', { className: 'message' }, opts.message),
      h('div', { className: 'actions' }, cancel, ok),
    );
    document.body.append(dialog);
    const close = (v: boolean) => {
      dialog.close();
      dialog.remove();
      resolve(v);
    };
    cancel.addEventListener('click', () => close(false));
    ok.addEventListener('click', () => close(true));
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(false); });
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    dialog.showModal();
    cancel.focus();
  });
}

export interface Choice<T> {
  label: string;
  value: T;
  kind?: 'primary' | 'danger';
  id?: string;
}

/**
 * Dialogue à plusieurs boutons (ex. Enregistrer / Quitter sans enregistrer / Annuler).
 * Échap ou fermeture : `cancelValue`. Le premier bouton sans `kind` reçoit le focus.
 */
export function choiceDialog<T>(opts: { title: string; message: string | Node; choices: Choice<T>[]; cancelValue: T; className?: string }): Promise<T> {
  return new Promise((resolve) => {
    const dialog = h('dialog', { className: `confirm-dialog ${opts.className ?? ''}`.trim() });
    const buttons = opts.choices.map((c) => {
      const b = h('button', { type: 'button', className: c.kind ?? '' }, c.label);
      if (c.id) b.id = c.id;
      b.addEventListener('click', () => close(c.value));
      return b;
    });
    dialog.append(
      h('h3', {}, opts.title),
      h('div', { className: 'message' }, opts.message),
      h('div', { className: 'actions' }, ...buttons),
    );
    document.body.append(dialog);
    const close = (v: T) => {
      dialog.close();
      dialog.remove();
      resolve(v);
    };
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(opts.cancelValue); });
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    dialog.showModal();
    (buttons.find((_, i) => !opts.choices[i].kind) ?? buttons[0])?.focus();
  });
}
