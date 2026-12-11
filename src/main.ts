/** Amorçage de Meuble3D. */
import './style.css';
import { Editor } from './ui/editor';
import { isTauri } from './platform';

const editor = new Editor();
// Accès de débogage (console, tests de bout en bout, captures).
(window as unknown as { meuble3d: Editor }).meuble3d = editor;

// Application de bureau : supprime le menu contextuel natif de la webview
// (il propose « Actualiser », ce qui ferait perdre un projet non enregistré).
// Les champs de saisie gardent leur menu (copier/coller).
if (isTauri()) {
  document.addEventListener('contextmenu', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement && t.closest('input, textarea, [contenteditable]'))) e.preventDefault();
  });
}
