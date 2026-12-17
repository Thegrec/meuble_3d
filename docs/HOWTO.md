# HOWTO : construire une table de chevet pas à pas

Ce guide suit la construction complète d'une **table de chevet** dans Meuble3D. Il utilise la plupart des outils de l'application :

- un caisson construit à partir d'un gabarit, assemblé par tourillons ;
- des rainures pour loger un fond ;
- un trou passe-câble ;
- des mortaises et des tenons faits avec des feuillures ;
- un tiroir ;
- un plateau aux arêtes arrondies, fixé par tourillons avec l'outil **Assembler** ;
- un dosseret joint et pivoté avec la charnière ;
- des pieds coniques ;
- des matériaux bois ;
- la liste de découpe.

![Le meuble terminé](howto/21-resultat.png)

Sur les captures, les **cadres rouges numérotés** montrent où se trouvent les boutons et les champs utilisés à chaque étape.

Toutes les dimensions sont en millimètres. L'axe **X** va de gauche à droite, **Y** de bas en haut et **Z** de l'arrière vers l'avant.

## Sommaire

0. [Découvrir l'interface](#0-découvrir-linterface)
1. [Nommer le projet](#1-nommer-le-projet)
2. [Créer le caisson](#2-créer-le-caisson)
3. [Rainurer le caisson pour le fond](#3-rainurer-le-caisson-pour-le-fond)
4. [Ajouter le fond](#4-ajouter-le-fond)
5. [Percer un passe-câble](#5-percer-un-passe-câble)
6. [Creuser les mortaises](#6-creuser-les-mortaises)
7. [Une tablette à tenons (feuillures)](#7-une-tablette-à-tenons-feuillures)
8. [Le tiroir](#8-le-tiroir)
9. [Le plateau arrondi (quart de rond)](#9-le-plateau-arrondi-quart-de-rond)
   - [Assembler le plateau : tourillons ou lamellos](#assembler-le-plateau--tourillons-ou-lamellos)
10. [Le dosseret : Joindre puis Charnière](#10-le-dosseret--joindre-puis-charnière)
11. [Les pieds coniques](#11-les-pieds-coniques)
12. [Les matériaux](#12-les-matériaux)
13. [Liste de découpe, exports et enregistrement](#13-liste-de-découpe-exports-et-enregistrement)
14. [Résultat](#14-résultat)
15. [Aller plus loin : portes et abattants](#15-aller-plus-loin--portes-et-abattants)
- [Aide-mémoire des raccourcis](#aide-mémoire-des-raccourcis)

---

## 0. Découvrir l'interface

![L'interface de Meuble3D](howto/01-interface.png)

| N° | Zone | Rôle |
|---|---|---|
| 1 | **Fichier** | Nouveau, Ouvrir, Enregistrer, et exports (liste de découpe CSV, image PNG, modèle 3D GLB). |
| 2 | **Planches** | **＋ Planche**, **Dupliquer** et **Supprimer**. |
| 3 | **Liaisons** | **Joindre**, **Lier** et **Délier**, plus les outils d'usinage **Profil d'arête**, **Percer** et **Rainurer**. |
| 4 | **Gabarits** | **Caisson**, **Étagère**, **Tiroir**, **Porte** et **Pieds** : plusieurs planches en un clic. |
| 5 | **Historique** | **Annuler** (Ctrl+Z) et **Rétablir** (Ctrl+Y). |
| 6 | **Outil** | **Déplacer** (`G`) et **Pivoter** (`R`) : choisit le gizmo affiché sur la sélection. |
| 7 | **Magnétisme** | **Grille**, avec son pas en mm, et **Bord à bord**, qui colle une planche contre ses voisines. |
| 8 | **?** | Aide et liste des raccourcis. |
| 9 | **Liste des planches** | Clic pour sélectionner, Maj+clic pour ajouter à la sélection, double-clic pour renommer. L'icône 🔗 suivie d'un numéro indique le groupe lié d'une planche. |
| 10 | **Vues** | **3D**, **Face**, **Dessus** et **Côté**, plus **Cadrer tout** (`F`). |
| 11 | **Panneau de droite** | Onglets **Propriétés** (dimensions, position, rotation, arêtes, trous, rainures) et **Matériaux**. |
| 12 | **Barre d'état** | Décrit le résultat de la dernière action. Lisez-la après chaque clic. |

Souris dans la vue 3D :

- clic gauche glissé : tourner ;
- clic droit glissé : déplacer la vue ;
- molette : zoomer ;
- **clic molette glissé sur une planche** : la déplacer, avec son groupe lié (Maj : à l'horizontale ; Alt : la planche seule).

> Pour suivre ce guide au millimètre près, **décochez « Grille »** (zone 7). Le magnétisme de grille arrondirait sinon les positions au pas de 10 mm.

---

## 1. Nommer le projet

![Nom du projet](howto/02-nom.png)

Cliquez sur le nom du projet **(1)** en haut à gauche et tapez **Table de chevet**. Ce nom apparaît dans la liste de découpe et sert de nom de fichier par défaut. Le point orange à sa droite signale des modifications non enregistrées.

---

## 2. Créer le caisson

Cliquez sur **Caisson** dans le groupe **Gabarits**.

![Dialogue du gabarit Caisson](howto/03-caisson-dialogue.png)

1. Saisissez les dimensions extérieures **(1)** :
   - largeur **500** ;
   - hauteur **600** ;
   - profondeur **400** ;
   - épaisseur **18**.
2. **Décochez « Fond »** **(2)**. Le fond sera une planche séparée, logée dans des rainures (étapes 3 et 4).
3. Choisissez l'**Assemblage** **(3)** : **Tourillons Ø8**, le choix par défaut. Les gabarits Caisson et Étagère percent eux-mêmes toutes leurs jonctions. Vous pouvez aussi choisir **Lamellos n°20**, ou **Aucun**.
4. Cliquez sur **Insérer** **(4)**.

![Le caisson inséré](howto/04-caisson.png)

Le gabarit **(1)** crée quatre planches : deux côtés, un dessus et un dessous. Elles apparaissent dans la liste **(2)** avec l'icône 🔗1 : **elles sont liées**. Un clic sur l'une sélectionne tout le caisson, qui se déplace d'un bloc.

Les quatre jonctions sont déjà percées : **4 tourillons Ø8 × 35** par jonction de 400 mm. Dans chaque paire de perçages qui se font face :

- le perçage dans la face du côté fait **13 mm** et laisse 5 mm de matière ;
- le perçage dans le bout du dessus ou du dessous fait **24 mm**.

Ils apparaissent dans **Propriétés › Trous**, sous le nom « tourillon ».

> **Alt+clic** sélectionne une seule planche d'un groupe lié, par exemple pour modifier ses dimensions.

---

## 3. Rainurer le caisson pour le fond

Le fond de 6 mm sera glissé dans une rainure creusée dans les quatre planches du caisson.

![Outil Rainurer](howto/05-rainurer.png)

1. Cliquez sur **Rainurer** **(1)**, ou appuyez sur `U`. Le panneau **Rainurer** **(2)** s'ouvre en bas de la vue.
2. Réglez **Largeur 6** et **Profondeur 8**.
3. Cliquez sur la **face intérieure** de chaque planche, **près de son bord arrière** :
   - côté gauche ;
   - côté droit ;
   - dessous ;
   - dessus.

   La rainure traverse toute la face, parallèle au bord le plus proche du clic, et elle est centrée sur le point cliqué. Tournez la vue (clic gauche glissé) pour atteindre chaque face.
4. Cliquez sur **Terminer**, ou appuyez sur `Échap`.

La barre d'état confirme chaque rainure, par exemple : *Rainure 6 × 8 mm le long de X creusée dans « Caisson — Dessus » (centre à 15 mm du bord Z)*.

### Ajuster une rainure au millimètre

![Section Rainures des propriétés](howto/06-rainures.png)

Le clic place la rainure approximativement. Pour la caler exactement :

1. Sélectionnez une planche avec **Alt+clic**.
2. Ouvrez la section **Rainures** **(1)** de l'onglet **Propriétés**.
3. Réglez la distance du **centre** au bord, la **largeur** et la **profondeur**. Ici, le centre est à **15 mm** du bord arrière.
4. Faites de même pour les quatre planches.

Le bouton **✕** supprime une rainure. Si une rainure sort de la face ou traverse la planche, elle est signalée par ⚠ et ignorée.

---

## 4. Ajouter le fond

![Ajouter une planche et saisir ses cotes](howto/07-fond.png)

1. Cliquez sur **＋ Planche** **(1)**.
2. Dans **Propriétés** :
   - **Nom** **(2)** : **Fond** ;
   - **Dimensions** **(3)** : X **479**, Y **579**, Z **6** ;
   - **Position (centre)** **(4)** : X **0**, Y **300**, Z **−185**.

Pourquoi ces cotes :

- 479 = 464 mm d'intérieur + 2 × 7,5 mm engagés dans les rainures (8 mm de profondeur, moins 0,5 mm de jeu).
- 579 = 564 mm d'intérieur + 2 × 7,5 mm.
- Z = −185 : la rainure est à 15 mm du bord arrière (−200 + 15).

---

## 5. Percer un passe-câble

![Outil Percer](howto/08-percer-passe-cable.png)

1. Cliquez sur **Percer** **(1)**, ou appuyez sur `T`. Le panneau **Percer** **(2)** s'ouvre.
2. Choisissez **● Rond**, **Ø 60**, et **laissez la profondeur vide**, ce qui donne un trou traversant.
3. Tournez la vue vers l'arrière du meuble et cliquez sur le fond, en haut au centre. Le trou est percé au point cliqué.
4. Cliquez sur **Terminer** (`Échap`).

Un trou qui chevaucherait un bord, une arête profilée ou un autre trou est refusé, et la barre d'état l'explique.

---

## 6. Creuser les mortaises

Les côtés reçoivent chacun une mortaise borgne, qui accueillera les tenons de la tablette (étape 7).

1. **Percer** (`T`), forme **■ Carré**, **Côté 8**, **profondeur 10**.
2. Cliquez sur la face intérieure du côté gauche, puis sur celle du côté droit.
3. **Terminer**.

![Section Trous des propriétés](howto/09-mortaises.png)

Un trou carré devient une mortaise allongée dans **Propriétés › Trous** **(1)**. Faites-le pour chaque côté (Alt+clic) :

- **Centre** : **380** (hauteur) et **210** (depuis l'arrière). Cela donne une mortaise à y = 380, centrée en profondeur sur la tablette.
- **Taille** : **8 × 360**.
- **Profondeur** : **10**.

---

## 7. Une tablette à tenons (feuillures)

Un tenon s'obtient en creusant une **feuillure** (entaille à angle droit) sur les deux faces du bout d'une planche.

1. **＋ Planche**, nommée **Tablette** :
   - dimensions **484 × 18 × 360** ;
   - position **(0, 380, 10)**.

   484 = 464 mm d'intérieur + 2 tenons de 10 mm.

![Profil d'arête : feuillure](howto/10-feuillure-tenon.png)

2. Cliquez sur **Profil d'arête** **(1)**, ou appuyez sur `P`.
3. Choisissez **⌐ Feuillure / tenon** **(2)**, avec **Profondeur 5** **(3)** et **Largeur 10** **(4)**.
4. Survolez les arêtes : l'arête visée est surlignée. Cliquez sur les **quatre arêtes de bout** de la tablette, dessus et dessous, à droite puis à gauche. Tournez la vue pour atteindre les arêtes du dessous.
5. **Terminer** (`Échap`).

Il reste au centre un tenon de 18 − 2 × 5 = **8 mm** d'épaisseur sur **10 mm** de longueur : il entre exactement dans la mortaise de 8 mm.

![Le tenon dans la mortaise](howto/11-tenon-detail.png)

*Vue de détail, avec le côté droit rendu transparent : le tenon de la tablette est engagé dans la mortaise.*

> Recliquer sur une arête avec le même profil le retire. Le bouton **✕ Retirer** du panneau enlève le profil de l'arête cliquée, quel qu'il soit.

---

## 8. Le tiroir

Cliquez sur **Tiroir** dans **Gabarits**.

![Dialogue du gabarit Tiroir](howto/12-tiroir-dialogue.png)

1. Saisissez **Largeur 460**, **Hauteur 150**, **Profondeur 380** **(1)**.
2. **Épaisseur des coulisses** **(2)** : laissez **12,5** mm, l'épaisseur courante d'une coulisse à billes. Le corps du tiroir est rétréci d'autant de chaque côté pour leur faire place. La longueur de coulisse est choisie automatiquement parmi les longueurs du commerce (250 à 700 mm). Mettez **0** pour un tiroir sans coulisses.
3. Cliquez sur **Insérer** **(3)**.

![Le tiroir en place](howto/13-tiroir.png)

Les cinq planches et les deux coulisses du tiroir **(1)** sont liées et se déplacent ensemble. Avec l'outil **Déplacer** **(2)** (`G`), ou en glissant le tiroir au **clic molette**, amenez-le dans le caisson :

- le dos de la façade doit affleurer l'avant du caisson (z = 200) ;
- le dessous du tiroir doit être juste au-dessus du dessous du caisson (y ≈ 22).

Pour l'ajustement fin, utilisez les **flèches** du clavier : 1 mm par appui, **Maj** pour 10 mm, **Alt** pour 0,1 mm. **Page↑** et **Page↓** déplacent sur le troisième axe.

---

## 9. Le plateau arrondi (quart de rond)

1. **＋ Planche**, nommée **Plateau** :
   - dimensions **540 × 22 × 440** ;
   - position **(0, 611, 10)**, c'est-à-dire posé sur le caisson, avec 20 mm de débord sur les côtés et à l'avant.

![Profil d'arête : quart de rond](howto/14-quart-de-rond.png)

2. Cliquez sur **Profil d'arête** **(1)** (`P`).
3. Choisissez **◜ Quart de rond** **(2)**, avec **Taille 6** **(3)** (le rayon).
4. Cliquez sur les trois arêtes visibles du dessus : **l'avant** et **les deux côtés**. L'arête arrière reste droite, car le dosseret s'y appuiera.
5. **Terminer**.

Le bouton **◸ Chanfrein 45°** du même panneau fait un affleurage à 45°. La section **Arêtes** des propriétés résume les profils posés, et **Tout retirer** les enlève tous.

### Assembler le plateau : tourillons ou lamellos

L'outil **Assembler** perce automatiquement les jonctions entre des planches qui se touchent face contre face.

![Outil Assembler](howto/14b-assembler.png)

*Vue éclatée pour l'illustration : le plateau est soulevé pour montrer les perçages qui se font face.*

1. Sélectionnez le **Plateau**. Avec une seule planche sélectionnée, l'outil assemble toutes ses jonctions : ici le dessus et les deux côtés du caisson. Avec plusieurs planches (Maj+clic), il assemble les jonctions entre elles.
2. Cliquez sur **Assembler** **(1)**, ou appuyez sur `A`. Le panneau **Assembler** **(2)** s'ouvre.
3. Cliquez sur **● Tourillons** **(3)**. Les champs voisins règlent le diamètre (**Ø 8**) et la longueur (**L 35**) des tourillons.

La barre d'état annonce *12 tourillon(s) Ø8 × 35 sur 3 jonction(s)*.

**Combien de perçages ?** L'application les répartit selon la longueur de chaque jonction :

- **tourillons** : le premier et le dernier à 32 mm des bouts, au plus 150 mm entre deux, au moins 2 ;
- **lamellos** : à 50 mm des bouts, au plus 200 mm entre deux, un seul sur une jonction de moins de 160 mm.

**Profondeurs :**

- dans le chant ou le bout d'une planche, le perçage est profond ;
- dans la face d'un panneau, il s'arrête avant de la traverser.

**Cas particuliers :**

- **Perçage déjà occupé** : si un perçage tombe sur un autre (dans un angle déjà assemblé, par exemple), il est décalé le long de la jonction.
- **Panneaux minces** : ceux de moins de 10 mm, comme les fonds, ne sont jamais assemblés ainsi.

**Les autres boutons du panneau :**

- **▬ Lamellos** remplace les perçages par des rainures de lamello. La liste voisine donne la taille : n°0, n°10 ou n°20.
- **✕ Retirer** enlève les tourillons et lamellos des jonctions sélectionnées.
- Ctrl+Z annule.

---

## 10. Le dosseret : Joindre puis Charnière

1. **＋ Planche**, nommée **Dosseret** :
   - dimensions **540 × 18 × 80** ;
   - posez-la **n'importe où**, par exemple à plat au-dessus du plateau. La jonction va la placer.

![Joindre : choisir les arêtes](howto/15-joindre.png)

2. Cliquez sur **Joindre** **(1)**, ou appuyez sur `J`.
3. Cliquez d'abord sur l'arête de la **pièce fixe** : l'**arête arrière du dessus du plateau**.
4. Cliquez ensuite sur l'arête de la **pièce à déplacer** : l'arête arrière du dessus du dosseret.

Le dosseret se déplace pour que les deux arêtes soient collées, et les deux planches sont **liées**.

![Panneau Charnière](howto/16-charniere.png)

Le panneau **Charnière** **(1)** s'ouvre aussitôt. Il fait pivoter la pièce jointe **autour de l'arête collée**, sans qu'elle se décolle.

5. Cliquez sur **↶ −90°** **(2)** : le dosseret se relève à la verticale sur l'arrière du plateau. S'il part du mauvais côté, cliquez sur **↷ +90°**.
6. Les boutons **⟲ 180°** et **0°** (retour à la position de jonction) et le champ **Angle** permettent d'autres positions. Cliquez sur **Terminer**.

Ctrl+Z annule la rotation, puis la jonction.

---

## 11. Les pieds coniques

1. Sélectionnez le caisson : un clic sur l'une de ses planches suffit, puisqu'elles sont liées.
2. Cliquez sur **Pieds** dans **Gabarits**.

![Dialogue du gabarit Pieds](howto/17-pieds-dialogue.png)

3. Réglez les pieds **(1)** :
   - **Hauteur 160** ;
   - **Diamètre en haut 45** ;
   - **Diamètre en bas 28**, ce qui donne un pied conique (même valeur qu'en haut pour un cylindre) ;
   - **Retrait depuis les bords 25**.
4. Cliquez sur **Insérer** **(2)**.

Les quatre pieds sont posés sous la sélection. Comme le caisson reposait au sol, **tout le meuble est surélevé de 160 mm**.

---

## 12. Les matériaux

![Onglet Matériaux](howto/18-materiaux.png)

1. Ouvrez l'onglet **Matériaux** **(1)**.
2. Cliquez sur **Importer un matériau…** **(2)**. Choisissez un ZIP [ambientCG](https://ambientcg.com) (ici *Wood900*) ou une simple image de teinte (ici *noyer-teinte.jpg*). Les matériaux importés s'ajoutent à la bibliothèque **(3)**.
3. Cliquez sur *Wood900*, puis, dans **Appliquer** **(4)**, sur **Tout** pour les **Faces** et sur **Tout** pour les **Chants**.
4. Sélectionnez le **plateau**, ce qui sélectionne aussi le dosseret qui lui est lié. Cliquez sur *noyer-teinte*, puis **Sélection** pour les Faces et pour les Chants.
5. Faites de même pour la **façade du tiroir**, sélectionnée seule par **Alt+clic** : bouton **Active**.

Les surfaces usinées (rainures, trous, feuillures, profils) prennent le matériau des **chants**.

### Sens du fil d'une planche

Chaque planche a son propre sens du fil, réglé dans **Propriétés › Sens du fil**, juste sous les dimensions. Pour une planche d'un groupe lié, sélectionnez-la seule par **Alt+clic**.

- La liste **Fil** propose les deux directions possibles, avec leur longueur. Par exemple : *Le long de X (540 mm)* ou *Le long de Z (440 mm)*.
- Le bouton **⇄ Tourner de 90°** passe de l'une à l'autre.

Le fil oriente la texture dans la vue et donne la **longueur** de la pièce dans la liste de découpe. Il garde son axe quand on modifie les dimensions de la planche, sauf si l'épaisseur change d'axe : il suit alors la plus grande dimension.

---

## 13. Liste de découpe, exports et enregistrement

![Menu Fichier](howto/19-menu-fichier.png)

Ouvrez le menu **Fichier** **(1)** :

- **Liste de découpe (CSV)…** **(2)** : tableau des pièces à débiter ;
- **Image PNG…** **(3)** : capture de la vue ;
- **Modèle 3D (GLB)** **(4)** : pour un autre logiciel 3D ou une visionneuse ;
- **Enregistrer** **(5)** (Ctrl+S) : sauvegarde le projet, avec ses usinages et ses matériaux.

![Liste de découpe](howto/20-liste-decoupe.png)

La liste de découpe regroupe les planches identiques et donne pour chacune :

- longueur (sens du fil), largeur et épaisseur ;
- matériau et chants ;
- quantité.

Elle donne aussi la surface par matériau et la **quincaillerie** : tourillons, lamellos, charnières, paires de coulisses (longueur et épaisseur), vérins à gaz et poignées (entraxe). Les coulisses, les vérins et les poignées n'apparaissent pas parmi les pièces à débiter. **Exporter CSV** enregistre les pièces pour un tableur.

---

## 14. Résultat

![Vue arrière : fond et passe-câble](howto/22-resultat-arriere.png)

*Vue arrière : le fond est logé dans ses rainures et percé du passe-câble Ø60.*

![Vue de face](howto/23-vue-face.png)

Les boutons de vue, comme **Face** **(1)**, donnent des vues orthogonales, pratiques pour vérifier alignements et débords. **3D** revient à la vue libre, et **Cadrer tout** (`F`) recentre le meuble.

---

## 15. Aller plus loin : portes et abattants

Le gabarit **Porte** habille un caisson d'une porte à charnières ou d'un abattant à vérins. Sélectionnez d'abord le caisson (un clic sur une de ses planches sélectionne tout le groupe), puis cliquez sur **Porte** **(1)**.

![Dialogue du gabarit Porte](howto/24-porte-dialogue.png)

Réglez les champs **(2)** :

- **Type** : **Porte à charnières** (ouverture sur le côté) ou **Abattant à vérins** (charnières en haut, vérins à gaz) ;
- **Pose** : **En applique**, la porte recouvre la façade du caisson ; **Encastrée**, elle se loge dans l'ouverture ;
- **Portes** : une porte, ou deux portes qui s'ouvrent au milieu ;
- **Charnières** : côté des charnières d'une porte seule ;
- **Vérins à gaz** : un ou deux, pour un abattant seulement (le champ est grisé sinon) ;
- **Poignée** : une poignée barre sur chaque porte (oui par défaut) ;
- **Épaisseur** de la porte et **jeu** total autour d'elle.

Cliquez sur **Insérer** **(3)**. La porte est dimensionnée sur le caisson et liée à lui. Les charnières sont percées automatiquement :

- boîtiers Ø35 de 13 mm de profondeur dans la porte, à 22,5 mm du chant ;
- deux trous Ø5 pour chaque embase dans le côté du caisson (ou dans le dessus, pour un abattant) ;
- de 2 à 5 charnières selon la hauteur de la porte, à 100 mm des extrémités.

La poignée est une barre sur deux pieds, placée à 40 mm du chant qui s'ouvre et centrée sur la porte (près du bas pour un abattant). Elle est vissée au travers de la porte : deux trous Ø5 traversants, à 128 mm d'entraxe (96 ou 64 mm sur une petite porte).

![Porte ouverte à 90°](howto/25-porte-ouverte.png)

Pour ouvrir la porte, utilisez la section **Ouverture** **(1)** des propriétés : saisissez un **angle**, ou cliquez sur **Fermer** ou **Ouvrir à 90°**. Une porte à charnières s'ouvre jusqu'à 110° ; sa poignée pivote avec elle. La section apparaît aussi quand le caisson entier est sélectionné.

Le bouton **Ajouter une poignée** / **Retirer la poignée** de la même section pose ou enlève la poignée, avec ses trous de vis. Supprimer une porte supprime aussi sa poignée.

![Abattant relevé à 80°](howto/26-abattant.png)

Un **abattant** **(1)** pivote sur son chant haut et s'ouvre jusqu'à 100° **(2)**. Les vérins à gaz, fixés à l'intérieur des côtés, s'allongent et suivent l'abattant. La liste de découpe indique le poids estimé de l'abattant (bois à 700 kg/m³) pour choisir la force des vérins.

---

## Aide-mémoire des raccourcis

| Raccourci | Action |
|---|---|
| `G` / `R` | Outil Déplacer / Pivoter |
| `J` | Joindre deux arêtes (puis Charnière) |
| `P` | Profil d'arête : quart de rond, chanfrein 45°, feuillure |
| `T` | Percer un trou rond ou carré |
| `U` | Rainurer |
| `A` | Assembler : tourillons ou lamellos |
| `Échap` | Terminer l'outil en cours, sinon désélectionner |
| Flèches | Ajuster la position de 1 mm (Maj : 10 mm, Alt : 0,1 mm) |
| Page↑ / Page↓ | Ajuster sur le troisième axe |
| Alt+clic | Sélectionner une seule planche d'un groupe lié |
| Maj+clic | Ajouter ou retirer de la sélection |
| Ctrl+L / Ctrl+Maj+L | Lier / délier la sélection |
| Ctrl+D | Dupliquer |
| Ctrl+Z / Ctrl+Y | Annuler / Rétablir |
| Ctrl+S | Enregistrer |
| `F` | Cadrer tout |
| `?` ou F1 | Aide |

---

<sub>Les captures de ce guide sont produites automatiquement par `node scripts/capture-howto.mjs`, qui rejoue tout le scénario dans l'application et vérifie chaque étape. Relancez ce script après une évolution de l'interface pour les mettre à jour.</sub>
