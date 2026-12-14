# 🚀 MÉMOIRE 4/4 : ÉTAT D'AVANCEMENT & POINT DE REPRISE — GOLD MINE (V2.2)

## 1. Dernières Livrables Déployés en Production (14 Décembre 2026)
- **Navigation & Interface (`public/game.html`, `public/js/main.js`, `public/index.html`) :**
  - Barre supérieure Noir & Or optimisée : `💬 Tchat Joueurs` et `📖 Règles & Guide` sur la ligne du bas ; `🛡️ Administration` et `🚪 Déconnexion` en accès direct en haut.
  - Bandeau d'avertissement **Phase de Test / Bêta** (remise à zéro possible) sur l'accueil et en jeu.
  - SEO Google & moteurs de recherche (`<meta description>`, Open Graph, JSON-LD `VideoGame`, routes dynamiques `/robots.txt` et `/sitemap.xml` dans `index.js`).
- **Tchat Natif, Présence Réelle & Profils PDG (`config/db.js`, `index.js`, `routes/authRoutes.js`, `routes/chatRoutes.js`, `public/js/chat.js`) :**
  - Sessions persistantes en PostgreSQL (`connect-pg-simple` sur `user_sessions`) pour éviter toute déconnexion lors des redéploiements Render.
  - Présence en direct fiable via `users.last_active_at` (mise à jour toutes les 20s par requête authentifiée, remise à `NULL` à la déconnexion, fenêtre `3 minutes`).
  - Compteur cliquable `🟢 X connecté(s)` en bas de page ouvrant la liste des PDG en ligne, avec fiche profil consultable uniquement si renseignée (`✏️ Mon profil PDG`) et envoi de MP direct.
  - Alertes temps réel (badge rouge sur `💬 Tchat Joueurs` + notification toast) à la réception d'un MP ou d'un message d'Alliance `[TAG]`.
- **Sécurité Économique, Réhabilitation & Administration (`routes/gameRoutes.js`, `routes/adminRoutes.js`, `routes/vipRoutes.js`, `public/admin/index.html`, `public/js/vip.js`) :**
  - Plancher de vente d'or entre PDG verrouillé à `-30 %` maximum (`remiseMaxVenteOrPct = 0.30`).
  - Détection des multi-comptes par adresse IP partagée (`register_ip`, `last_ip`) en Administration.
  - Clôture automatique des locations expirées (`jours_restants <= 0`) et réhabilitation écologique fluide sans blocage par les foreuses/grues.
  - Heure exacte de clôture + compte à rebours en direct sur `🤝 Clients Internationaux`.
  - Historique complet des transactions VIP en Admin (`/api/admin/vip-transactions`) + affichage automatique de la carte de test Visa `4242 4242 4242 4242` lorsque `STRIPE_SECRET_KEY` est en mode `sk_test_`.

---

## 2. Correctifs d'Audit & Nouveautés Déployés le 14 Décembre 2026 (Soir)
- **Correctifs d'audit appliqués :**
  - `routes/vipRoutes.js` & `routes/adminRoutes.js` : Correction du séparateur du stock de pièces détachées (`${fam}:${gab}` au lieu de `${fam}|${gab}`) + restriction `requireStrictAdmin` sur les routes critiques Admin.
  - `public/js/chat.js` : Affichage du bouton de suppression `🗑️` dans le tchat pour les Admins et Modérateurs.
  - `public/js/equipment.js` & `public/game.html` : Grille responsive `auto-fit` pour les filtres de catégories Matériel, alignement mobile des sous-onglets et badge `Mission 1 / 10`.
  - `utils/worldSeasonEngine.js` : Nettoyage complet de `gold_market_listings`, `consortium_project_boosts` et `consortium_projects` lors du lancement d'un Nouveau Monde.
  - `routes/gameRoutes.js`, `public/game.html` & `public/js/main.js` : Plancher de remise `-30 %` (`remiseMaxVenteOrPct`) verrouillé sur `/sell-client`, + refonte de l'onglet **🏆 Classement & Panthéon** en **4 sous-onglets triables par colonne (`↕`) avec recherche** (`Général & Fortune`, `Exploitation & R&D`, `Consortiums`, `Saison & Panthéon`).
  - `routes/vipRoutes.js` & `public/js/vip.js` : Affichage automatique de la carte de test officielle Stripe (`4242 4242 4242 4242`) dès que `STRIPE_SECRET_KEY` commence par `sk_test_`.
  - `routes/forumRoutes.js` & `public/js/forum.js` : Nouvelle rubrique **🚀 Mises à jour (GitHub)** synchronisant automatiquement chaque commit GitHub (`LINKS.githubCommitApiUrl`) en sujet officiel épinglé, + correction des droits `isStaff`.
  - `public/game.html` : Déplacement du bandeau **Carrière (10 missions) & Contrats Quotidiens** à l'intérieur de l'onglet **⛏️ Ma Mine (`#tab-mine`)** pour alléger tous les autres onglets.

## 3. Prochain Chantier Prioritaire : Blocage de Piste en Cas de Panne (`EN_PANNE`)
- **Objectif Gameplay (Réalisme Logistique progressif) :**
  - À partir du palier défini par **`niveauMinBlocagePistePanne`** dans `game_settings` (ex. **Niveau 3, 4 ou 5** — les niveaux inférieurs restent protégés pour l'apprentissage), lorsqu'un engin roulant (`Excavation`, `Transport`, `Chargement`, `Décapage`) tombe en panne (`statut = 'EN_PANNE'`) sur un secteur (`parcelle_index >= 0`), il obstrue la piste du chantier et **bloque la production/décapage/remblai de ce secteur** tant qu'il n'est pas évacué vers l'atelier.
- **Dégagement au choix lors de la mise en réparation (`routes/equipmentRoutes.js`, `public/js/equipment.js`, `public/js/main.js`) :**
  - **Option A — Dégagement par Grue (`Levage`) :** Dépannage standard mobilisant une grue libre du gabarit adapté avec ses 2 conducteurs (`dureeReparationPetitH`, `MoyenH`, `GeantH`).
  - **Option B — Remorquage de fortune au treuil :** Si le PDG n'a pas de grue libre adaptée, possibilité de dégager l'engin en mobilisant un autre engin roulant disponible sur la mine, avec une durée multipliée par **`multDureeRemorquageTreuil`** (ex. `2.5`).
- **Fichiers concernés (à modifier un par un) :**
  1. `config/db.js` : Ajouter `niveauMinBlocagePistePanne` (ex. `3`) et `multDureeRemorquageTreuil` (`2.5`) dans `game_settings` (`ON CONFLICT (key) DO NOTHING`).
  2. `utils/gameEngine.js` : Si `mine.niveau >= cfg.niveauMinBlocagePistePanne`, détecter la présence d'un engin `EN_PANNE` sur la piste d'un secteur et suspendre l'avancement du secteur tant qu'il n'est pas dégagé.
  3. `routes/equipmentRoutes.js` : Accepter le mode de dégagement (`GRUE` vs `TREUIL`) dans la route `/fix-breakdown`.
  4. `public/js/main.js` & `public/js/equipment.js` : Afficher l'alerte visuelle **🚧 Piste obstruée par une panne** sur le secteur (dès le niveau requis) et proposer le choix **🏗️ Dégager avec Grue** ou **⛓️ Remorquer au treuil**.

---

## 3. Autres Points de Suivi & Améliorations Continues
- **Audit complet du code :** Vérifier la sécurité des routes, transactions SQL (`BEGIN` / `COMMIT` / `ROLLBACK`), cohérence temps réel et UX mobile/desktop.
- **Google Search Console :** Ajouter la balise `<meta name="google-site-verification" ...>` dans `public/index.html` dès validation de propriété et soumettre `/sitemap.xml`.
- **Passage Stripe en production :** Remplacer `sk_test_...` par `sk_live_...` et `whsec_...` sur Render dès réception du numéro SIRET.
