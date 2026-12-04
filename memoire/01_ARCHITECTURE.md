# 🏗️ MÉMOIRE 1/3 : ARCHITECTURE & FICHIERS — GOLD MINE (V1.5.3)

## ⛔ RÈGLES IMPÉRATIVES DE COLLABORATION (NE JAMAIS ENFREINDRE)
1. **INTERDICTION DE RÉÉCRIRE UN FICHIER DE CODE EN ENTIER :** Ne jamais régénérer un fichier de code complet existant. Toujours donner **uniquement le petit bloc précis à modifier ou ajouter**, accompagné des 2 lignes juste avant et juste après.
2. **UN SEUL FICHIER À LA FOIS :** Toujours avancer étape par étape, un fichier après l'autre, en attendant la confirmation de l'utilisateur avant de passer au suivant.
3. **100 % BASE DE DONNÉES & MODE MAINTENANCE STRICT :** Zéro valeur hardcodée en métier. Si la BDD est inaccessible ou vide, `server.js` bascule en mode maintenance (`503`) tout en laissant `/api/auth` et `/api/admin` accessibles.
4. **PAS DE CROCHETS `[]` AVEC CHIFFRES DANS LES EXTRAITS PARTAGÉS :** Utiliser `.at(0)` et `new Array(...)`.

---

## 1. Informations générales
- **Nom du projet :** Gold Mine (`gold-mine`) — Version `1.5.3`
- **Concept :** Simulation économique et gestion d'une mine d'or à ciel ouvert en temps réel (extraction horaire par chantier, carottage chronométré selon profondeur 10–60 m, ouverture de fosse & décapage des terres stériles, chaîne logistique 7 maillons, variateur `t/h`, grues Niv. 1–3, RH & Trombinoscope, 10 concessionnaires de pièces détachées, banques/emprunts plafonnés à 33 % du patrimoine net + épargne bloquée, cours dynamique de l'or et du carburant, carnet d'ordres clients résolu au prorata toutes les 4h, et facture hebdomadaire).
- **Environnement local :** Windows (`C:\Users\gre\Gold Mine`)
- **Dépôt GitHub :** `Grego73/GoldMine` sur `github.com` (branche `main`)
- **Stack Technique :** Node.js v24 + Express + Express-Session + PostgreSQL (`pg`) + Bcrypt + Front-end **100 % autonome** (HTML/CSS/JS natif, graphiques `<canvas>` natifs, zéro CDN externe).
- **Base de données :** PostgreSQL hébergée sur **Neon.tech** (projet `goldmine`, région AWS Europe Central 1 Frankfurt).

---

## 2. Variables d'environnement (`.env` / Render)
- `PORT=3000` : Port local (Render injecte `10000` en production).
- `DATABASE_URL` : Chaîne de connexion PostgreSQL Neon (`postgresql://...sslmode=require`).
- `SESSION_SECRET` : Clé secrète des cookies de session Express.
- `TCHATGC_URL` : URL de la communauté TchatGC (`GET /api/links`).
- `BREVO_API_KEY` : Clé API Brevo pour l'envoi des e-mails.
- `BREVO_SENDER_EMAIL` : Adresse d'expédition validée sur Brevo.
- `NODE_ENV=production` : Active les cookies sécurisés HTTPS sur Render (`trust proxy`).

---

## 3. Arborescence complète du projet (v1.5.3)
```text
Gold Mine/
├── .env                        # Variables locales (ignoré par Git)
├── .gitignore                  # Exclut `node_modules/` et `.env`
├── package.json                # Dépendances + `"version": "1.5.3"`
├── server.js                   # Point d'entrée Express + Mode Maintenance BDD strict + horloge serveur (60s)
│
├── memoire/
│   ├── 01_ARCHITECTURE.md      # Ce fichier (règles strictes, technique, arborescence)
│   ├── 02_BASE_ET_SUIVI.md     # Structure SQL PostgreSQL (16 tables), gameplay temps réel et feuille de route
│   └── 03_DONNEES_CATALOGUES.md# Sauvegarde propre des variables d'équilibrage, équipements et clients
│
├── config/
│   ├── db.js                   # Connexion PostgreSQL (Pool) + création propre des 16 tables SQL
│   ├── gameConfig.js           # Cache en mémoire 100 % alimenté par `game_settings`
│   ├── eventsCatalog.js        # Catalogue des incidents quotidiens de chantier
│   ├── links.js                # Centralisation des URLs externes (TchatGC, API Brevo, API GitHub)
│   └── version.js              # Numéro de version unique (`APP_VERSION = '1.5.3'`)
│
├── utils/
│   ├── gameEngine.js           # Moteur temps réel : enchères + résolution carnet d'ordres & marché or/carburant 4h + décapage & extraction horaire 7 étapes (1h) + facture hebdo (7j) + échéances prêts & épargnes (24h)
│   ├── helpers.js              # Fonctions réutilisables (`genererCodeSecurite`, `nettoyerEmail`, `TEXTES_SECOURS`)
│   ├── mailer.js               # Envoi d'e-mails via `LINKS.brevoApiUrl`
│   └── logger.js               # Enregistrement centralisé de l'activité des joueurs (`logJoueur`) dans `player_logs`
│
├── routes/
│   ├── authRoutes.js           # Inscription + code mail, Connexion, Mot de passe perdu, Session (`/me`, `/logout`)
│   ├── gameRoutes.js           # État (`GET /state` + `orAujourdhui`), Actions mine (carottage chronométré + ouverture fosse + init décapage, orpaillage max 10, cadence 0.5–1.5, facture), Dépôt/annulation d'ordres de vente (`sell-client`, `cancel-order`, `sales-logs`), Tutoriel, Classement
│   ├── equipmentRoutes.js      # Parc Matériel (`GET /`), Boutique Neuf, Brocante/Enchères, Location (+ annulation offre), 10 Concessionnaires pièces, Révision proportionnelle à l'usure & réparation pannes avec vérif Grue Niv. 1–3, Variateur `t/h`, Affectation secteur
│   ├── hrRoutes.js             # Gestion RH (`GET /`, 2 conducteurs/engin roulant + 1 mécano/installation fixe + 1/3 roulants), Trombinoscope 6 directeurs
│   ├── bankRoutes.js           # Module Bancaire (`GET /`, calcul patrimoine net avec usure flotte, emprunts plafond 33%, remboursement anticipé, épargne bloquée 7j/14j)
│   └── adminRoutes.js          # Joueurs, Import massif & MAJ variables, Import massif & CRUD Engins/Clients, Textes, Logs, Récapitulatif ventes (`/sales-recap`), Comparaison version serveur vs GitHub (`/api/admin/version`)
│
└── public/
    ├── favicon.png             # Icône mine d'or à ciel ouvert
    ├── index.html              # Page d'accueil vitrine + Connexion / Inscription / Validation code / Mot de passe perdu
    ├── game.html               # Interface QG (Fosse & ventilation frais cliquable, Matériel & 10 Concessionnaires, RH & Direction, Prospection 10-60m, Bourse Or/Carburant & Carnet d'ordres, Banques, Classement, Tutoriel)
    ├── regles.html             # Page complète Règles du jeu, Tutoriel 5 étapes & Guide TchatGC
    ├── admin.html              # Redirection automatique vers `/admin/users.html`
    ├── admin/
    │   ├── users.html          # Administration : Gestion des PDG & Comptes + bandeau version serveur vs GitHub
    │   ├── settings.html       # Administration : Import massif & Modification des variables d'équilibrage
    │   ├── catalog.html        # Administration : Import massif & CRUD Catalogue Engins (10 Familles) & Clients
    │   ├── texts.html          # Administration : Édition des textes du site
    │   └── logs.html           # Administration : Logs Joueurs, Récapitulatif Ventes & Journal Admin
    ├── css/
    │   └── style.css           # Design compact haute densité 100 % autonome
    └── js/
        ├── version.js          # Vérification version Admin
        ├── auth.js             # Logique client de `index.html`
        ├── main.js             # Logique client de `game.html` (graphiques Or & Carburant, bulle toast haut gauche, détail extraction orpaillage, ventilation frais, carte profondeurs 10-60m & décapage, variateur t/h, tutoriel, carnet d'ordres & historique ventes)
        ├── equipment.js        # Logique client de l'onglet Matériel (Flotte, Boutique Neuf, 10 Concessionnaires, Enchères, Location)
        ├── hr.js               # Logique client de l'onglet RH & Direction
        └── bank.js             # Logique client de l'onglet Banques, Emprunts & Épargne
```
