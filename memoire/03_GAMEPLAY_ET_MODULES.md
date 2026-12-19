# ⚙️ MÉMOIRE 3/4 : GAMEPLAY & MODULES EN PRODUCTION — GOLD MINE (V2.2)

## 1. Moteur Temps Réel & Progression Géologique (`utils/gameEngine.js`)
- **Synchronisation continue à la minute (`last_hourly_tick`) :**
  - Calcul de la production d'or, de l'usure mécanique et des consommations (carburant + eau au lavage via `utils/waterMarket.js`) par pas de 60 secondes (`msPas = 60 * 1000`), avec verrou de promesse unique (`_syncPromiseEnCours`).
  - Clôtures instantanées à la seconde près (`<= NOW()`) pour : carottage (`forageFinAt`), décapage des stériles (`estDecapee`), réhabilitation écologique (`enCoursRehab`), réparations atelier (`reparation_fin_at`), enchères et clôture automatique des locations expirées (`jours_restants <= 0`).
- **10 Niveaux Géologiques (`10 m → 1 000 m`) + Rangs d'Entreprise :**
  - Chaque niveau augmente la profondeur max des concessions (`+100 m` par palier jusqu'à `1 000 m`) et la portée des foreuses (`profondeurParNiveauMetres`), sans inflation artificielle des prix.
  - Lors d'un passage de niveau (`changer_niveau`), le PDG gagne **+100 Points de Prestige** (`+0.2 %` d'or par point) et conserve **100 % de sa flotte, son personnel, ses cadres, son argent et son or**.
  - Au-delà du Niveau 10, progression en **Rang d'Entreprise (`1, 2, 3...`)** et suivi de la saturation mondiale (`utils/worldSeasonEngine.js` + `world_hall_of_fame`).

---

## 2. Chaîne Minière, Prospection, Matériel & RH
- **Orpaillage & Détecteurs (`Niv. 0 à 3`) :** Équipe manuelle de `0` à `10` mineurs affectable **uniquement depuis la 1ʳᵉ page (`Ma Mine → Fosse & Équipe`)** via `secteur_orpailleurs` sur toute fosse ouverte, boostée par les détecteurs d'or (`+25 %`, `+60 %`, `+100 %`).
- **Carottage Multi-Foreuses, Ouverture de Fosse & Croissance par Niveau :**
  - Clic sur une tuile vierge = sondage géologique (masquant pureté et réserve réelles avant la fin du forage). Affecter plusieurs foreuses compatibles (propriété ou location) divise la durée du sondage.
  - Après sondage : **Ouverture de fosse** (`12 %` de la valeur estimée via `tauxOuvertureFossePct`, y compris sur le Secteur A après réhabilitation ; max `5` concessions actives ou `10` en VIP) ou **Refus du filon** (nouveau secteur après `24h`).
  - **Croissance par niveau :** Les réserves des parcelles (`multReserveParNiveau = 1.50`) et les tonnages `t/h` des engins (`multTonnageEnginParNiveau = 1.25`) grossissent à chaque niveau géologique, avec affichage compact universel (`k, M, Md, Bn, Qa, Qi`).
- **Décapage, Chaîne 7 Maillons & Réhabilitation :**
  - Décapage obligatoire des terres stériles (`ratioSterilesDecapage + (profondeur / 100) * coeffSterilesPar100m`) par le trio **Bulldozer + Excavatrice + Camion benne**.
  - Extraction synchronisée en **7 étapes** : `1. Excavation → 2. Transport → 3. Chargement → 4. Trémie → 5. Convoyeur → 6. Traitement → 7. Lavage`.
  - **Réhabilitation écologique & Baux PDG :** Hors quota des 5 fosses. Les engins d'extraction/lavage doivent être rapatriés avant lancement (les foreuses et grues ne bloquent pas) ; remblai de `15 t/m` de profondeur nivelé par le trio Décapage/Excavation/Transport. Les parcelles louées entre PDG (`index >= 12`) supportent pleinement l'affectation d'engins, le variateur VIP et le retrait automatique du slot après réhabilitation.
- **Atelier, Pièces Détachées & Économie Circulaire :**
  - Révision préventive proportionnelle à l'usure (`35 %` du prix neuf à 100 %).
  - Réparation des pannes (`1h / 2h / 4h`) mobilisant **1 mécanicien**, **1 grue adaptée avec ses 2 conducteurs** et les **pièces détachées** correspondantes.
  - Enchères/brocante et location entre PDG autorisées jusqu'à `3 niveaux` d'écart (`ecartMaxNiveauOccasion`), avec compteurs `(X)` sur tous les filtres de catégories dans Matériel.
- **RH & Directeurs Évolutifs :** `2` conducteurs/engin roulant, `1` mécanicien/installation fixe + `1/3` roulants, `1` chef d'équipe/8 ouvriers, et `6` directeurs (`DAF`, `GEOLOGUE`, `METALLURGISTE`, `MAINTENANCE`, `HSE`, `RSE` + `+15 %` synergie si 6/6) promouvables jusqu'au rang correspondant au niveau du PDG (`rangCadreParNiveauJoueur = 1`).

---

## 3. Bourse, Ventes d'Or, Banques & Carrière
- **Bourse & Acheteurs (`00h, 04h, 08h, 12h, 16h, 20h`) :**
  - 3 graphiques pleine largeur empilés (**Or**, **Carburant**, **Eau**) avec compte à rebours en direct (`Prochaine clôture : XXh00 • ⏳ XXh XXm XXs`).
  - **3 canaux de vente d'or** avec historiques paginés (30/page) :
    1. **Clients Internationaux (4h)** : carnet d'ordres résolu au prorata à heure fixe.
    2. **Vente entre PDG** : marché libre entre joueurs avec **plancher verrouillé à `-30 %` maximum** (`remiseMaxVenteOrPct`) par rapport au cours officiel.
    3. **Promoteur Express** : rachat immédiat (`70 %` à `95 %` du cours).
- **Banques & Carrière :**
  - Emprunts bancaires plafonnés à `33 %` du patrimoine net (avec bouton `👑 Max` en VIP) + épargne bloquée (`7j` / `14j`).
  - **Programme de Carrière en 10 étapes** (`/claim-tutorial`, avec 50 Jetons VIP à l'étape 10) + **3 Contrats Quotidiens** renouvelables chaque jour de jeu (`/claim-daily`).

---

## 4. Consortiums, R&D, Social, VIP & Administration
- **Consortiums & Alliances (`Niv. 1 à 5`) :**
  - Bonus passifs collectifs (`+2 %` or et `-2 %` carburant par niveau d'alliance), grades (`FONDATEUR`, `OFFICIER`, `MEMBRE`), recrutement ouvert ou sur candidature, trésorerie commune (dons € et or) et **5 Mégaprojets Coopératifs en 4 étapes séquentielles**.
- **Laboratoire R&D Évolutif & Robots IA :** 5 technologies (`rendement_lavage`, `economie_carburant`, `economie_eau`, `longevite_engins`, `forage_profond`) débloquant `+5` rangs par niveau du PDG (`niveauxRdParNiveauJoueur = 5`), synchronisées avec les Robots IA (`botPlayersEngine.js`).
- **Tchat Natif, Profils PDG & Forum :**
  - Salons **Général**, **Alliance `[TAG]`** et **Messages Privés** (menu déroulant + saisie libre de pseudo), avec alertes temps réel (badge rouge sur `💬 Tchat Joueurs` + toast).
  - Compteur cliquable en pied de page `🟢 X connecté(s)` basé sur `users.last_active_at < 3 min`, fiche profil PDG éditable (`✏️ Mon profil PDG`) et MP en un clic.
  - Forum communautaire intégré (`🏛️ Forum & Entraide`) et guide complet à jour (`public/regles.html`).
- **Espace VIP & Stripe :**
  - Pass VIP 30j (`+5` concessions, `+20 %` forage, `+10 %` or, `-15 %` usure, `-5 %` conso, variateur rotatif + auto-synchro, affectation groupée dépôt), consommables jetons, conversion `50 g` or = `1 Jeton`, paiement Stripe Checkout + Webhook (`sk_test_` avec carte test affichée ou `sk_live_`).
- **Administration (`public/admin/index.html`) :**
  - Détection multi-comptes par IP partagée (`register_ip` / `last_ip`), recherche PDG, rôles (`player`/`moderator`/`admin`), RAZ/suppression compte, historique complet des transactions VIP (`/vip-transactions`), variables `game_settings` par catégories et logs cron.

