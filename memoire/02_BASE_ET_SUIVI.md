# 🗄️ MÉMOIRE 2/3 : BASE DE DONNÉES & SUIVI — GOLD MINE (V1.5.3)

## 1. Les 16 Tables PostgreSQL (`config/db.js`)
1. **`users`** : `id` (PK), `username`, `email`, `password_hash`, `role`, `is_verified`, `verification_code`, `reset_code`, `is_banned`, `created_at`.
2. **`mines`** : `user_id` (PK), `jour`, `argent`, `stock_or`, `mineurs` (max 10), `foreuses`, `conducteurs`, `mecaniciens`, `chefs_equipe`, `cadres` (JSONB), `moral`, `usure`, `cadence`, `marketing_points`, `parcelle_active`, `parcelles` (JSONB des 12 secteurs A à L avec `profondeurMetres` 10–60m, `estSondee`, `enCoursForage`, `forageFinAt`, `forageTotalMs`, `estOuverte`, `estDecapee`, `sterilesTotal`, `sterilesRestants`, `reserveReelle`, `pureteReelle`), `pending_event`, `tutorial_step`, `pieces_detachees`, `pieces_stock` (JSONB par `Famille:Gabarit`), `frais_semaine_accumules`, `facture_en_attente`, `detecteur_niveau` (0 à 3), `updated_at`.
3. **`market_state`** : `id` (`1`), `cours_or`, `historique_cours` (JSONB), `cours_carburant`, `historique_carburant` (JSONB), `last_market_tick` (4h), `last_daily_tick` (24h), `last_hourly_tick` (1h), `last_weekly_tick` (7j).

4. **`clients_catalog`** : `id` (PK), `nom` (UNIQUE), `type_client`, `secteur`, `min_gr`, `max_gr`, `bonus_min`, `bonus_max`, `poids_apparition`, `actif`.
5. **`market_clients`** : `id` (PK), `nom`, `type_client`, `secteur`, `demande_grammes`, `prix_base_gramme`, `marge_acceptee_max`, `expires_at`.
6. **`market_sell_orders`** : `id` (PK), `user_id`, `client_id`, `client_nom`, `quantite_grammes`, `quantite_vendue`, `prix_unitaire`, `marge_demandee`, `montant_net`, `statut` (`'EN_ATTENTE'`, `'VENDU'`, `'PARTIEL'`, `'REFUSE'`), `created_at`, `resolved_at`.
7. **`game_settings`** : `key` (PK), `value` (NUMERIC), `label` (VARCHAR) — **83 variables pilotables depuis `/admin/settings.html`**.
8. **`site_texts`** : `key` (PK), `title`, `content`.
9. **`admin_logs`** : `id` (PK), `admin_username`, `action`, `created_at`.
10. **`player_logs`** : `id` (PK), `user_id`, `username`, `category`, `details`, `created_at`.
11. **`equipment_catalog`** : `id` (PK), `nom` (UNIQUE), `categorie` (10 familles), `gabarit` (`Petit`, `Moyen`, `Géant`), `prix_neuf`, `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `carburant_jour`, `usure_jour`, `pieces_panne`, `actif` — **30 équipements calibrés (3 gabarits × 10 familles)**.
12. **`player_fleet`** : `id` (PK), `owner_id`, `catalog_id`, `nom`, `categorie`, `gabarit`, `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `vitesse_reglee_th`, `carburant_jour`, `usure_jour`, `pieces_panne`, `usure_actuelle`, `parcelle_index`, `statut`, `created_at`.
13. **`market_auctions`** : `id` (PK), `fleet_id`, `seller_id`, `mode_vente`, `prix_depart`, `prix_actuel`, `highest_bidder_id`, `expires_at`, `created_at`.
14. **`active_rentals`** : `id` (PK), `source_type`, `fleet_id`, `catalog_id`, `owner_id`, `renter_id`, `nom`, `categorie`, `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `vitesse_reglee_th`, `carburant_jour`, `usure_jour`, `loyer_jour`, `jours_restants`, `parcelle_index`, `statut`, `created_at`.
15. **`player_loans`** : `id` (PK), `user_id`, `banque_code`, `banque_nom`, `montant_emprunte`, `taux_interet`, `total_a_rembourser`, `restant_du`, `echeance_jour`, `duree_jours`, `jours_restants`, `statut`, `created_at`.
16. **`player_savings`** : `id` (PK), `user_id`, `banque_nom`, `montant_place`, `taux_rendement`, `gain_final`, `duree_jours`, `jours_restants`, `statut`, `created_at`.

---

## 2. Règles de Gameplay Temps Réel (v1.5.3)
- **Orpaillage Artisanal & Détecteurs d'Or (Niv. 0 à 3) :**
  - Équipe manuelle de `0` à `10` orpailleurs recrutables/licenciables en 1ère page, affectable sur n'importe quelle fosse ouverte et équipable de détecteurs d'or : **Niv. 1 VLF** (`+25%`), **Niv. 2 Multi-Fréquences** (`+60%`), **Niv. 3 Induction Pulsée** (`+100%`).
- **Forage Chronométré & Profondeur (10 m à 60 m) :**
  - Les 12 concessions ont une profondeur croissante de `10 m` (Secteur A) à `60 m` (Secteur L).
  - Sonder une parcelle vierge exige une **Foreuse (`Forage`)** active adaptée : `Petit` (≤ 20 m), `Moyen` (≤ 40 m), `Géant` (≤ 60 m). Le carottage dure `ceil(profondeur / vitesseForageMetresHeure)` heures (`-30%` de coût et de temps avec le `GEOLOGUE`).
- **Ouverture de Fosse & Décapage des Terres Stériles :**
  - Après sondage, le PDG paie l'ouverture de la fosse (`tauxOuvertureFossePct` = `30%` de la valeur estimée de l'or en place, plafonné à `maxConcessionsActives` = `5` concessions ouvertes simultanément).
  - Chaque fosse ouverte génère des terres stériles (`ratioSterilesDecapage` = `15%` de la réserve, min `50 t`), décapées par le trio **Bulldozer (`Décapage`) + Excavatrice (`Excavation`) + Camion benne (`Transport`)**.
- **Chaîne Logistique 7 Étapes, Révision Proportionnelle & Grues (Niv. 1–3) :**
  - Ordre minier : **1. Excavation → 2. Transport → 3. Chargement → 4. Trémie → 5. Convoyeur → 6. Traitement → 7. Lavage**.
  - Révision préventive (`tauxRevisionUsurePct` = `35%` du prix neuf × `% usure`) ou dépannage exige une **Grue (`Levage`)** du niveau requis (`Petit` = Niv. 1, `Moyen` = Niv. 2, `Géant` = Niv. 3) + les pièces détachées correspondantes en stock.
- **Personnel & Trombinoscope :**
  - **2 conducteurs** par engin roulant (`Forage`, `Levage`, `Décapage`, `Excavation`, `Transport`, `Chargement`) ; **1 mécanicien** par installation fixe (`Trémie`, `Convoyeur`, `Traitement`, `Lavage`) + **1 mécanicien d'atelier** pour 3 engins roulants ; **1 chef d'équipe** pour 8 ouvriers.
  - **6 Directeurs :** `DAF` (-2% redevance vente or, -1% taux emprunt), `GEOLOGUE` (-30% coût/durée carottage), `METALLURGISTE` (+10% or), `MAINTENANCE` (-25% usure), `HSE` (-50% incidents), `RSE` (+2 pts marketing/j) + **+15% synergie** si 6/6.
- **Bourse Or & Carburant + Carnet d'Ordres Clients (4h) :**
  - Cours du carburant dynamique (`coursCarburantInitial` = `1.85 €/L`, borné entre `coursCarburantMin` et `coursCarburantMax`) impactant en temps réel les dépenses de carburant des engins actifs.
  - Les PDG déposent leurs offres de vente d'or (`market_sell_orders`). Toutes les 4h, les offres acceptables (`marge <= marge_acceptee_max`) sont honorées **au prorata** si la demande totale dépasse l'offre du client, et le surplus non vendu est restitué dans le coffre.
- **Banques, Emprunts & Épargne :**
  - Patrimoine Net = `Trésorerie + (Stock Or × Cours) + Valeur Flotte Net (prix neuf × (1 - usure%))`.
  - Plafond d'emprunt = `33%` du patrimoine net (`ratioEndettementMax`). Épargne bloquée : `7 jours` (`+3%`) ou `14 jours` (`+7%`).

---

## 3. Feuille de route / État d'avancement
- [x] **Architecture 100 % autonome & BDD stricte (`v1.5.3`).**
- [x] **Forage chronométré 10–60m, Ouverture de fosse, Décapage, Chaîne 7 Étapes & Grues Niv. 1–3 (`v1.5.3`).**
- [x] **Module RH & Trombinoscope (`v1.5.3`).**
- [x] **Module Banques, Emprunts 33% Patrimoine Net & Épargne Bloquée (`v1.5.3`).**
- [x] **Bourse Or & Carburant dynamique + Carnet d'ordres clients résolu au prorata toutes les 4h (`v1.5.3`).**
- [ ] **Module R&D / Laboratoire d'Innovations :** Technologies déblocables (rendement lavage, réduction carburant, détection filons profonds).
- [ ] **Logistique & Raffinage avancé :** Transport sécurisé des lingots, assurances convoi.
- [ ] **Activation des e-mails réels (Brevo) :** Renseigner `BREVO_API_KEY` et `BREVO_SENDER_EMAIL` sur Render.
