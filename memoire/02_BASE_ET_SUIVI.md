# 🗄️ MÉMOIRE 2/3 : BASE DE DONNÉES & SUIVI — GOLD MINE (V1.6.0)

## 1. Les 16 Tables PostgreSQL (`config/db.js`)
1. **`users`** : `id` (PK), `username`, `email`, `password_hash`, `role`, `is_verified`, `verification_code`, `reset_code`, `is_banned`, `created_at`.
2. **`mines`** : `user_id` (PK), `jour`, `argent`, `stock_or`, `mineurs` (max 10), `foreuses`, `conducteurs`, `mecaniciens`, `chefs_equipe`, `cadres` (JSONB), `moral`, `usure`, `cadence`, `marketing_points`, `parcelle_active`, `parcelles` (JSONB des 12 secteurs A à L avec `profondeurMetres` 10–60m, `estSondee`, `enCoursForage`, `forageFinAt`, `forageTotalMs`, `enAttenteNouveauFilon`, `nouveauFilonAt`, `estOuverte`, `estDecapee`, `sterilesTotal`, `sterilesRestants`, `enCoursRehab`, `remblaiTotal`, `remblaiRestant`, `reserveReelle`, `pureteReelle`, `estimationPurete`, `estimationReserve`), `pending_event`, `tutorial_step`, `pieces_detachees`, `pieces_stock` (JSONB par `Famille:Gabarit`), `frais_semaine_accumules`, `facture_en_attente`, `detecteur_niveau` (0 à 3), `niveau` (défaut `1`), `prestige_points` (défaut `0`), `updated_at`.
3. **`market_state`** : `id` (`1`), `cours_or`, `historique_cours` (JSONB), `cours_carburant`, `historique_carburant` (JSONB), `last_market_tick` (4h), `last_daily_tick` (24h), `last_hourly_tick` (1h), `last_weekly_tick` (7j).
4. **`clients_catalog`** : `id` (PK), `nom` (UNIQUE), `type_client`, `secteur`, `min_gr`, `max_gr`, `bonus_min`, `bonus_max`, `poids_apparition`, `actif`.
5. **`market_clients`** : `id` (PK), `nom`, `type_client`, `secteur`, `demande_grammes`, `prix_base_gramme`, `marge_acceptee_max`, `expires_at`.
6. **`market_sell_orders`** : `id` (PK), `user_id`, `client_id`, `client_nom`, `quantite_grammes`, `quantite_vendue`, `prix_unitaire`, `marge_demandee`, `montant_net`, `statut` (`'EN_ATTENTE'`, `'VENDU'`, `'PARTIEL'`, `'REFUSE'`), `created_at`, `resolved_at`.
7. **`game_settings`** : `key` (PK), `value` (NUMERIC), `label` (VARCHAR) — **97 variables pilotables depuis `/admin/settings.html` (avec simulateur de temps d'évolution en direct)**.
8. **`site_texts`** : `key` (PK), `title`, `content`.
9. **`admin_logs`** : `id` (PK), `admin_username`, `action`, `created_at`.
10. **`player_logs`** : `id` (PK), `user_id`, `username`, `category`, `details`, `created_at`.
11. **`equipment_catalog`** : `id` (PK), `nom` (UNIQUE), `categorie` (10 familles), `gabarit` (`Petit`, `Moyen`, `Géant`), `prix_neuf`, `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `carburant_jour`, `usure_jour`, `pieces_panne`, `actif` — **30 équipements calibrés (3 gabarits × 10 familles)**.
12. **`player_fleet`** : `id` (PK), `owner_id`, `catalog_id`, `nom`, `categorie`, `gabarit`, `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `vitesse_reglee_th`, `carburant_jour`, `usure_jour`, `pieces_panne`, `usure_actuelle`, `parcelle_index`, `statut` (`'ACTIF'`, `'EN_PANNE'`, `'EN_REPARATION'`, `'EN_VENTE'`, `'OFFRE_LOC'`, `'LOUE'`), `reparation_fin_at`, `reparation_grue_id`, `created_at`.
13. **`market_auctions`** : `id` (PK), `fleet_id`, `seller_id`, `mode_vente`, `prix_depart`, `prix_actuel`, `highest_bidder_id`, `expires_at`, `created_at`.
14. **`active_rentals`** : `id` (PK), `source_type`, `fleet_id`, `catalog_id`, `owner_id`, `renter_id`, `nom`, `categorie`, `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `vitesse_reglee_th`, `carburant_jour`, `usure_jour`, `loyer_jour`, `jours_restants`, `parcelle_index`, `statut`, `created_at`.
15. **`player_loans`** : `id` (PK), `user_id`, `banque_code`, `banque_nom`, `montant_emprunte`, `taux_interet`, `total_a_rembourser`, `restant_du`, `echeance_jour`, `duree_jours`, `jours_restants`, `statut`, `created_at`.
16. **`player_savings`** : `id` (PK), `user_id`, `banque_nom`, `montant_place`, `taux_rendement`, `gain_final`, `duree_jours`, `jours_restants`, `statut`, `created_at`.

---

## 2. Règles de Gameplay Temps Réel (v1.6.0)
- **Orpaillage Artisanal & Détecteurs d'Or (Niv. 0 à 3) :**
  - Équipe manuelle de `0` à `10` orpailleurs recrutables/licenciables en 1ère page, affectable sur n'importe quelle fosse ouverte et équipable de détecteurs d'or : **Niv. 1 VLF** (`+25%`), **Niv. 2 Multi-Fréquences** (`+60%`), **Niv. 3 Induction Pulsée** (`+100%`).
- **Forage Chronométré & Profondeur (10 m à 60 m) :**
  - Les 12 concessions ont une profondeur croissante de `10 m` (Secteur A) à `60 m` (Secteur L).
  - Sonder une parcelle vierge exige **1 Foreuse (`Forage`) libre avec ses 2 conducteurs** adaptée à la profondeur (`Petit` ≤ 20 m, `Moyen` ≤ 40 m, `Géant` ≤ 60 m) ; une même foreuse ne peut sonder qu'une seule concession à la fois. Le carottage dure `ceil(profondeur / vitesseForageMetresHeure)` heures (`-30%` de coût et de temps avec le `GEOLOGUE`).
- **Ouverture, Refus de Filon (24h) & Décapage des Terres Stériles :**
  - Après sondage, le joueur voit l'estimation des tonnes à traiter et de la pureté. Il peut **Ouvrir la fosse** (`tauxOuvertureFossePct` = `30%` de la valeur estimée de l'or en place, plafonné à `maxConcessionsActives` = `5` concessions actives simultanément) ou **Refuser le filon** (un nouveau secteur vierge réapparaît après `delaiNouveauFilonHeures` = `24h`).
  - Chaque fosse ouverte génère des terres stériles (`ratioSterilesDecapage` = `15%` de la réserve, min `50 t`), décapées par le trio synchronisé **Bulldozer (`Décapage`) + Excavatrice (`Excavation`) + Camion benne (`Transport`)**.
- **Réhabilitation Écologique Chronométrée (Hors Quota des 5 Fosses) :**
  - Une fosse épuisée (`0 t`) ou en cours de réhabilitation ne compte plus dans le quota des `5` concessions actives.
  - Après avoir rapatrié les anciens engins d'extraction/lavage et affecté le trio **Bulldozer + Excavatrice + Camion benne**, le PDG lance la réhabilitation (`tonnesRemblaiParMetre` = `15 t/m` de profondeur). Une fois le remblai nivelé à vitesse synchronisée, la parcelle redevient un **nouveau filon vierge** avec bonus de moral et de notoriété RSE.
- **Chaîne Logistique 7 Étapes, Atelier Chronométré & Grues (Niv. 1–3) :**
  - Ordre minier : **1. Excavation → 2. Transport → 3. Chargement → 4. Trémie → 5. Convoyeur → 6. Traitement → 7. Lavage**.
  - **Révision préventive** (`tauxRevisionUsurePct` = `35%` du prix neuf × `% usure`) : remet l'usure à `0%`.
  - **Dépannage en atelier (`EN_REPARATION`)** : mobilise **1 mécanicien disponible**, **1 grue libre du gabarit requis avec ses 2 conducteurs** (`Petit` = Niv. 1, `Moyen` = Niv. 2, `Géant` = Niv. 3) et les **pièces détachées** correspondantes pendant `dureeReparationPetitH` (`1h`), `MoyenH` (`2h`) ou `GeantH` (`4h`).
- **Expansion Mondiale / Prestige & Changement de Niveau (`x1 000`) :**
  - Dès que la trésorerie atteint `seuilPrestigePatrimoine × multNiveau` (`10 000 000 €` au Niv. 1), le PDG peut passer au **Niveau Supérieur**.
  - Gain : **+100 Points de Prestige** (+bonus surplus), conférant un bonus permanent sur toute la production d'or (`bonusOrParPointPrestigePct` = `+0.2%` par point).
  - Nouvelle échelle économique : tous les prix, salaires, coûts et gains sont multipliés par `multiplicateurNiveauPrix` (`x1 000` par niveau, soit +3 zéros), et la notoriété est recalibrée (`tauxConservationNotorietePrestige` = `25%` conservés au-dessus de 10 pts).
- **Personnel, Trombinoscope, Bourse & Banques :**
  - **2 conducteurs** par engin roulant ; **1 mécanicien** par installation fixe + **1 mécanicien d'atelier** pour 3 engins roulants ; **1 chef d'équipe** pour 8 ouvriers.
  - **6 Directeurs :** `DAF`, `GEOLOGUE`, `METALLURGISTE`, `MAINTENANCE`, `HSE`, `RSE` + **+15% synergie** si 6/6.
  - Cours Or & Carburant dynamiques (4h), carnet d'ordres clients au prorata, prêts bancaires (plafond `33%` patrimoine net) et épargne bloquée (`7j` / `14j`).

---

## 3. Feuille de route / État d'avancement
- [x] **Architecture 100 % autonome & BDD stricte (`v1.6.0`).**
- [x] **Orpaillage artisanal & Détecteurs d'or Niv. 0 à 3 (`v1.6.0`).**
- [x] **Forage chronométré 10–60m, Refus de filon (24h), Décapage, Réhabilitation chronométrée & Chaîne 7 Étapes (`v1.6.0`).**
- [x] **Atelier de dépannage chronométré avec mobilisation mécanicien + grue avec équipage (`v1.6.0`).**
- [x] **Système Prestige / Changement de Niveau (`x1 000`), Points de Prestige & Notoriété ajustée (`v1.6.0`).**
- [x] **Administration : Suppression définitive de compte joueur & Simulateur de temps d'évolution en direct (`v1.6.0`).**
- [ ] **Module R&D / Laboratoire d'Innovations :** Technologies déblocables (rendement lavage, réduction carburant, détection filons profonds).
- [ ] **Logistique & Raffinage avancé :** Transport sécurisé des lingots, assurances convoi.
- [ ] **Activation des e-mails réels (Brevo) :** Renseigner `BREVO_API_KEY` et `BREVO_SENDER_EMAIL` sur Render.
