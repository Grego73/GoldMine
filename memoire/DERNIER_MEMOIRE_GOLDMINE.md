# 🧠 FICHIER MÉMOIRE — PROJET GOLD MINE (À JOUR)

## 1. Informations Générales & Déploiement
- **Nom du jeu :** Gold Mine (Simulation & Gestion Minière à Ciel Ouvert)
- **URL Production :** https://onrender.com
- **Stack technique :** Node.js / Express + PostgreSQL (`pg`) + Frontend HTML / Vanilla JS / CSS (`public/`)
- **Point d'entrée serveur :** `server.js`

---

## 2. Règles Strictes de Collaboration (OBLIGATOIRES)
1. **Un seul fichier à la fois :** Ne jamais proposer de modifier plusieurs fichiers dans le même message. Attendre la validation (`ok`) de l'utilisateur avant de passer au fichier suivant.
2. **Petits blocs exacts uniquement :** Ne jamais réécrire tout un fichier. Donner uniquement le bloc à remplacer avec **2 lignes de contexte avant et 2 lignes après** pour faciliter le copier-coller.
3. **Zéro valeur en dur :** Toutes les variables d'équilibrage (prix, durées, taux, profondeurs, bonus, commissions) doivent être lues depuis la table PostgreSQL `game_settings` via `getGameConfig()` (avec uniquement un fallback de sécurité).
4. **Conventions syntaxiques :**
   - Utiliser `.at(0)` ou `.at(-1)` au lieu de `[0]` pour l'accès aux tableaux.
   - Utiliser `new Array(...)` au lieu des crochets vides si nécessaire.
5. **Commandes Git :** Toujours fournir en fin d'étape les 3 lignes Git (`git add .`, `git commit -m "..."`, `git push origin main`).
6. **Rythme :** Avancer étape par étape, valider chaque changement en jeu avant d'enchaîner sur un autre sujet.

---

## 3. Architecture des Fichiers Principaux
- `server.js` : Serveur Express, sessions, verrou de maintenance auto-réparateur, montage des routes `/api/auth`, `/api/admin`, `/api/game`, `/api/equipment`, `/api/hr`, `/api/bank`, `/api/consortium`, `/api/research`, `/api/cron`, `/api/health`.
- `config/db.js` : Initialisation PostgreSQL (`initDB()`), 19 tables dont `users`, `mines`, `game_settings`, `market_state`, `market_clients`, `clients_catalog`, `market_sell_orders`, `gold_market_listings`, `player_fleet`, `active_rentals`, `market_auctions`, `player_loans`, `player_savings`, `consortiums`, `consortium_members`, `player_logs`, `admin_logs`.
- `config/gameConfig.js` : Charge `game_settings` en mémoire (`loadGameConfig()`, `getGameConfig()`) + calcul des profondeurs de secteurs (`calculerProfondeurSecteur()`).
- `utils/gameEngine.js` :
  - `synchroniserHorlogeServeur()` : Verrou de promesse unique (`_syncPromiseEnCours`), résout les enchères/annonces expirées, termine les réparations en atelier, calcule l'extraction continue chaque minute (`msPas = 60 * 1000`), l'usure, le carburant, l'eau, les pannes, le décapage et la réhabilitation. **Ne régénère jamais les clients lors d'une offre joueur.**
  - `forcerClotureMarche4h()` : Résout au prorata le carnet d'ordres (`market_sell_orders`), renouvelle les acheteurs internationaux, actualise les 3 cours (`cours_or`, `cours_carburant`, `cours_eau`) et le taux du Promoteur Express (`70%` à `95%`), et enregistre l'historique 24 points.
  - `executerCronHoraire()` : Exécute `synchroniserHorlogeServeur()` et retourne la trace JSON.
  - `forcerCycleQuotidien()` : Rapports quotidiens PDG, échéances d'emprunts bancaires et épargnes bloquées.
  - `forcerFactureHebdomadaire()` : Ajoute +7 jours, édite `facture_en_attente` depuis `frais_semaine_accumules` et remet à zéro le cumul semaine.
- `routes/cronRoutes.js` : Endpoint unique `GET /api/cron?mode=hourly|market-4h|daily|weekly|all` (optimisé : n'exécute `initDB()` que si `getGameConfig()` est vide au démarrage).
- `routes/gameRoutes.js` : État du jeu (`/state`), actions mine (`/action`), vente clients (`/sell-client`), vente immédiate Promoteur Express (`/sell-promoter`), marché de l'or entre PDG (`/gold-market`, `/gold-market/list`, `/gold-market/buy-or-bid`), historiques paginés par 30 (`/sales-logs?type=CLIENTS|PDG|PROMOTEUR&page=1`).
- `routes/adminRoutes.js` : Gestion PDG (recherche, fiche inspecteur, rôles, RAZ, suppression avec nettoyage consortiums), variables `game_settings`, catalogues, et bouton `POST /api/admin/force-market-tick`.
- `public/game.html` & `public/js/main.js` :
  - Barre de navigation sur **2 lignes** sans défilement.
  - **Prospection :** Clic sur tuile vierge = sondage ; clic sur tuile ouverte = ouvre le panneau chantier matériel ; déplacement des orpailleurs uniquement depuis le QG.
  - **📈 Bourse & Cours :** 3 graphiques pleine largeur empilés sur 3 lignes (Or, Carburant, Eau).
  - **🤝 Acheteurs & Ventes :** Concurrence & Étude de marché en haut + **3 sous-onglets** :
    1. `🤝 Clients Internationaux (4h)` → divisé en **3 sous-pages** (`Les Clients`, `Offres en cours`, `Historique` 30/page).
    2. `🪙 Vente entre PDG` → divisé en **3 sous-pages** (`Mes ventes` avec prix au gramme pré-rempli, `Les ventes`, `Historique` 30/page).
    3. `🏛️ Promoteur Express` → divisé en **3 sous-pages** (`Vente` 70–95% immédiate, `Courbe`, `Historique` 30/page).
- `public/admin/index.html` : Panneau Admin avec recherche PDG + bouton `⚡ Forcer la Clôture 4h & Ventes` et affichage des logs d'exécution.

---

## 4. Tâches Cron Planifiées (cron-job.org — Fuseau `Europe/Paris`)
1. **Réveil Render (`58 3,7,11,15,19,23 * * *`) :** `https://goldmine-m1nl.onrender.com/api/version` (réveille le serveur 2 min avant les clôtures)
2. **Horaire (`1 * * * *`) :** `https://goldmine-m1nl.onrender.com/api/cron?mode=hourly`
3. **Marché 4h (`1 0,4,8,12,16,20 * * *`) :** `https://goldmine-m1nl.onrender.com/api/cron?mode=market-4h`
4. **Quotidien (`5 0 * * *`) :** `https://goldmine-m1nl.onrender.com/api/cron?mode=daily`
5. **Facture Hebdomadaire (`10 0 * * 0`, Dimanche 00h10) :** `https://goldmine-m1nl.onrender.com/api/cron?mode=weekly`

---

## 5. Prochaines Évolutions Prévues (Backlog)
- **Blocage de piste en cas de panne :** Lorsqu'un engin roulant tombe en panne sur un secteur, il bloque la piste du secteur jusqu'à ce qu'il soit dégagé vers l'atelier au choix via une **grue de levage** ou un **treuil**.
