/**
 * Dialogue « ambientCG en ligne » : recherche (catégorie Wood par défaut), résultats paginés avec
 * vignettes (http_get → URL blob, compatible CSP), choix de la résolution (JPG 1K/2K/4K, taille
 * affichée), téléchargement avec barre de progression et bouton Annuler (download_to_file dans le
 * dossier de données) puis import du ZIP. Le dialogue peut être fermé pendant un téléchargement :
 * celui-ci continue (indicateur dans la barre d'état, état tenu par MaterialLibrary.downloads).
 */
import {
  buildSearchUrl, chooseDefaultDownload, formatBytes, parseApiPage, type AssetDownload, type AssetResult,
} from '../core/ambientcg';
import type { LibraryMaterial } from '../core/model';
import { MAX_ONLINE_ZIP_BYTES, type MaterialLibrary } from '../materials/library';
import { isCancelled } from '../platform';
import { h } from './dom';

const PAGE_SIZE = 12;

export interface OnlineDialogHandlers {
  imported(m: LibraryMaterial): void;
  /** Échec ou annulation d'un téléchargement terminé après la fermeture du dialogue. */
  failed?(name: string, error: unknown): void;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Résolutions proposées : JPG 1K, 2K ou 4K, de taille raisonnable (les 8K et PNG saturent la mémoire). */
const OFFERED = /^[124]K-JPE?G$/i;

export function offeredDownloads(downloads: readonly AssetDownload[]): AssetDownload[] {
  return downloads.filter((d) => OFFERED.test(d.attribute) && (d.size === null || d.size <= MAX_ONLINE_ZIP_BYTES));
}

export function openOnlineDialog(library: MaterialLibrary, handlers: OnlineDialogHandlers): void {
  const pf = library.pf;
  const dialog = h('dialog', { className: 'online-dialog', id: 'online-dialog' });
  const query = h('input', { type: 'search', placeholder: 'Rechercher (ex. oak, planks, walnut)…', id: 'acg-query', value: '' });
  const allCats = h('input', { type: 'checkbox', id: 'acg-all' });
  const searchBtn = h('button', { type: 'submit', className: 'primary', id: 'acg-search' }, 'Rechercher');
  const status = h('div', { className: 'acg-status', id: 'acg-status' });
  const results = h('div', { className: 'acg-results', id: 'acg-results' });
  const prev = h('button', { type: 'button', id: 'acg-prev' }, '◀ Précédent');
  const next = h('button', { type: 'button', id: 'acg-next' }, 'Suivant ▶');
  const pageInfo = h('span', { className: 'acg-page' });
  const close = h('button', { type: 'button', id: 'acg-close' }, 'Fermer');
  const form = h('form', { className: 'acg-form' },
    query,
    h('label', { className: 'check', title: 'Par défaut, seule la catégorie Wood (bois) est interrogée' }, allCats, 'Toutes les catégories'),
    searchBtn,
  );
  dialog.append(
    h('h3', {}, 'ambientCG en ligne'),
    h('p', { className: 'license' },
      'Matériaux PBR gratuits d\'ambientcg.com, sous licence ', h('strong', {}, 'CC0 1.0'),
      ' (domaine public) : utilisation libre, y compris commerciale, sans attribution obligatoire. ',
      'Résolutions proposées : JPG 1K, 2K ou 4K.'),
    form, status, results,
    h('div', { className: 'actions' }, prev, pageInfo, next, h('span', { className: 'spacer' }), close),
  );
  document.body.append(dialog);

  let offset = 0;
  let total = 0;
  let generation = 0;
  let open = true;
  const blobUrls: string[] = [];
  /** Mise à jour des cartes affichées (état des téléchargements), par assetId. */
  const cardUpdaters = new Map<string, () => void>();
  /** Dernier résultat d'un téléchargement lancé depuis ce dialogue (survit à une nouvelle recherche). */
  const outcomes = new Map<string, { text: string; error: boolean }>();
  const offDownloads = library.onDownloads(() => { for (const fn of cardUpdaters.values()) fn(); });

  const finish = () => {
    // Les téléchargements en cours continuent en arrière-plan (indicateur dans la barre d'état).
    open = false;
    generation++;
    offDownloads();
    cardUpdaters.clear();
    for (const u of blobUrls) URL.revokeObjectURL(u);
    dialog.close();
    dialog.remove();
  };
  close.addEventListener('click', finish);
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(); });
  dialog.addEventListener('keydown', (e) => e.stopPropagation());

  const updatePager = () => {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.floor(offset / PAGE_SIZE) + 1;
    pageInfo.textContent = total ? `Page ${page} / ${pages} · ${total} résultat(s)` : '';
    prev.disabled = offset <= 0;
    next.disabled = offset + PAGE_SIZE >= total;
  };
  updatePager();

  /** Charge les vignettes avec au plus 4 requêtes simultanées. */
  const loadThumbs = async (items: { url: string; img: HTMLImageElement }[], gen: number) => {
    let i = 0;
    const worker = async () => {
      while (i < items.length && gen === generation) {
        const it = items[i++];
        try {
          const bytes = await pf.httpGet(it.url);
          if (gen !== generation) return;
          const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: /\.jpe?g$/i.test(it.url) ? 'image/jpeg' : 'image/png' }));
          blobUrls.push(url);
          it.img.src = url;
        } catch {
          it.img.classList.add('missing');
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  };

  const card = (a: AssetResult, thumbs: { url: string; img: HTMLImageElement }[]) => {
    const img = h('img', { alt: '' });
    if (a.thumbUrl) thumbs.push({ url: a.thumbUrl, img });
    else img.classList.add('missing');
    const offered = offeredDownloads(a.downloads);
    const res = h('select', { className: 'acg-res', title: 'Résolution, format et taille du téléchargement' });
    const def = chooseDefaultDownload(offered);
    for (const d of offered) res.append(h('option', { value: d.url, selected: d === def }, `${d.attribute} · ${formatBytes(d.size)}`));
    const dlBtn = h('button', { type: 'button', className: 'primary acg-dl' }, 'Télécharger');
    const cancelBtn = h('button', { type: 'button', className: 'acg-cancel', hidden: true }, 'Annuler');
    const bar = h('progress', { max: 1, value: 0, hidden: true });
    const msg = h('div', { className: 'acg-msg' });
    const selected = () => offered.find((d) => d.url === res.value);
    const idle = () => {
      const o = outcomes.get(a.assetId);
      msg.classList.toggle('error', !!o?.error);
      if (o) msg.textContent = o.text;
      else if (!offered.length) msg.textContent = a.downloads.length ? 'Aucun ZIP JPG 1K, 2K ou 4K disponible.' : 'Aucun ZIP disponible.';
      else if (library.findByAsset(a.assetId)) msg.textContent = 'Déjà dans la bibliothèque.';
      else msg.textContent = '';
      const d = selected();
      dlBtn.textContent = d ? `Télécharger (${formatBytes(d.size)})` : 'Télécharger';
    };
    const update = () => {
      const st = library.downloads.get(a.assetId);
      if (!st) {
        res.disabled = false;
        dlBtn.hidden = false;
        dlBtn.disabled = !offered.length;
        cancelBtn.hidden = true;
        if (!outcomes.get(a.assetId)?.text.startsWith('Importé')) bar.hidden = true;
        idle();
        return;
      }
      res.disabled = true;
      dlBtn.hidden = true;
      cancelBtn.hidden = false;
      cancelBtn.disabled = st.phase !== 'download' || st.cancelled;
      bar.hidden = false;
      msg.classList.remove('error');
      if (st.phase === 'import') {
        bar.removeAttribute('value');
        msg.textContent = 'Import des cartes…';
      } else if (st.cancelled) {
        msg.textContent = 'Annulation…';
      } else if (st.total) {
        bar.max = st.total;
        bar.value = Math.min(st.received, st.total);
        msg.textContent = `${st.attribute} · ${formatBytes(st.received)} / ${formatBytes(st.total)}`;
      } else {
        bar.removeAttribute('value'); // indéterminée
        msg.textContent = st.received ? `${formatBytes(st.received)} reçus` : 'Téléchargement…';
      }
    };
    res.addEventListener('change', idle);
    cancelBtn.addEventListener('click', () => {
      library.cancelDownload(a.assetId).catch((e) => { status.textContent = errorText(e); });
    });
    dlBtn.addEventListener('click', () => {
      const dl = selected();
      if (!dl || library.downloads.has(a.assetId)) return;
      outcomes.delete(a.assetId);
      library.importOnline(a, dl).then((m) => {
        outcomes.set(a.assetId, { text: `Importé : « ${m.name} ».`, error: false });
        bar.max = 1;
        bar.value = 1;
        handlers.imported(m);
        cardUpdaters.get(a.assetId)?.();
      }, (e) => {
        const text = isCancelled(e) ? 'Téléchargement annulé.' : `Échec : ${errorText(e)}`;
        outcomes.set(a.assetId, { text, error: !isCancelled(e) });
        if (open) cardUpdaters.get(a.assetId)?.();
        else handlers.failed?.(a.name, e);
      });
      update();
    });
    cardUpdaters.set(a.assetId, update);
    update();
    return h('div', { className: 'acg-card', 'data-asset': a.assetId },
      img,
      h('div', { className: 'acg-title', title: a.assetId }, a.name),
      h('div', { className: 'acg-id' }, a.assetId),
      res, dlBtn, cancelBtn, bar, msg,
    );
  };

  const search = async () => {
    const gen = ++generation;
    status.classList.remove('error');
    status.textContent = 'Recherche…';
    results.replaceChildren();
    searchBtn.disabled = true;
    try {
      const url = buildSearchUrl({ q: query.value, category: allCats.checked ? null : 'Wood', limit: PAGE_SIZE, offset });
      const bytes = await pf.httpGet(url);
      if (gen !== generation) return;
      let json: unknown;
      try {
        json = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw new Error('Réponse inattendue du serveur ambientCG (JSON illisible).');
      }
      const page = parseApiPage(json);
      total = page.total;
      if (page.results.length === 0) {
        status.textContent = offset > 0 ? 'Plus de résultats.' : 'Aucun matériau trouvé.';
      } else {
        status.textContent = '';
      }
      const thumbs: { url: string; img: HTMLImageElement }[] = [];
      cardUpdaters.clear();
      outcomes.clear();
      results.replaceChildren(...page.results.map((a) => card(a, thumbs)));
      void loadThumbs(thumbs, gen);
    } catch (e) {
      if (gen !== generation) return;
      total = 0;
      status.classList.add('error');
      status.textContent = errorText(e);
    } finally {
      searchBtn.disabled = false;
      updatePager();
    }
  };

  form.addEventListener('submit', (e) => { e.preventDefault(); offset = 0; void search(); });
  prev.addEventListener('click', () => { offset = Math.max(0, offset - PAGE_SIZE); void search(); });
  next.addEventListener('click', () => { offset += PAGE_SIZE; void search(); });

  dialog.showModal();
  query.focus();
  void search(); // premiers résultats : bois les plus populaires
}
