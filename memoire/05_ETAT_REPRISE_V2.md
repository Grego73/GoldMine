# 💾 MÉMOIRE 5/5 : ÉTAT D'AVANCEMENT & POINT DE REPRISE — GOLD MINE (V2.0)

## 1. Règles de Travail Strictes à Respecter à la Reprise
- **Un seul fichier à la fois.**
- **Petits blocs exacts uniquement** (avec 2 lignes avant et 2 lignes après pour toute modification d'un fichier existant — jamais de réécriture complète d'un fichier existant).
- **100 % BDD stricte :** Zéro constante métier en dur (tout passe par `game_settings` et les catalogues PostgreSQL).
- **Syntaxe JS :** Utiliser `.at(0)` et `new Array(...)` (pas de crochets avec des chiffres).
- **Commandes Git** fournies après chaque intervention.

---

## 2. Ce qui est TERMINÉ et en place dans le code (V2.0)

### A. Réalisme Géologique & Progression Continue (`10 m → 1 000 m`)
- **Suppression de l'inflation artificielle `×1 000` :** L'économie reste sur des valeurs réelles stables à tous les niveaux (`routes/gameRoutes.js`, `utils/gameEngine.js`, `routes/equipmentRoutes.js`).
- **10 Niveaux Géologiques (`10 m → 1 000 m`) + Rangs d'Entreprise :**
  - Chaque niveau augmente la profondeur max des concessions (`+100 m` par palier jusqu'à `1 000 m`) et la portée des foreuses (`profondeurParNiveauMetres`).
  - Au-delà du Niveau 10, le PDG monte en **Rang d'Entreprise (`1, 2, 3...`)**.
  - **Conservation intégrale :** Lors du passage de niveau (`changer_niveau`), le PDG garde **100 % de sa flotte, son personnel, ses cadres, son argent et son or**.
- **Mort-terrain (stériles) exponentiel selon la profondeur :** Calculé via `ratioSterilesDecapage + (profondeur / 100) * coeffSterilesPar100m`.
- **Économie circulaire (Occasion & Location inter-niveaux) :** Revente aux enchères/brocante (`/bid`) et location entre PDG (`/rent`) autorisées jusqu'à `3 niveaux` d'écart (`ecartMaxNiveauOccasion`).

### B. Bourse de l'Eau (`€/m³`) & Horloge de Bourse Calée sur Heures Fixes
- **Module isolé `utils/waterMarket.js` :** Évolution du cours de l'eau (`cours_eau`, `historique_eau`) et facturation de la consommation d'eau industrielle au Lavage (`consoEauParTonneLavage`).
- **Horloge Bourse & Ventes (`utils/gameEngine.js`) :**
  - Cycles de Bourse et résolution des offres de vente calés strictement sur les **tranches fixes de 4 heures (`00h, 04h, 08h, 12h, 16h, 20h`)**.
  - Rappel vers le cours de référence (`60 €/g` pour l'Or, `1.85 €/L` pour le Carburant) pour éviter tout blocage au plafond.
- **Chronomètre en direct (`public/js/main.js` + `routes/gameRoutes.js`) :** Décompte des tonnes et du temps restant ancré sur `market.lastHourlyTick` en base.

### C. Saisons Mondiales (Nouveau Monde Global) & Panthéon
- **Module isolé `utils/worldSeasonEngine.js` :** Suivi de la saturation serveur (`niveauSaturationMonde = 10`, `seuilSaturationMondePct = 0.70`), archivage du Top 10 dans `world_hall_of_fame` et basculement collectif vers une nouvelle région/saison.
- **Interface (`public/game.html` + `public/js/main.js`) :** Jauge de saturation mondiale et tableau du Panthéon dans l'onglet **Classement**.

### D. Consortiums / Alliances entre PDG & Laboratoire R&D
- **Module Consortiums (`routes/consortiumRoutes.js` + `public/js/consortium.js`) :** Création d'alliance (`[TAG]`), adhésion, lancement de **mégaprojets coopératifs (`800 m à 1 200 m`)** et redistribution des dividendes au prorata des investissements.
- **Module R&D (`utils/researchEngine.js` + `routes/researchRoutes.js` + `public/js/research.js`) :** 5 technologies améliorables jusqu'au Niv. 5 (Hydrométallurgie, Motorisation, Recyclage Eau, Alliages Haute Résistance, Géophysique Profonde).

### E. Outils Staff & Administration (`routes/adminRoutes.js` + `public/admin/index.html`)
- Suppression de compte corrigée (`player_loans` et `player_savings`).
- Bouton **`🔄 RAZ`** (remise à zéro complète d'un compte joueur).
- Promotion / rétrogradation des rôles (**`player`**, **`moderator`**, **`admin`**).
- Barre de recherche instantanée des joueurs avec fiche détaillée à la demande.

---

## 3. Ce qu'il reste à faire / Vérifier à la reprise

1. **Vérifier le déploiement et les tests en jeu (après redémarrage) :**
   - Vérifier que les fichiers modifiés sont bien poussés sur GitHub (`git status` / `git push origin main`).
   - Contrôler le bon fonctionnement en direct : décompte des tonnes (`lastHourlyTick`), cycles de Bourse à heures fixes (`00h, 04h, 08h, 12h, 16h, 20h`), onglets `🔬 R&D`, `🤝 Consortium` et `🏆 Classement` (Panthéon).
2. **Prochaine fonctionnalité prévue (Étape 6 de `memoire/04_FEUILLE_ROUTE_V2.md`) :**
   - **Réalisme Logistique — Blocage de piste en cas de panne + Dégagement au choix :**
     - Quand un engin roulant tombe en panne (`EN_PANNE`) sur un secteur, il obstrue la piste et bloque la production de ce secteur tant qu'il n'est pas évacué.
     - **Option A :** Dégagement rapide par **Grue (`Levage`)**.
     - **Option B :** Remorquage de fortune aux **chaînes / treuils** avec un autre engin disponible sur la mine (sans grue obligatoire, mais durée multipliée par `multDureeRemorquageTreuil`, ex. `×2.5`).
