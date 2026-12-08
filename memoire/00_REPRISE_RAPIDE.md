# ⚡ PASSATION RAPIDE — GOLD MINE (V1.6.0)

## 1. Contexte & Règles Strictes de Travail
- **Dépôt GitHub :** `Grego73/GoldMine` (branche `main`) • Stack : Node.js / Express / PostgreSQL / Vanilla JS + Semantic UI.
- **100 % BDD stricte :** Aucune constante de gameplay en dur dans le code ; tout passe par `game_settings`, `equipment_catalog` ou `clients_catalog`.
- **Règle d'édition :** Travailler **1 seul fichier à la fois**, donner uniquement les **petits blocs exacts à modifier** (avec 2 lignes avant/après) et fournir les **commandes Git** à la fin.

## 2. État Actuel du Projet (V1.6.0 — Tout est en ligne sur `main`)
- **16 tables PostgreSQL** (`config/db.js`), **98 variables** (`game_settings`), **30 engins** (`10` familles × `3` gabarits), **10 clients**.
- **Mécaniques actives :**
  - Orpaillage artisanal (`0–10` mineurs) + Détecteurs d'or (`Niv. 0 à 3` : `+25%`, `+60%`, `+100%`).
  - Forage chronométré (`10–60 m`), `1` foreuse libre + `2` conducteurs par carottage simultané.
  - Ouverture de fosse (`30%`, max `5` actives), **Refus de filon** (délai `24h`), Décapage (`15%` stériles), **Réhabilitation écologique chronométrée** (`15 t/m` remblai, hors quota des `5` fosses).
  - Chaîne 7 étapes synchronisée (`Excavation → Transport → Chargement → Trémie → Convoyeur → Traitement → Lavage`).
  - Atelier de dépannage chronométré (`1h / 2h / 4h`) mobilisant `1` mécanicien + `1` grue adaptée avec ses `2` conducteurs + pièces détachées.
  - RH & Trombinoscope (`6` directeurs + `15%` synergie), Banques (prêts `33%` patrimoine net, épargne `7j/14j`), Bourse Or & Carburant + Carnet d'ordres (4h).
  - **Prestige / Changement de niveau :** seuil `10 000 000 € × multNiveau`, `+100 pts` Prestige (`+0.2%` Or/pt), échelle financière `×1 000` par niveau, notoriété conservée à `25%`.
  - **Admin :** Suppression définitive de compte joueur (`DELETE /api/admin/users/:id`) + Simulateur de temps d'évolution en direct (`/admin/settings.html`).
  - **Documentation :** `public/regles.html`, `memoire/02_BASE_ET_SUIVI.md` et `memoire/03_DONNEES_CATALOGUES.md` à jour en `V1.6.0`.

## 3. Prochaines Étapes à Démarrer (Dans l'ordre)
1. **Corriger la page Admin `⚙️ Variables d'Équilibrage en Temps Réel` (`/admin/settings.html`)** (ergonomie / affichage des variables et du simulateur).
2. **Ajouter la Bourse de l'Eau (`€/m³`) à côté de l'Or et du Carburant :** cours dynamique toutes les 4h dans `market_state` + `game_settings`, graphique en Bourse, et impact sur les coûts de fonctionnement du Lavage.
3. **Module R&D / Laboratoire d'Innovations :** Technologies déblocables (rendement lavage, réduction carburant/eau, détection filons profonds, longévité pièces).
- *(Demander uniquement le premier fichier à modifier avant de coder.)*
