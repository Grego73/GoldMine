# FICHIER MÉMOIRE — PROJET GOLD MINE (V2.1)

## 1. Architecture Technique & Stack
- **Backend** : Node.js / Express 5 (`server.js`), PostgreSQL (`pg` via `config/db.js`), sessions `express-session`.
- **Paiements** : Stripe Checkout + Webhook (`POST /api/vip/webhook` monté en `express.raw` avant `express.json()`).
- **Frontend** : HTML5 / CSS3 / Semantic UI + JS modulaire (`/js/main.js`, `/js/equipment.js`, `/js/bank.js`, `/js/consortium.js`, `/js/research.js`, `/js/vip.js`, `/js/version.js`).
- **Configuration** : **100 % pilotée par PostgreSQL** (`game_settings` chargé en mémoire via `config/gameConfig.js`). Aucun chiffre magique en dur.

---

## 2. Règles Strictes de Développement
1. **Un seul fichier à la fois** : attendre systématiquement le `ok` de validation avant de passer au fichier suivant.
2. **Petits blocs exacts uniquement** : fournir uniquement le bloc modifié avec 2 lignes avant et 2 lignes après.
3. **100 % BDD stricte** : toute nouvelle constante ou variable d'équilibrage doit être déclarée dans `game_settings` (`config/db.js`).
4. **Syntaxe JS imposée** : utiliser `.at(0)` / `.at(-1)` et `new Array(...)` sans crochets avec index numériques.
5. **Git** : fournir systématiquement les commandes `git add`, `git commit`, `git push origin main` à la fin de chaque étape.

---

## 3. Fonctionnalités Implémentées & État Actuel

### A. Espace VIP & Boutique Stripe (`config/db.js`, `routes/vipRoutes.js`, `public/js/vip.js`, `public/admin/index.html`)
- **Colonnes `mines`** : `vip_tokens` (`INTEGER`), `vip_until` (`TIMESTAMP`), `vip_turbo_until` (`TIMESTAMP`).
- **Table `vip_transactions`** : historique complet avec contrainte `UNIQUE` sur `stripe_session_id`.
- **Avantages Pass VIP (30j)** :
  - `+2` concessions ouvertes simultanément (`vipBonusConcessions`, soit 7 au lieu de 5).
  - `+20%` de vitesse de carottage (`vipBonusVitesseForagePct`).
  - `+10%` de rendement d'or extrait (`vipBonusOrPct`).
  - `-15%` d'usure mécanique (`vipReductionUsurePct`).
  - `-5%` sur les frais de carburant et d'eau (`vipReductionConsoPct`).
  - Badge `👑 VIP` dans le classement mondial et dans le bandeau supérieur avec décompte en direct.
  - **Variateur Rotatif Global VIP (`POST /api/equipment/set-sector-speed`)** : potentiomètre rotatif + saisie directe `%` + bouton `⚖️ Auto-Synchro` pour aligner toute la chaîne d'une fosse.
- **Consommables Boutique VIP (en Jetons VIP)** :
  - `TURBO_24H` : `+20%` production d'or pendant 24h (`vipBonusTurboPct`).
  - `REVISION_EXPRESS` : retire `-25%` d'usure sur toute la flotte active (`vipReductionUsureExpressPct`).
  - `PACK_PIECES` : `+5` pièces de chaque gabarit (`Petit`, `Moyen`, `Géant`) sur les 10 familles.
  - `CAISSE_URGENCE` : apport immédiat de `vipMontantCaisseUrgenceBase × niveau` (`25 000 € × niveau`).
- **Obtention des Jetons VIP** :
  - 3 packs **Stripe Checkout** (`4.99 €`, `9.99 €`, `24.99 €`).
  - Conversion en jeu : `50 g` d'or pur = `1 Jeton VIP` (`vipGrammesOrParJeton`).
- **Administration (`public/admin/index.html` + `routes/adminRoutes.js`)** :
  - Fiche joueur avec attribution manuelle (`POST /api/admin/vip-grant`) de Jetons VIP, Pass VIP (+jours), Booster Turbo (+heures), Pack Pièces, Révision Express et Caisse d'Urgence.

### B. Ergonomie, Bourse, Prospection & Matériel
- **Menu & Favicon** :
  - Favicon SVG Gold Mine injecté automatiquement sur toutes les pages via `public/js/version.js`.
  - Barre supérieure refondue (`public/game.html`) avec badge statut VIP & temps restant, bouton `👑 Boutique VIP (X 🪙)` et séparation visuelle Exploitation / Économie.
- **Bourse & Acheteurs (`public/js/main.js`, `utils/gameEngine.js`, `routes/adminRoutes.js`)** :
  - Axe horizontal des graphiques corrigé sur les créneaux exacts de `4h`.
  - Affichage du taux `%` du Promoteur Express directement sur sa courbe.
  - Distinction visuelle des sous-menus (`Vente / Courbe / Historique`).
  - Suppression automatique des doublons clients dans `market_clients`, normalisation automatique des bonus clients (`normaliserBonusClient`) et bouton `📤 Exporter les clients` en Admin.
- **Prospection, Cadastre & Chantier (`public/js/main.js`, `public/game.html`, `routes/gameRoutes.js`)** :
  - Affichage de la date et de l'heure exactes de fin (`📅 Fin : Aujourd'hui HH:MM` / `JJ/MM à HH:MM`) sur toutes les tuiles du cadastre (Forage, Décapage, Extraction, Réhabilitation) et dans le titre du chantier.
  - Tiroirs accordéon repliables vers le bas pour les **Engins affectés** et les **Engins disponibles au dépôt** (normalisation `COALESCE(parcelle_index, -1)`).
- **Matériel & Foreuses (`public/js/equipment.js`, `routes/equipmentRoutes.js`)** :
  - Détection des foreuses mobilisées sur les carottages en cours : affichage `🛢️ En forage (Secteur X)` dans l'onglet Matériel et blocage côté serveur (`verifierForeuseDisponiblePourRetrait`) de la vente ou mise en location pendant un carottage.

---

## 4. Point de Reprise (Prochaine Étape)
- **Chantier V2.0 en attente** : Blocage de piste en cas de panne (`EN_PANNE`) sur un secteur + choix du mode de dégagement (`Grue` vs `Remorquage au treuil` avec multiplicateur de durée `multDureeRemorquageTreuil` dans `game_settings`).
