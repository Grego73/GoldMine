# 📋 FICHIER MÉMOIRE DU PROJET — GOLD MINE

## 1. Informations générales & Hébergement
- **Nom du projet :** Gold Mine (`gold-mine`)
- **URL de production :** `https://onrender.com`
- **Dépôt GitHub :** compte `Grego73`, dépôt `Gold-Mine` (branche `main`)
- **Hébergement :** Render (Node.js + PostgreSQL) + tâches planifiées Cron (`routes/cronRoutes.js`)
- **Environnement local :** Windows (`C:\Users\gre\Gold Mine`)
- **Point d'entrée serveur :** `server.js`

---

## 2. Variables d'environnement (.env / Render)
- `DATABASE_URL` : Chaîne de connexion PostgreSQL (SSL avec `rejectUnauthorized: false` sur Render/Neon).
- `SESSION_SECRET` : Clé secrète de session Express (`express-session`).
- `STRIPE_SECRET_KEY` : Clé API secrète Stripe (`sk_test_...` / `sk_live_...`).
- `STRIPE_WEBHOOK_SECRET` : Secret de signature Webhook Stripe (`whsec_...`) sur `https://onrender.com`.
- `CRON_SECRET` : Clé de sécurité pour les appels cron-job externes.
- `BREVO_API_KEY` / SMTP : Envoi des codes de validation e-mail et réinitialisation de mot de passe.
- `TCHATGC_URL` & `TCHATGC_SSO_SECRET` : Optionnels (passerelle SSO conservée en réserve, remplacée en jeu par le tchat natif).

---

## 3. Arborescence & Modules Principaux
```text
Gold Mine/
├── server.js                      # Point d'entrée Express, middleware maintenance auto-reprise, montage /api/*
├── config/
│   ├── db.js                      # Schéma PostgreSQL complet (22 blocs tables/colonnes + seeds forum)
│   ├── gameConfig.js              # Chargement/cache des variables game_settings
│   ├── links.js                   # Centralisation des URLs
│   └── version.js                 # Version courante de l'application
├── routes/
│   ├── authRoutes.js              # Inscription, validation e-mail, login, reset MDP, sync TchatGC
│   ├── gameRoutes.js              # État mine, orpaillage, carottage multi-foreuses, prestige, ventes
│   ├── equipmentRoutes.js         # Flotte, boutique neuf (achat groupé VIP), concessionnaires (lot VIP), brocante, location, variateur secteur & équilibrage surplus VIP
│   ├── hrRoutes.js                # Effectifs terrain (détail affectés vs inactifs, recrutement/licenciement groupé VIP) & 6 cadres
│   ├── bankRoutes.js              # Emprunts (plafond 33%) & épargne bloquée
│   ├── consortiumRoutes.js        # Alliances, trésorerie commune, mégaprojets coopératifs
│   ├── researchRoutes.js          # Laboratoire R&D (5 technologies jusqu'au niveau 5)
│   ├── vipRoutes.js               # Stripe Checkout + verify-session + webhook + boutique jetons VIP
│   ├── forumRoutes.js             # Forum communautaire (Guides, Aide, Bugs, Suggestions, épinglage, verrouillage, résolution)
│   ├── chatRoutes.js              # Tchat natif (Général, Alliance Consortium, Messages Privés + modération)
│   ├── cronRoutes.js              # Exécution crons (hourly, market-4h, daily, weekly, all) + logs dans admin_logs
│   └── adminRoutes.js             # Administration, config BDD, logs (LIMIT 200), gestion joueurs/engins
├── utils/
│   └── gameEngine.js              # Moteur économique, production 7 maillons, horloge serveur, clôture marché 4h
└── public/
    ├── game.html                  # Interface principale (header sticky 2 lignes Noir & Or, 4 pôles déroulants)
    ├── css/style.css              # Thème sombre & or
    ├── js/
    │   ├── main.js                # Navigation pôles/menus, cadastre 12 parcelles, chantier secteur, cases à cocher VIP
    │   ├── equipment.js           # Gestion flotte (cases à cocher VIP + actions groupées), boutique, concessions, brocante, locations
    │   ├── hr.js                  # RH (détail en poste vs inactifs + quantité VIP pré-remplie)
    │   ├── bank.js                # Banques & épargne
    │   ├── consortium.js          # Consortiums & mégaprojets
    │   ├── research.js            # Laboratoire R&D
    │   ├── vip.js                 # Espace VIP, packs Stripe & vérification retour session_id
    │   ├── forum.js               # Interface Forum & Entraide
    │   └── chat.js                # Interface Tchat Natif (Général, Alliance, MP)
    └── admin/
        ├── index.html             # Dashboard Admin
        └── logs.html              # Logs organisés en 4 sous-menus (Cron-Jobs, Ventes, Joueurs, Admin)
```

---

## 4. Fonctionnalités Récentes Implémentées (Session Décembre 2026)
1. **Avantages Ergonomiques Exclusifs VIP (`vipActif`) :**
   - **Chantier Secteur (`main.js`) :** Cases à cocher individuelles + "Tout cocher" + barre d'actions groupées VIP (**Déplacer la sélection** vers secteur/dépôt, **Régler cadence `%`**) + bouton **🅿️ Équilibrer Surplus** (`mode: 'BALANCE_SURPLUS'` dans `equipmentRoutes.js`) qui renvoie automatiquement les engins excédentaires au dépôt (les plus usés en priorité) et synchronise les 7 maillons.
   - **Ma Flotte (`equipment.js`) :** Cases à cocher VIP + barre d'actions groupées (**Affecter/Déplacer**, **Réviser**, **Réparer les pannes**, **Vendre en lot**).
   - **Boutique Neuf & Concessionnaires (`equipmentRoutes.js` / `equipment.js`) :** Champ quantité (`1` à `50` engins neufs avec calcul du total en direct, `1` à `20` pièces détachées).
   - **RH & Direction (`hrRoutes.js` / `hr.js`) :** Champ quantité (`1` à `100`) pré-rempli avec le manque exact pour recruter/licencier en lot.
2. **RH Détaillées (`hrRoutes.js` / `hr.js`) :**
   - Affichage précis sur chaque carte de poste entre **🟢 En poste / affectés** (chantier vs dépôt pour conducteurs, machines fixes vs atelier pour mécanos) et **💤 Sans affectation / inactifs** (avec coût journalier inutile).
3. **Affectation Libre & Carottage Multi-Foreuses (`gameRoutes.js`, `equipmentRoutes.js`, `main.js`) :**
   - Possibilité d'affecter ou retirer du matériel sur **n'importe quel secteur** à tout moment (vierge, en carottage, fermé, en exploitation ou en réhabilitation).
   - Clic sur une parcelle vierge sélectionne la parcelle et ouvre le panneau chantier dédié au carottage (masquant pureté et réserve réelles avant la fin du sondage, sans `t/h` pour les foreuses).
   - **Multi-foreuses :** Affecter plusieurs foreuses compatibles (propriété ou location, détection automatique du gabarit) sur un secteur divise la durée du carottage, avec recalcul dynamique du temps restant si une foreuse est ajoutée ou retirée en cours de forage.
4. **Refonte Navigation & Interface (`game.html`, `main.js`) :**
   - Barre supérieure compacte en 2 niveaux Noir & Or avec **4 pôles déroulants au clic** (**⛏️ Ma Mine**, **🏗️ Exploitation**, **💰 Finance & Or**, **🌍 Réseau & Monde**) et fermeture automatique.
5. **Stripe VIP (`vipRoutes.js`, `vip.js`) :**
   - Paiement via Stripe Checkout + double validation sécurisée : Webhook `POST /api/vip/webhook` (`whsec_...`) ET vérification directe au retour `POST /api/vip/verify-session` (`session_id={CHECKOUT_SESSION_ID}`), anti-doublon via `ON CONFLICT (stripe_session_id) DO NOTHING`.
6. **Administration & Logs Cron-Job (`cronRoutes.js`, `adminRoutes.js`, `public/admin/logs.html`) :**
   - Enregistrement automatique de chaque exécution cron (`CRON_OK` / `CRON_ERR`, mode, durée en `ms`, résumé) dans `admin_logs`.
   - Page `public/admin/logs.html` réorganisée en 4 sous-menus (**⏱️ Logs Cron-Jobs**, **💰 Ventes & Bourse**, **📜 Activité Joueurs**, **🔒 Actions Admin**).
7. **Forum Communautaire & Tchat Natif Intégré (`db.js`, `forumRoutes.js`, `chatRoutes.js`, `forum.js`, `chat.js`) :**
   - **Forum (`🏛️ Forum & Entraide`) :** Rubriques Guides, Aide, Bugs, Suggestions ; 3 guides officiels épinglés et verrouillés au démarrage ; boutons Admin **📌 Épingler**, **🔒 Verrouiller / 🔓 Déverrouiller**, **✅ Résolu**, **🗑️ Supprimer**.
   - **Tchat Natif (`💬 Tchat Joueurs`) :** 3 salons intégrés sans iframe (**🌍 Général**, **🤝 Alliance Consortium**, **✉️ Messages Privés** avec compteur non-lus et badge `[TAG]` / `👑 VIP`).

---

## 5. Chantiers en Attente / Suite Prévue
- **Blocage de piste en cas de panne (`EN_PANNE`) :**
  - Bloquer la production d'un secteur lorsqu'un engin tombe en panne sur la piste tant qu'il n'est pas dégagé.
  - Ajouter le choix du mode de dégagement lors de la mise en réparation : **Grue** (durée standard) vs **Remorquage au treuil** (plus lent via `multDureeRemorquageTreuil` dans `game_settings`).
- **TchatGC (projet annexe `https://onrender.com`) :**
  - Correctif appliqué dans `utils/push.js` (`const admin = rawAdmin.default || rawAdmin;` + `replace(/\\n/g, '\n')` sur `private_key`) pour l'initialisation Firebase Admin v14 FCM Android.

---

## 6. Règles Techniques à Respecter
- **Toujours procéder un fichier à la fois** avec de petits blocs ciblés (Remplacer / Par) sans réécrire de fichiers entiers inutilement.
- **Tableau & sélecteurs :** Utiliser `.at(0)` / `.item(0)` plutôt que l'indexation directe `[0]`.
- **Deploiement :** Toujours penser à `git add <fichiers>` avant `git commit` et `git push origin main`.
