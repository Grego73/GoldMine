# 🏗️ MÉMOIRE 1/4 : RÈGLES STRICTES & ARCHITECTURE — GOLD MINE (V2.2)

## 1. Règles Strictes de Collaboration (OBLIGATOIRES)
1. **Un seul fichier à la fois :** Ne jamais modifier plusieurs fichiers dans le même message. Attendre systématiquement le `ok` explicite de l'utilisateur avant de passer au suivant.
2. **Petits blocs exacts uniquement :** Ne jamais réécrire un fichier de code existant en entier. Donner uniquement le bloc à remplacer avec **2 lignes de contexte avant et 2 lignes après** (`Remplacer : ... -> Par : ...`).
3. **100 % BDD stricte (`game_settings` / `getGameConfig()`) :** Zéro constante métier en dur dans le code. Toute variable d'équilibrage (prix, durées, taux, profondeurs, bonus, commissions) doit être lue depuis PostgreSQL (`game_settings`) ou les catalogues (`equipment_catalog`, `clients_catalog`).
4. **Syntaxe JavaScript imposée :** Utiliser `.at(0)`, `.at(-1)`, `.at(i)` et `new Array(...)` (jamais d'indexation numérique directe entre crochets `[0]`, `[i]`).
5. **Commandes Git systématiques :** Toujours fournir en fin d'étape les commandes exactes (`git add ...`, `git commit -m "..."`, `git push origin main`).

---

## 2. Identité, Stack Technique & Hébergement
- **Nom du projet :** Gold Mine (`gold-mine`) — Jeu de simulation et gestion d'une mine d'or à ciel ouvert en temps réel.
- **Dépôt GitHub :** `Grego73` — branche `main` (déploiement automatique sur **Render.com**).
- **Point d'entrée serveur :** `index.js` (`"main": "index.js"` dans `package.json`).
- **Backend :** Node.js, Express 5 (`^5.3.0`), PostgreSQL (`pg`), sessions persistantes en BDD (`express-session` + `connect-pg-simple` sur table `user_sessions`), `bcrypt`, `stripe` (`^23.3.0`), `dotenv`.
- **Frontend :** HTML5 + Semantic UI + CSS personnalisé (`public/css/style.css`, thème Noir & Or) + Vanilla JS modulaire natif (zéro framework JS lourd).

---

## 3. Variables d'Environnement (`.env` / Render)
- `PORT` : Port HTTP (défaut `3000`, injecté par Render en production).
- `DATABASE_URL` : Chaîne de connexion PostgreSQL (SSL activé en production).
- `SESSION_SECRET` : Clé secrète des cookies de session Express.
- `STRIPE_SECRET_KEY` : Clé API secrète Stripe (`sk_test_...` en phase bêta, `sk_live_...` en production).
- `STRIPE_WEBHOOK_SECRET` : Secret de signature du webhook Stripe (`whsec_...` sur `POST /api/vip/webhook`).
- `CRON_SECRET` : Clé de sécurité pour l'endpoint `/api/cron`.
- `BREVO_API_KEY` / `BREVO_SENDER_EMAIL` : Envoi des e-mails transactionnels (validation et réinitialisation de mot de passe).

---

## 4. Arborescence Complète du Projet
```text
Gold Mine/
├── .env                          # Variables locales (ignoré par Git)
├── .gitignore                    # Exclut node_modules/ et .env
├── package.json                  # Dépendances (express 5, pg, connect-pg-simple, stripe, bcrypt)
├── index.js                      # Point d'entrée Express, webhook raw Stripe, sessions PG, maintenance auto, horloge 60s
│
├── memoire/
│   ├── 01_REGLES_ET_ARCHITECTURE.md # Ce fichier (règles strictes, stack, arborescence, crons)
│   ├── 02_BASE_DE_DONNEES.md        # Schéma PostgreSQL complet & variables game_settings
│   ├── 03_GAMEPLAY_ET_MODULES.md    # Règles de jeu, modules backend & front-end actifs
│   └── 04_POINT_REPRISE.md          # État d'avancement & spécification du prochain chantier (Blocage piste EN_PANNE)
│
├── config/
│   ├── db.js                     # Pool PostgreSQL + initDB() (création/migration tables & seeds)
│   ├── gameConfig.js             # Cache mémoire 100 % piloté par game_settings + calcul profondeur secteurs
│   ├── eventsCatalog.js          # Catalogue des incidents quotidiens de chantier
│   ├── links.js                  # Centralisation des URLs externes
│   └── version.js                # Version unique de l'application (APP_VERSION)
│
├── utils/
│   ├── gameEngine.js             # Moteur temps réel (tick 60s, clôture marché 4h, cycles quotidien/hebdo)
│   ├── botPlayersEngine.js       # Robots Joueurs IA de test et animation du marché
│   ├── waterMarket.js            # Gestion du cours de l'eau (€/m³) et consommation au lavage
│   ├── worldSeasonEngine.js      # Saturation serveur, Panthéon (world_hall_of_fame) & saisons mondiales
│   ├── researchEngine.js         # Moteur Laboratoire R&D (5 technologies jusqu'au Niv. 5)
│   ├── helpers.js                # Fonctions utilitaires (codes sécurité, nettoyage e-mail)
│   ├── mailer.js                 # Envoi d'e-mails via Brevo
│   └── logger.js                 # Enregistrement activité joueurs (player_logs)
│
├── routes/
│   ├── authRoutes.js             # Inscription, vérification code, login, reset MDP, capture IP, présence & GET /public-config (100% BDD)
│   ├── gameRoutes.js             # État mine (/state), actions parcelles, orpaillage, carrière 10 étapes, contrats quotidiens, ventes or & historiques

│   ├── equipmentRoutes.js        # Flotte, boutique neuf, concessionnaires pièces, brocante/enchères, location, variateur VIP
│   ├── hrRoutes.js               # Effectifs terrain (conducteurs, mécanos, chefs) & 6 directeurs
│   ├── bankRoutes.js             # Emprunts (plafond 33% patrimoine net) & épargne bloquée
│   ├── consortiumRoutes.js       # Alliances Niv. 1–5, grades, recrutement, trésorerie, mégaprojets 4 étapes
│   ├── researchRoutes.js         # Routes API du Laboratoire R&D
│   ├── vipRoutes.js              # Stripe Checkout + verify-session + webhook + boutique jetons VIP
│   ├── forumRoutes.js            # Forum communautaire (guides, aide, bugs, suggestions, modération)
│   ├── chatRoutes.js             # Tchat natif (Général, Alliance, MP), profils PDG & liste connectés
│   ├── cronRoutes.js             # Exécution crons (hourly, market-4h, daily, weekly, all)
│   └── adminRoutes.js            # Administration, multi-comptes IP, historique VIP, config BDD, logs
│
└── public/
    ├── index.html                # Accueil vitrine, SEO Google, bandeau Bêta, connexion/inscription
    ├── game.html                 # Interface principale (header 2 lignes Noir & Or, cadastre, onglets, footer connectés)
    ├── regles.html               # Règles & Guide du PDG pilotés en direct depuis game_settings (attributs data-cfg)
    ├── robots.txt                # Directives crawlers alignées sur /sitemap.xml
    ├── css/style.css             # Thème sombre & or responsive mobile/desktop
    ├── js/
    │   ├── main.js               # Navigation, cadastre 12 secteurs, chantier, graphiques bourse, carrière & contrats
    │   ├── equipment.js          # Flotte (compteurs catégories), boutique, concessionnaires, enchères, location
    │   ├── hr.js                 # Gestion RH & Trombinoscope
    │   ├── bank.js               # Banques, emprunts (bouton Max VIP) & épargne
    │   ├── consortium.js         # Alliances Niv. 1–5, classement, candidatures & mégaprojets
    │   ├── research.js           # Interface Laboratoire R&D
    │   ├── vip.js                # Espace VIP, packs Stripe (mode test/live) & boutique jetons
    │   ├── forum.js              # Interface Forum & Entraide
    │   ├── chat.js               # Interface Tchat natif, alertes badges/toasts, modale connectés & profils PDG
    │   └── version.js            # Favicon SVG & vérification version
    └── admin/
        ├── index.html            # Dashboard Admin (multi-comptes IP, recherche PDG, historique VIP, crons)
        ├── settings.html         # Édition variables game_settings par catégories + simulateur
        ├── catalog.html          # Gestion catalogues engins & clients
        ├── texts.html            # Édition textes du site
        └── logs.html             # Logs organisés en 4 sous-menus
```

---

## 5. Horloge Serveur & Tâches Cron (`Europe/Paris`)
- **Horloge interne (`index.js`) :** `setInterval` toutes les **60 secondes** appelant `synchroniserHorlogeServeur()` (clôtures à la seconde près pour carottage, décapage, extraction, réhabilitation, réparations atelier et enchères).
- **Tranches fixes Bourse & Ventes :** `00h00, 04h00, 08h00, 12h00, 16h00, 20h00` (Or, Carburant, Eau, Promoteur Express et résolution au prorata du carnet d'ordres clients).
- **Crons externes (`GET /api/cron?mode=...`) :**
  1. `hourly` (`1 * * * *`) : Synchronisation horaire et logs cron.
  2. `market-4h` (`1 0,4,8,12,16,20 * * *`) : Clôture des ventes et renouvellement des cours/clients.
  3. `daily` (`5 0 * * *`, ancré sur `Europe/Paris`) : Rapport quotidien, salaires, prêts, épargnes et contrats quotidiens.
  4. `weekly` (`10 0 * * 0`) : Édition de la facture hebdomadaire depuis `frais_semaine_accumules`.
