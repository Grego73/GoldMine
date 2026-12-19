# 🗄️ MÉMOIRE 2/4 : BASE DE DONNÉES & CONFIGURATION — GOLD MINE (V2.2)

## 1. Tables PostgreSQL (`config/db.js`)

### Comptes, Sessions & Sécurité
1. **`users`** :
   - `id` (SERIAL PK), `username` (UNIQUE), `email` (UNIQUE), `password_hash`, `role` (`'player'`, `'moderator'`, `'admin'`).
   - `is_verified`, `verification_code`, `reset_code`, `is_banned`.
   - `register_ip`, `last_ip` (détection multi-comptes en Admin).
   - `last_active_at` (présence réelle en direct < 3 min, remise à `NULL` à la déconnexion).
   - `profile_region`, `profile_motto`, `profile_bio` (fiche profil PDG éditable).
   - `created_at`.
2. **`user_sessions`** : Table gérée automatiquement par `connect-pg-simple` (`sid`, `sess`, `expire`) pour conserver les sessions actives lors des redéploiements.

### Mine & Exploitation du PDG
3. **`mines`** :
   - `user_id` (PK), `jour`, `argent`, `stock_or`, `mineurs`, `foreuses`, `conducteurs`, `mecaniciens`, `chefs_equipe`, `cadres` (JSONB des 6 directeurs).
   - `moral`, `usure`, `cadence`, `marketing_points`, `detecteur_niveau` (`0` à `3`).
   - `niveau` (`1` à `10` géologique), `rang_entreprise` (au-delà du Niv. 10, migré automatiquement dans `initDB()`), `prestige_points`.
   - `parcelle_active`, `parcelles` (JSONB des 12 secteurs A à L + slots locatifs index `>= 12` : `profondeurMetres`, `estSondee`, `enCoursForage`, `forageFinAt`, `forageTotalMs`, `enAttenteNouveauFilon`, `nouveauFilonAt`, `estOuverte`, `estDecapee`, `sterilesTotal`, `sterilesRestants`, `enCoursRehab`, `remblaiTotal`, `remblaiRestant`, `reserveReelle`, `pureteReelle`, `estimationPurete`, `estimationReserve`, `permisEauStatut`, `permisEauExpireAt`).
   - `pieces_detachees`, `pieces_stock` (JSONB par `Famille:Gabarit`).
   - `frais_semaine_accumules`, `facture_en_attente`.
   - `tutorial_step` (`1` à `10`), `daily_missions_claimed` (JSONB des contrats quotidiens validés), `pending_event`.
   - `research_levels` (JSONB des 5 technologies R&D Niv. 0–5).
   - `vip_tokens`, `vip_until`, `vip_turbo_until`.
   - `updated_at`.

### Flotte, Marché Occasion & Locations
4. **`equipment_catalog`** : `id` (PK), `nom` (UNIQUE), `categorie` (10 familles), `gabarit` (`Petit`, `Moyen`, `Géant`), `prix_neuf`, `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `carburant_jour`, `usure_jour`, `pieces_panne`, `actif` (30 engins calibrés).
5. **`player_fleet`** : `id` (PK), `owner_id`, `catalog_id`, `nom`, `categorie`, `gabarit`, `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `vitesse_reglee_th`, `carburant_jour`, `usure_jour`, `pieces_panne`, `usure_actuelle`, `parcelle_index`, `statut` (`'ACTIF'`, `'EN_PANNE'`, `'EN_REPARATION'`, `'EN_VENTE'`, `'OFFRE_LOC'`, `'LOUE'`), `reparation_fin_at`, `reparation_grue_id`, `created_at`.
6. **`market_auctions`** : `id` (PK), `fleet_id`, `seller_id`, `mode_vente`, `prix_depart`, `prix_actuel`, `highest_bidder_id`, `expires_at`, `created_at`.
7. **`active_rentals`** : `id` (PK), `source_type`, `fleet_id`, `catalog_id`, `owner_id`, `renter_id`, `nom`, `categorie`, `gabarit` (migré dans `initDB()`), `prod_tonnes`, `vitesse_min_th`, `vitesse_max_th`, `vitesse_reglee_th`, `carburant_jour`, `usure_jour`, `loyer_jour`, `jours_restants` (clôturé automatiquement dès `<= 0`), `parcelle_index`, `statut`, `created_at`.
7 bis. **`parcel_leases`** : Baux de concessions entre PDG (`owner_id`, `renter_id`, `parcelle_index`, `royalty_pct`, `total_royalties_or`, `statut`), purgés automatiquement lors d'un Nouveau Monde (`worldSeasonEngine.js`).

### Bourse, Ventes d'Or & Banques
8. **`market_state`** : `id` (`1`), `cours_or`, `historique_cours` (JSONB), `cours_carburant`, `historique_carburant` (JSONB), `cours_eau`, `historique_eau` (JSONB), `taux_promoteur`, `historique_promoteur` (JSONB), `last_market_tick` (4h), `last_daily_tick` (`DATE` Paris), `last_hourly_tick`, `last_weekly_tick`.
9. **`clients_catalog`** : `id` (PK), `nom` (UNIQUE), `type_client`, `secteur`, `min_gr`, `max_gr`, `bonus_min`, `bonus_max`, `poids_apparition`, `actif` (10 clients internationaux).
10. **`market_clients`** : `id` (PK), `nom`, `type_client`, `secteur`, `demande_grammes`, `prix_base_gramme`, `marge_acceptee_max`, `expires_at`.
11. **`market_sell_orders`** : `id` (PK), `user_id`, `client_id`, `client_nom`, `quantite_grammes`, `quantite_vendue`, `prix_unitaire`, `marge_demandee`, `montant_net`, `statut` (`'EN_ATTENTE'`, `'VENDU'`, `'PARTIEL'`, `'REFUSE'`), `created_at`, `resolved_at`.
12. **`gold_market_listings`** : Annonces de vente d'or entre PDG (plancher verrouillé à `-remiseMaxVenteOrPct`, soit `-30 %` max du cours officiel).
13. **`player_loans`** & **`player_savings`** : Emprunts bancaires (plafond `ratioEndettementMax` = 33 % patrimoine net) et placements bloqués (7j / 14j).

### Consortiums, Social, VIP, Saisons & Administration
14. **`consortiums`**, **`consortium_members`**, **`consortium_applications`**, **`consortium_projects`**, **`consortium_project_contributions`**, **`consortium_logs`** : Alliances (Niv. 1 à 5), grades (`FONDATEUR`, `OFFICIER`, `MEMBRE`), recrutement ouvert/sur candidature, trésorerie commune, mégaprojets coopératifs en 4 étapes séquentielles et journal d'alliance.
15. **`game_chat_messages`** : Tchat natif (`canal_type` : `'GENERAL'`, `'ALLIANCE'`, `'PRIVE'`, `sender_id`, `recipient_id`, `consortium_id`, `contenu`, `is_read`, `created_at`).
16. **`forum_topics`** & **`forum_posts`** : Forum communautaire avec catégories, épinglage, verrouillage et statut résolu.
17. **`vip_transactions`** : Historique complet VIP (`user_id`, `type_tx` : `'STRIPE'`, `'ACHAT_BOUTIQUE'`, `'CONVERSION_OR'`, `'ADMIN'`, `stripe_session_id` UNIQUE, `montant_euros`, `jetons_delta`, `details`, `created_at`).
18. **`world_hall_of_fame`** : Archives du Top 10 des saisons mondiales précédentes.
19. **`game_settings`**, **`site_texts`**, **`player_logs`**, **`admin_logs`** : Paramètres globaux 100 % BDD, textes éditables et journaux d'activité.

---

## 2. Groupes de Variables dans `game_settings` (`getGameConfig()`)
- **Économie & Bourse :** `argentDepart`, `coursOrInitial/Min/Max`, `coursCarburantInitial/Min/Max`, `coursEauInitial/Min/Max`, `consoEauParTonneLavage`, `taxeMiniere`, `margeNegociationMax`, `remiseMaxVenteOrPct` (`0.30`), `nbClientsMarche`, `cycleMarcheHeures` (`4`), `impactOffreDemande`.
- **Prospection & Extraction :** `coutCarottage`, `vitesseForageMetresHeure`, `profondeurParNiveauMetres` (`100`), `profondeurMaxForagePetit/Moyen/Geant`, `tauxOuvertureFossePct` (`0.30`), `maxConcessionsActives` (`5`), `ratioSterilesDecapage` (`0.15`), `coeffSterilesPar100m`, `tonnesRemblaiParMetre` (`15`), `delaiNouveauFilonHeures` (`24`).
- **Orpaillage & Détecteurs :** `coutMineur`, `salaireMineurJour`, `prodMineurTonnes`, `coutDetecteur1/2/3`, `bonusDetecteur1/2/3Pct`.
- **Matériel, Occasion & Atelier :** `tauxRevisionUsurePct` (`0.35`), `dureeReparationPetitH/MoyenH/GeantH`, `ecartMaxNiveauOccasion` (`3`), `commissionBrocantePct`, `commissionLocationPdgPct`, `coeffLoyerJeu`, `dureeMaxLocationJours`, `usureLocataireMultiplicateur`, `prixPieceForage...Lavage`, `coeffPiecePetit/Moyen/Geant`.
- **RH & Cadres :** `conducteursRequisParEngin` (`2`), `enginsParMecano` (`3`), `ouvriersParChef` (`8`), `coutConducteur/Mecano/Chef/RecrutementCadre`, `salaireConducteurJour/MecanoJour/ChefJour/CadreJour`, `bonusTrombinoscopeCompletPct` (`0.15`), `malusManqueChefPct` (`0.20`), `usureSansMecanoMult` (`1.5`).
- **Banques & Prestige :** `ratioEndettementMax` (`0.33`), `tauxBanqueRegionale/Alpes/FondsAurifere`, `tauxEpargne7j/14j`, `penaliteRetardBanque`, `seuilPrestigePatrimoine`, `bonusOrParPointPrestigePct`, `tauxConservationNotorietePrestige`, `recompenseTutorielEtape`.
- **Consortiums, VIP, Monde & Bots :** `bonusAllianceOrParNiveauPct` (`0.02`), `bonusAllianceCarburantParNiveauPct` (`0.02`), `vipBonusConcessions` (`5`), `vipBonusVitesseForagePct`, `vipBonusOrPct`, `vipReductionUsurePct`, `vipReductionConsoPct`, `vipBonusTurboPct`, `vipReductionUsureExpressPct`, `vipMontantCaisseUrgenceBase`, `vipGrammesOrParJeton` (`50`), `vipPack1/2/3Euros`, `niveauSaturationMonde` (`10`), `seuilSaturationMondePct` (`0.70`), `botsActifs` (`1`), `nbBotsServeur` (`5`), `botsParticipationMarche` (`1`).
