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

## 3. Audit Complet & Correctifs Déployés (19 Décembre 2026)
- **Sécurité, SQL & Moteur Temps Réel (`index.js`, `config/*`, `utils/*`, `routes/*`) :**
  - `index.js` : Allègement de `/api/health` (`SELECT 1`), purge automatique de `_lastPresencePing` au-delà de 5 000 entrées, nettoyage des imports inutilisés.
  - `config/links.js` & `config/db.js` : Correction de `githubCommitApiUrl` (`https://github.com`), ajout des migrations `mines.rang_entreprise` et `active_rentals.gabarit`.
  - `utils/gameEngine.js`, `utils/botPlayersEngine.js`, `utils/worldSeasonEngine.js` : Correction de `const cfg = getGameConfig();` dans `forcerFactureHebdomadaire()`, retrait effectif des slots de baux terminés chez le locataire, alignement des 5 clés R&D des Robots IA (`rendement_lavage`, `economie_carburant`, `economie_eau`, `longevite_engins`, `forage_profond`) et purge de `parcel_leases` + `research_levels` au lancement d'un Nouveau Monde.
  - `routes/equipmentRoutes.js` & `routes/gameRoutes.js` : Déblocage des parcelles louées (`index >= 12`) sur `/assign-sector` et `/set-sector-speed`, blocage d'affectation des engins non `ACTIF`, garde de trésorerie sur `/event-choice`.
  - `routes/consortiumRoutes.js` & `routes/adminRoutes.js` : Invalidation immédiate des sessions PostgreSQL (`user_sessions`) lors d'un bannissement et restitution au dépôt des engins déployés en mégaprojet lors de la dissolution/suppression d'un Consortium.
- **Interface 100 % BDD, Frontend & SEO (`routes/authRoutes.js`, `public/*`) :**
  - `routes/authRoutes.js` & `public/regles.html` : Ajout de `GET /api/auth/public-config` et injection dynamique des variables `game_settings` (`data-cfg`) sur toute la page Règles & Guide (quota VIP 10 fosses, délais, taxes, seuils).
  - `public/js/version.js`, `public/js/main.js`, `public/js/consortium.js`, `public/index.html`, `public/robots.txt` : Affichage de la version sur toutes les pages (`#app-version` + `.app-version`), vérification temps réel `vipUntil` sur le variateur VIP, échappement XSS sur les descriptions de Consortiums, harmonisation des libellés d'en-tête (`📖 Règles & Guide`, `💬 Tchat Joueurs`) et alignement de `public/robots.txt` sur `/sitemap.xml`.

## 3B. Évolutions & Équilibrage Déployés (19–20 Décembre 2026)
- **Échelle Universelle & Pied de Page (`public/js/main.js`, `public/css/style.css`, `public/js/research.js`, `public/js/hr.js`) :**
  - Formatage compact universel (`formaterNombreCompact` / `htmlNombreCompact` : `k, M, Md, Bn, Qa, Qi`) pour les grands nombres et refonte du pied de page Noir & Or.
- **Évolution par Niveau — R&D & Trombinoscope RH (`config/db.js`, `utils/researchEngine.js`, `routes/researchRoutes.js`, `routes/hrRoutes.js`, `utils/gameEngine.js`) :**
  - Déblocage de `+5` rangs R&D par niveau de PDG (`niveauxRdParNiveauJoueur = 5`) et promotion des 6 Directeurs du Trombinoscope jusqu'au niveau du PDG (`rangCadreParNiveauJoueur = 1`, `multCoutPromotionCadre = 2.0`).
- **Passage de Niveau & Croissance Géométrique (`config/db.js`, `routes/gameRoutes.js`, `routes/equipmentRoutes.js`) :**
  - Seuil de passage de niveau abaissé à `1 000 000 €` (`seuilPrestigePatrimoine = 1000000`, multiplicateur `2.5` par palier).
  - Règles strictes au changement de niveau : blocage si forage/réhabilitation/bail en cours, malus de notoriété (`malusNotorieteParcelleNonRehab = 15 pts`) pour **chaque** parcelle non réhabilitée (Parcelle A incluse), remise à neuf des 12 parcelles vierges approfondies (`+100 m`), rapatriement au dépôt et mise à niveau uniquement sur les engins non loués/non en vente (`statut IN ('ACTIF', 'INACTIF', 'EN_PANNE', 'EN_REPARATION')`).
  - Croissance géométrique par niveau : `multTonnageEnginParNiveau = 2.0` (`2.0 ^ (niv - 1)`) et `multReserveParNiveau = 2.5` (`2.5 ^ (niv - 1)`).
  - Correctif ouverture de fosse sur Secteur A après réhabilitation et alignement du cadre vert + badge orpailleurs sur le secteur affecté (`Number(p.id) === Number(etat.parcelleActive)`).
- **Administration & Suivi Quota Render (`routes/adminRoutes.js`, `public/admin/logs.html`) :**
  - Ajout du comparateur **Quota Render 750 h/mois UTC vs Temps Restant du Mois** dans **Admin → Logs** avec étalonnage manuel (`POST /api/admin/render-quota/calibrate`).
  - Règle Cron : toujours pointer les tâches de réveil externe sur `/api/health` (et jamais `/api/version`).

---

## 4. Prochain Chantier Prioritaire : Blocage de Piste en Cas de Panne (`EN_PANNE`)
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

## 5. Autres Points de Suivi & Améliorations Continues
- **Google Search Console :** Fichier `google57a78104a9cd284b.html` en place à la racine de `public/` ; soumettre `/sitemap.xml` dans Search Console.
- **Passage Stripe en production :** Remplacer `sk_test_...` par `sk_live_...` et `whsec_...` sur Render dès réception du numéro SIRET.
