const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL && (process.env.DATABASE_URL.includes('render.com') || process.env.DATABASE_URL.includes('neon.tech'))
        ? { rejectUnauthorized: false }
        : false
});

async function initDB() {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // 1. Utilisateurs
        await client.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username VARCHAR(50) UNIQUE NOT NULL,
                email VARCHAR(150) UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role VARCHAR(20) DEFAULT 'player',
                is_verified BOOLEAN DEFAULT FALSE,
                verification_code VARCHAR(10),
                reset_code VARCHAR(10),
                is_banned BOOLEAN DEFAULT FALSE,
                profile_region VARCHAR(80) DEFAULT '',
                profile_motto VARCHAR(140) DEFAULT '',
                profile_bio TEXT DEFAULT '',
                last_active_at TIMESTAMP DEFAULT NULL,
                register_ip VARCHAR(64) DEFAULT '',
                last_ip VARCHAR(64) DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_region VARCHAR(80) DEFAULT '';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_motto VARCHAR(140) DEFAULT '';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_bio TEXT DEFAULT '';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMP DEFAULT NULL;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS register_ip VARCHAR(64) DEFAULT '';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS last_ip VARCHAR(64) DEFAULT '';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS is_bot BOOLEAN DEFAULT FALSE;
        `);

        // 2. Mines & Entreprises des PDG
        await client.query(`
            CREATE TABLE IF NOT EXISTS mines (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                jour INTEGER DEFAULT 1,
                argent NUMERIC DEFAULT 15000,
                stock_or NUMERIC DEFAULT 0,
                mineurs INTEGER DEFAULT 5,
                foreuses INTEGER DEFAULT 1,
                conducteurs INTEGER DEFAULT 2,
                mecaniciens INTEGER DEFAULT 1,
                chefs_equipe INTEGER DEFAULT 1,
                cadres JSONB DEFAULT '[]',
                moral NUMERIC DEFAULT 80,
                usure NUMERIC DEFAULT 0,
                cadence NUMERIC DEFAULT 1.0,
                marketing_points NUMERIC DEFAULT 10,
                parcelle_active INTEGER DEFAULT 0,
                parcelles JSONB NOT NULL,
                pending_event JSONB DEFAULT NULL,
                tutorial_step INTEGER DEFAULT 1,
                pieces_detachees INTEGER DEFAULT 2,
                pieces_stock JSONB DEFAULT '{}',
                frais_semaine_accumules NUMERIC DEFAULT 0,
                facture_en_attente NUMERIC DEFAULT 0,
                facture_echeance_at TIMESTAMP DEFAULT NULL,
                detecteur_niveau INTEGER DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS detecteur_niveau INTEGER DEFAULT 0;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS facture_echeance_at TIMESTAMP DEFAULT NULL;
        `);

        // 3. État mondial de la Bourse & Horloge du serveur
        await client.query(`
            CREATE TABLE IF NOT EXISTS market_state (
                id INTEGER PRIMARY KEY DEFAULT 1,
                cours_or NUMERIC NOT NULL,
                historique_cours JSONB DEFAULT '[]',
                cours_carburant NUMERIC DEFAULT 1.85,
                historique_carburant JSONB DEFAULT '[]',
                last_market_tick TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                last_daily_tick DATE DEFAULT CURRENT_DATE,
                last_hourly_tick TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                last_weekly_tick TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS cours_carburant NUMERIC DEFAULT 1.85;
            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS historique_carburant JSONB DEFAULT '[]';
            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS cours_eau NUMERIC DEFAULT 2.40;
            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS historique_eau JSONB DEFAULT '[]';
        `);


        // 4. Catalogue d'acheteurs (géré en Admin)
        await client.query(`
            CREATE TABLE IF NOT EXISTS clients_catalog (
                id SERIAL PRIMARY KEY,
                nom VARCHAR(100) UNIQUE NOT NULL,
                type_client VARCHAR(30) DEFAULT 'Entreprise',
                secteur VARCHAR(50) NOT NULL,
                min_gr NUMERIC NOT NULL,
                max_gr NUMERIC NOT NULL,
                bonus_min NUMERIC NOT NULL,
                bonus_max NUMERIC NOT NULL,
                poids_apparition INTEGER DEFAULT 10,
                actif BOOLEAN DEFAULT TRUE
            );
            INSERT INTO clients_catalog (nom, type_client, secteur, min_gr, max_gr, bonus_min, bonus_max, poids_apparition) VALUES
                ('Comptoir Métaux Anvers', 'Entreprise', 'Négoce Discount', 600, 2800, -0.06, 0.04, 22),
                ('Affinerie Industrielle Ruhr', 'Entreprise', 'Métallurgie Lourde', 900, 4000, -0.06, 0.05, 20),
                ('Grossiste Lingots Francfort', 'Entreprise', 'Stockage Bancaire', 700, 3500, -0.06, 0.06, 20),
                ('Fonderie Économique Milan', 'Entreprise', 'Transformation', 400, 2000, -0.06, 0.03, 22),
                ('Consortium Approvisionnement Séoul', 'Entreprise', 'Composants Industriels', 1000, 4500, -0.06, 0.05, 18)
            ON CONFLICT (nom) DO NOTHING;
        `);

        // 5. Clients Acheteurs actifs sur le marché
        await client.query(`
            CREATE TABLE IF NOT EXISTS market_clients (
                id SERIAL PRIMARY KEY,
                nom VARCHAR(100) NOT NULL,
                type_client VARCHAR(30) DEFAULT 'Entreprise',
                secteur VARCHAR(50) NOT NULL,
                demande_grammes NUMERIC NOT NULL,
                prix_base_gramme NUMERIC NOT NULL,
                marge_acceptee_max NUMERIC NOT NULL,
                expires_at TIMESTAMP NOT NULL
            );
        `);

        // 6. Variables d'équilibrage (gérées en Admin)
        await client.query(`
            CREATE TABLE IF NOT EXISTS game_settings (
                key VARCHAR(60) PRIMARY KEY,
                value NUMERIC NOT NULL,
                label VARCHAR(150) NOT NULL
            );
            INSERT INTO game_settings (key, value, label) VALUES
                ('margeNegociationMax', 0.25, 'Marge maximale de négociation sur un client (0.25 = +25%)'),
                ('botsActifs', 1, 'Activer les Robots Joueurs de test sur le serveur (1 = Oui, 0 = Non)'),
                ('nbBotsServeur', 5, 'Nombre de Robots Joueurs actifs simultanément sur le serveur'),
                ('botsMaxServeur', 5, 'Nombre maximum de Robots Joueurs autorisés sur le serveur'),
                ('botsParticipationMarche', 1, 'Autoriser les Bots à vendre aux clients, enchérir et animer le marché (1 = Oui, 0 = Non)'),
                ('coutDetecteur1', 1500, 'Coût achat Détecteur VLF Niv. 1 (€)'),
                ('bonusDetecteur1Pct', 0.25, 'Bonus rendement orpaillage Détecteur Niv. 1 (0.25 = +25%)'),
                ('coutDetecteur2', 4500, 'Coût achat Détecteur Multi-Fréquences Niv. 2 (€)'),
                ('bonusDetecteur2Pct', 0.60, 'Bonus rendement orpaillage Détecteur Niv. 2 (0.60 = +60%)'),
                ('coutDetecteur3', 12000, 'Coût achat Détecteur Induction Pulsée Niv. 3 (€)'),
                ('bonusDetecteur3Pct', 1.00, 'Bonus rendement orpaillage Détecteur Niv. 3 (1.00 = +100%)'),
                ('coutDossierPermisEau', 1500, 'Frais de dossier demande de permis eau par parcelle (€)'),
                ('dureeInstructionPermisEauMin', 15, 'Durée instruction administrative permis eau (minutes)'),
                ('dureeValiditePermisEauHeures', 72, 'Durée de validité d un permis eau accordé (heures)'),
                ('delaiRejetPermisEauHeures', 2, 'Délai avant nouvelle demande après refus permis eau (heures)'),
                ('chanceBasePermisEauPct', 0.70, 'Chance de base acceptation permis eau (0.70 = 70%)'),
                ('bonusRsePermisEauPct', 0.25, 'Bonus acceptation permis eau avec Directeur RSE (0.25 = +25%)'),
                ('delaiPaiementFactureJours', 3, 'Délai accordé pour payer la facture hebdomadaire avant saisie automatique (jours)'),
                ('penaliteRetardFacturePct', 0.20, 'Majoration de pénalité en cas de saisie automatique après délai (0.20 = +20%)')
            ON CONFLICT (key) DO NOTHING;
        `);


        // 7. Textes éditables du site
        await client.query(`
            CREATE TABLE IF NOT EXISTS site_texts (
                key VARCHAR(50) PRIMARY KEY,
                title VARCHAR(200) NOT NULL,
                content TEXT NOT NULL
            );
        `);

        // 8. Logs Admin & Logs Joueurs
        await client.query(`
            CREATE TABLE IF NOT EXISTS admin_logs (
                id SERIAL PRIMARY KEY,
                admin_username VARCHAR(50) NOT NULL,
                action TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS player_logs (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                username VARCHAR(50) NOT NULL,
                category VARCHAR(30) DEFAULT 'MINE',
                details TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        // 9. Catalogue des engins neufs (géré en Admin)
        await client.query(`
            CREATE TABLE IF NOT EXISTS equipment_catalog (
                id SERIAL PRIMARY KEY,
                nom VARCHAR(100) UNIQUE NOT NULL,
                categorie VARCHAR(50) NOT NULL,
                gabarit VARCHAR(20) DEFAULT 'Moyen',
                prix_neuf NUMERIC NOT NULL,
                prod_tonnes NUMERIC NOT NULL,
                vitesse_min_th NUMERIC DEFAULT 30,
                vitesse_max_th NUMERIC DEFAULT 60,
                carburant_jour NUMERIC NOT NULL,
                usure_jour NUMERIC NOT NULL,
                pieces_panne INTEGER DEFAULT 1,
                actif BOOLEAN DEFAULT TRUE
            );
        `);

        // 10. Flotte individuelle de chaque PDG
        await client.query(`
            CREATE TABLE IF NOT EXISTS player_fleet (
                id SERIAL PRIMARY KEY,
                owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                catalog_id INTEGER REFERENCES equipment_catalog(id),
                nom VARCHAR(100) NOT NULL,
                categorie VARCHAR(50) NOT NULL,
                gabarit VARCHAR(20) DEFAULT 'Moyen',
                prod_tonnes NUMERIC NOT NULL,
                vitesse_min_th NUMERIC DEFAULT 30,
                vitesse_max_th NUMERIC DEFAULT 60,
                vitesse_reglee_th NUMERIC DEFAULT 45,
                carburant_jour NUMERIC NOT NULL,
                usure_jour NUMERIC NOT NULL,
                pieces_panne INTEGER DEFAULT 1,
                usure_actuelle NUMERIC DEFAULT 0,
                parcelle_index INTEGER DEFAULT 0,
                statut VARCHAR(30) DEFAULT 'ACTIF',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        // 11. Brocante & Enchères entre PDG
        await client.query(`
            CREATE TABLE IF NOT EXISTS market_auctions (
                id SERIAL PRIMARY KEY,
                fleet_id INTEGER REFERENCES player_fleet(id) ON DELETE CASCADE,
                seller_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                mode_vente VARCHAR(20) NOT NULL,
                prix_depart NUMERIC NOT NULL,
                prix_actuel NUMERIC NOT NULL,
                highest_bidder_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                expires_at TIMESTAMP NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        // 12. Offres et Contrats de Location (Parc officiel + entre PDG)
        await client.query(`
            CREATE TABLE IF NOT EXISTS active_rentals (
                id SERIAL PRIMARY KEY,
                source_type VARCHAR(20) NOT NULL,
                fleet_id INTEGER REFERENCES player_fleet(id) ON DELETE CASCADE,
                catalog_id INTEGER REFERENCES equipment_catalog(id),
                owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                renter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                nom VARCHAR(100) NOT NULL,
                categorie VARCHAR(50) NOT NULL,
                prod_tonnes NUMERIC NOT NULL,
                vitesse_min_th NUMERIC DEFAULT 30,
                vitesse_max_th NUMERIC DEFAULT 60,
                vitesse_reglee_th NUMERIC DEFAULT 45,
                carburant_jour NUMERIC NOT NULL,
                usure_jour NUMERIC NOT NULL,
                loyer_jour NUMERIC NOT NULL,
                jours_restants INTEGER NOT NULL,
                parcelle_index INTEGER DEFAULT 0,
                statut VARCHAR(20) DEFAULT 'DISPONIBLE',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        // 13. Emprunts Bancaires des PDG
        await client.query(`
            CREATE TABLE IF NOT EXISTS player_loans (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                banque_code VARCHAR(30) NOT NULL,
                banque_nom VARCHAR(100) NOT NULL,
                montant_emprunte NUMERIC NOT NULL,
                taux_interet NUMERIC NOT NULL,
                total_a_rembourser NUMERIC NOT NULL,
                restant_du NUMERIC NOT NULL,
                echeance_jour NUMERIC NOT NULL,
                duree_jours INTEGER NOT NULL,
                jours_restants INTEGER NOT NULL,
                statut VARCHAR(20) DEFAULT 'EN_COURS',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        // 14. Placements d'Épargne Bloquée (Certificats de dépôt)
        await client.query(`
            CREATE TABLE IF NOT EXISTS player_savings (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                banque_nom VARCHAR(100) NOT NULL,
                montant_place NUMERIC NOT NULL,
                taux_rendement NUMERIC NOT NULL,
                gain_final NUMERIC NOT NULL,
                duree_jours INTEGER NOT NULL,
                jours_restants INTEGER NOT NULL,
                statut VARCHAR(20) DEFAULT 'BLOQUE',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        // Vérification stricte que la base est bien configurée (sinon -> mode maintenance)
        const checkSettings = await client.query('SELECT COUNT(*) FROM game_settings');
        if (parseInt(checkSettings.rows.at(0).count) === 0) {
            throw new Error('Base de données non configurée : table game_settings vide.');
        }
        await client.query(`
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS niveau INTEGER DEFAULT 1;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS rang_entreprise INTEGER DEFAULT 1;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS prestige_points INTEGER DEFAULT 0;
            ALTER TABLE player_fleet ADD COLUMN IF NOT EXISTS reparation_fin_at TIMESTAMP;
            ALTER TABLE player_fleet ADD COLUMN IF NOT EXISTS reparation_grue_id INTEGER;
            ALTER TABLE player_fleet ADD COLUMN IF NOT EXISTS lot_id VARCHAR(64) DEFAULT NULL;
            ALTER TABLE player_fleet ADD COLUMN IF NOT EXISTS lot_nom VARCHAR(100) DEFAULT NULL;
            ALTER TABLE player_fleet ADD COLUMN IF NOT EXISTS lot_type VARCHAR(30) DEFAULT NULL;
            ALTER TABLE player_fleet ADD COLUMN IF NOT EXISTS panne_gravite INTEGER DEFAULT 0;
            ALTER TABLE player_fleet ADD COLUMN IF NOT EXISTS panne_motif VARCHAR(140) DEFAULT '';
            CREATE INDEX IF NOT EXISTS idx_player_fleet_lot ON player_fleet (owner_id, lot_id);
            INSERT INTO game_settings (key, value, label) VALUES
                ('dureeReparationPetitH', 1, 'Durée réparation panne gabarit Petit (heures)'),
                ('dureeReparationMoyenH', 2, 'Durée réparation panne gabarit Moyen (heures)'),
                ('dureeReparationGeantH', 4, 'Durée réparation panne gabarit Géant (heures)'),
                ('probaPanneOption1Pct', 0.55, 'Probabilité Panne Option 1 : pénalise uniquement l’engin (0.55 = 55%)'),
                ('probaPanneOption2Pct', 0.30, 'Probabilité Panne Option 2 : bloque tout le maillon/chaîne du secteur (0.30 = 30%)'),
                ('niveauMinBlocagePistePanne', 2, 'Niveau minimum du PDG pour déclencher Option 3 (blocage complet de la parcelle)'),
                ('coutRemorquagePisteEuros', 2500, 'Coût de base du remorquage d’urgence pour dégager une parcelle bloquée (€)'),
                ('delaiNouveauFilonHeures', 24, 'Délai réapparition nouveau filon après refus (heures)'),
                ('seuilPrestigePatrimoine', 10000000, 'Patrimoine de base requis pour changer de niveau (€)'),
                ('multiplicateurNiveauPrix', 1000, 'Multiplicateur des prix et gains par niveau (1000 = +3 zéros)'),
                ('bonusOrParPointPrestigePct', 0.002, 'Bonus rendement or par point de prestige (0.002 = +0.2%)'),
                ('tauxConservationNotorietePrestige', 0.25, 'Part de notoriété conservée au changement de niveau (0.25 = 25%)'),
                ('tonnesRemblaiParMetre', 15, 'Tonnes de remblai à déplacer par mètre de profondeur lors d’une réhabilitation'),
                ('coursEauInitial', 2.40, 'Cours initial de l’eau industrielle (€/m³)'),
                ('coursEauMin', 1.20, 'Plancher mondial du cours de l’eau (€/m³)'),
                ('coursEauMax', 5.50, 'Plafond mondial du cours de l’eau (€/m³)'),
                ('consoEauParTonneLavage', 2.5, 'Consommation d’eau au lavage (m³ par tonne lavée)'),
                ('multiplicateurSeuilNiveau', 2.5, 'Multiplicateur de trésorerie requise par niveau géologique'),
                ('profondeurParNiveauMetres', 100, 'Gain de profondeur par niveau géologique jusqu’à 1 000 m (m)'),
                ('coeffSterilesPar100m', 0.25, 'Surcroît de mort-terrain par tranche de 100 m de profondeur'),
                ('ecartMaxNiveauOccasion', 3, 'Écart maximal de niveaux autorisé pour revendre/louer entre PDG')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 15. Carnet d'Ordres de Vente d'Or (résolu toutes les 4h au prorata)
        await client.query(`
            CREATE TABLE IF NOT EXISTS market_sell_orders (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                client_id INTEGER REFERENCES market_clients(id) ON DELETE SET NULL,
                client_nom VARCHAR(100) NOT NULL,
                quantite_grammes NUMERIC NOT NULL,
                quantite_vendue NUMERIC DEFAULT 0,
                prix_unitaire NUMERIC NOT NULL,
                montant_net NUMERIC DEFAULT 0,
                marge_demandee NUMERIC NOT NULL,
                statut VARCHAR(20) DEFAULT 'EN_ATTENTE',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                resolved_at TIMESTAMP DEFAULT NULL
            );
            ALTER TABLE market_sell_orders ADD COLUMN IF NOT EXISTS quantite_vendue NUMERIC DEFAULT 0;
            ALTER TABLE market_sell_orders ADD COLUMN IF NOT EXISTS montant_net NUMERIC DEFAULT 0;
            ALTER TABLE market_sell_orders ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP DEFAULT NULL;
            ALTER TABLE market_sell_orders ADD COLUMN IF NOT EXISTS motif_resolution TEXT DEFAULT '';

            INSERT INTO game_settings (key, value, label) VALUES
                ('penalitePrixParPctExces', 8.0, 'Réduction de volume (%) par point de marge au-dessus du plafond client (8.0 = -8% par +1%)'),
                ('partMinVentePrixEleve', 0.10, 'Part minimale garantie d’une offre valide même au-dessus du budget client (0.10 = 10%)'),
                ('partStockOrDemandeClientsPct', 0.65, 'Part du stock mondial d’or en jeu ciblée par la demande cumulée des clients internationaux (0.65 = 65%)'),
                ('multMaxDemandeClients', 20.0, 'Multiplicateur maximal de demande des clients internationaux selon le stock mondial d’or')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 16. Saisons Mondiales & Panthéon (Nouveau Monde à saturation serveur)
        await client.query(`
            CREATE TABLE IF NOT EXISTS world_seasons (
                id SERIAL PRIMARY KEY,
                season_number INTEGER UNIQUE NOT NULL,
                region_name VARCHAR(120) NOT NULL,
                started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                ended_at TIMESTAMP DEFAULT NULL,
                is_active BOOLEAN DEFAULT TRUE
            );
            INSERT INTO world_seasons (season_number, region_name, is_active)
            VALUES (1, 'Bassin Alluvionnaire & Fosses Primaires', TRUE)
            ON CONFLICT (season_number) DO NOTHING;

            CREATE TABLE IF NOT EXISTS world_hall_of_fame (
                id SERIAL PRIMARY KEY,
                season_number INTEGER NOT NULL,
                region_name VARCHAR(120) NOT NULL,
                rank_position INTEGER NOT NULL,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                username VARCHAR(50) NOT NULL,
                niveau_atteint INTEGER NOT NULL,
                prestige_points INTEGER NOT NULL,
                patrimoine_final NUMERIC NOT NULL,
                recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            INSERT INTO game_settings (key, value, label) VALUES
                ('niveauSaturationMonde', 10, 'Niveau géologique cible pour considérer un PDG saturé (10 = 1 000 m)'),
                ('seuilSaturationMondePct', 0.70, 'Part des PDG actifs saturés déclenchant un Nouveau Monde (0.70 = 70%)'),
                ('minJoueursActifsSaturation', 3, 'Nombre minimum de PDG actifs requis pour déclencher la saturation auto')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 17. Consortiums / Alliances entre PDG & Mégaprojets Coopératifs
        await client.query(`
            CREATE TABLE IF NOT EXISTS consortiums (
                id SERIAL PRIMARY KEY,
                nom VARCHAR(80) UNIQUE NOT NULL,
                tag VARCHAR(8) UNIQUE NOT NULL,
                description TEXT DEFAULT '',
                leader_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                tresorerie NUMERIC DEFAULT 0,
                prestige_alliance INTEGER DEFAULT 0,
                niveau_alliance INTEGER DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            ALTER TABLE consortiums ADD COLUMN IF NOT EXISTS niveau_alliance INTEGER DEFAULT 1;

            CREATE TABLE IF NOT EXISTS consortium_members (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                consortium_id INTEGER REFERENCES consortiums(id) ON DELETE CASCADE,
                role VARCHAR(20) DEFAULT 'MEMBRE',
                contribution_euros NUMERIC DEFAULT 0,
                contribution_tonnes NUMERIC DEFAULT 0,
                joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS consortium_projects (
                id SERIAL PRIMARY KEY,
                consortium_id INTEGER REFERENCES consortiums(id) ON DELETE CASCADE,
                titre VARCHAR(120) NOT NULL,
                profondeur_metres INTEGER DEFAULT 900,
                objectif_euros NUMERIC NOT NULL,
                actuel_euros NUMERIC DEFAULT 0,
                recompense_totale NUMERIC NOT NULL,
                gain_prestige_alliance INTEGER DEFAULT 250,
                statut VARCHAR(20) DEFAULT 'EN_COURS',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                completed_at TIMESTAMP DEFAULT NULL
            );

            ALTER TABLE consortiums ADD COLUMN IF NOT EXISTS recrutement_ouvert BOOLEAN DEFAULT TRUE;

            ALTER TABLE consortium_projects ADD COLUMN IF NOT EXISTS construction_fin_at TIMESTAMP DEFAULT NULL;
            ALTER TABLE consortium_projects ADD COLUMN IF NOT EXISTS construction_total_ms BIGINT DEFAULT 0;
            ALTER TABLE consortium_projects ADD COLUMN IF NOT EXISTS boost_engins_count INTEGER DEFAULT 0;
            ALTER TABLE consortium_projects ADD COLUMN IF NOT EXISTS recompense_or_grammes NUMERIC DEFAULT 0;
            ALTER TABLE consortium_projects ADD COLUMN IF NOT EXISTS etape_actuelle INTEGER DEFAULT 1;
            ALTER TABLE consortium_projects ADD COLUMN IF NOT EXISTS etape_fin_at TIMESTAMP DEFAULT NULL;

            CREATE TABLE IF NOT EXISTS consortium_project_contributions (
                project_id INTEGER REFERENCES consortium_projects(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                montant_euros NUMERIC DEFAULT 0,
                PRIMARY KEY (project_id, user_id)
            );

            CREATE TABLE IF NOT EXISTS consortium_project_boosts (
                id SERIAL PRIMARY KEY,
                project_id INTEGER REFERENCES consortium_projects(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                fleet_id INTEGER REFERENCES player_fleet(id) ON DELETE CASCADE UNIQUE,
                reduction_pct NUMERIC DEFAULT 0.05,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS consortium_logs (
                id SERIAL PRIMARY KEY,
                consortium_id INTEGER REFERENCES consortiums(id) ON DELETE CASCADE,
                actor_name VARCHAR(50) NOT NULL,
                details TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS consortium_applications (
                id SERIAL PRIMARY KEY,
                consortium_id INTEGER REFERENCES consortiums(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                message TEXT DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (consortium_id, user_id)
            );

            INSERT INTO game_settings (key, value, label) VALUES
                ('coutCreationConsortium', 50000, 'Coût de création d’un Consortium / Alliance (€)'),
                ('maxMembresConsortium', 10, 'Capacité de base de PDG dans un Consortium (Niv. 1)'),
                ('bonusMembresParNiveauAlliance', 2, 'Places de membres supplémentaires par niveau d’Alliance'),
                ('bonusRoiMegaprojetPct', 0.35, 'Rendement net d’un mégaprojet de Consortium (0.35 = +35%)'),
                ('partTresorerieMegaprojetPct', 0.15, 'Part de l’objectif versée au coffre de l’Alliance à la fin d’un mégaprojet (0.15 = 15%)'),
                ('coutBaseNiveauAlliance', 250000, 'Coût de base en trésorerie d’Alliance pour passer au Niveau 2 (€)'),
                ('multCoutNiveauAlliance', 2.5, 'Multiplicateur de coût par niveau d’Alliance (Niv. 1 à 5)'),
                ('bonusAllianceOrParNiveauPct', 0.02, 'Bonus passif rendement d’or par niveau d’Alliance (0.02 = +2%/niv)'),
                ('bonusAllianceCarburantParNiveauPct', 0.02, 'Réduction passive carburant par niveau d’Alliance (0.02 = -2%/niv)'),
                ('bonusDonOrMegaprojetPct', 0.10, 'Bonus de valorisation lors d’un investissement en or sur un mégaprojet (0.10 = +10%)'),
                ('reductionTempsMegaprojetParEnginPct', 0.06, 'Réduction de durée de chantier par engin déployé sur le mégaprojet (0.06 = -6%)'),
                ('bonusOrMegaprojetGrammesBase', 150, 'Grammes d’or raffiné redistribués en plus des euros à la livraison d’un mégaprojet')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 18. Laboratoire R&D / Technologies Minières
        await client.query(`
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS research_levels JSONB DEFAULT '{}'::jsonb;

            INSERT INTO game_settings (key, value, label) VALUES
                ('coutBaseRecherche', 25000, 'Coût de base Niveau 1 d’une technologie R&D (€)'),
                ('multCoutRecherche', 2.2, 'Multiplicateur de coût par niveau R&D (Niv. 1 à 5)'),
                ('bonusRdLavagePct', 0.04, 'Bonus récupération or par niveau R&D Hydrométallurgie (0.04 = +4%)'),
                ('bonusRdCarburantPct', 0.05, 'Réduction carburant par niveau R&D Motorisation (0.05 = -5%)'),
                ('bonusRdEauPct', 0.08, 'Réduction consommation eau par niveau R&D Circuit Fermé (0.08 = -8%)'),
                ('bonusRdUsurePct', 0.06, 'Réduction usure engins par niveau R&D Alliages (0.06 = -6%)'),
                ('bonusRdForagePct', 0.07, 'Gain vitesse/coût forage par niveau R&D Géophysique (0.07 = -7%)')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 19. Marché de l'Or entre PDG (Vente Directe & Enchères) & Promoteur Express
        await client.query(`
            CREATE TABLE IF NOT EXISTS gold_market_listings (
                id SERIAL PRIMARY KEY,
                seller_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                mode_vente VARCHAR(20) NOT NULL,
                quantite_grammes NUMERIC NOT NULL,
                prix_depart NUMERIC NOT NULL,
                prix_actuel NUMERIC NOT NULL,
                highest_bidder_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                expires_at TIMESTAMP NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS gold_market_bids (
                id SERIAL PRIMARY KEY,
                listing_id INTEGER REFERENCES gold_market_listings(id) ON DELETE CASCADE,
                bidder_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                bidder_name VARCHAR(50) NOT NULL,
                montant NUMERIC NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_gold_market_bids_listing ON gold_market_bids (listing_id, id DESC);

            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS taux_promoteur_actuel NUMERIC DEFAULT 0.82;
            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS historique_promoteur JSONB DEFAULT '[]';

            INSERT INTO game_settings (key, value, label) VALUES
                ('promoteurRachatMinPct', 0.70, 'Taux minimum de rachat immédiat du Promoteur (0.70 = 70% du cours)'),
                ('promoteurRachatMaxPct', 0.95, 'Taux maximum de rachat immédiat du Promoteur (0.95 = 95% du cours)'),
                ('remiseMaxVenteOrPct', 0.30, 'Remise maximale autorisée sous le cours officiel lors de la vente d’or (0.30 = -30%)')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 20. Espace VIP & Boutique Stripe (100 % paramétrable en BDD)
        await client.query(`
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS vip_tokens INTEGER DEFAULT 0;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS vip_until TIMESTAMP DEFAULT NULL;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS vip_turbo_until TIMESTAMP DEFAULT NULL;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS vip_bot_mode INTEGER DEFAULT 0;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS vip_bot_until TIMESTAMP DEFAULT NULL;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS vip_bot_min_purete NUMERIC DEFAULT 3.0;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS vip_bot_paused BOOLEAN DEFAULT FALSE;
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS vip_bot_remaining_ms BIGINT DEFAULT 0;

            CREATE TABLE IF NOT EXISTS vip_transactions (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                type_tx VARCHAR(30) NOT NULL,
                stripe_session_id VARCHAR(200) UNIQUE DEFAULT NULL,
                montant_euros NUMERIC DEFAULT 0,
                jetons_delta INTEGER NOT NULL,
                details TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            INSERT INTO game_settings (key, value, label) VALUES
                ('vipPack1Euros', 4.99, 'Boutique Stripe Pack 1 : Prix (€)'),
                ('vipPack1Jetons', 100, 'Boutique Stripe Pack 1 : Jetons VIP crédités'),
                ('vipPack2Euros', 9.99, 'Boutique Stripe Pack 2 : Prix (€)'),
                ('vipPack2Jetons', 230, 'Boutique Stripe Pack 2 : Jetons VIP crédités'),
                ('vipPack3Euros', 24.99, 'Boutique Stripe Pack 3 : Prix (€)'),
                ('vipPack3Jetons', 650, 'Boutique Stripe Pack 3 : Jetons VIP crédités'),
                ('vipCoutPass30jJetons', 150, 'Boutique VIP : Coût du Pass VIP 30 jours (Jetons)'),
                ('vipBonusOrPct', 0.10, 'Pass VIP actif : Bonus rendement or (+10% = 0.10)'),
                ('vipReductionUsurePct', 0.15, 'Pass VIP actif : Réduction usure engins (-15% = 0.15)'),
                ('vipBonusConcessions', 5, 'Pass VIP actif : Concessions ouvertes supplémentaires (+5)'),
                ('vipBonusVitesseForagePct', 0.20, 'Pass VIP actif : Gain de vitesse de carottage (+20% = 0.20)'),
                ('vipReductionConsoPct', 0.05, 'Pass VIP actif : Réduction carburant et eau (-5% = 0.05)'),
                ('vipCoutTurbo24hJetons', 60, 'Boutique VIP : Coût Booster Turbo Extraction 24h (Jetons)'),
                ('vipBonusTurboPct', 0.20, 'Booster Turbo 24h : Bonus vitesse/rendement (+20% = 0.20)'),
                ('vipCoutPackPiecesJetons', 40, 'Boutique VIP : Coût Pack 5 Pièces Détachées de chaque gabarit (Jetons)'),
                ('vipCoutRevisionExpressJetons', 35, 'Boutique VIP : Coût Révision Express Atelier (Jetons)'),
                ('vipReductionUsureExpressPct', 25, 'Révision Express Atelier : Points d’usure retirés sur toute la flotte (25 = -25%)'),
                ('vipCoutCaisseUrgenceJetons', 50, 'Boutique VIP : Coût Caisse de Trésorerie d’Urgence (Jetons)'),
                ('vipMontantCaisseUrgenceBase', 25000, 'Caisse d’Urgence VIP : Montant de base crédité multiplié par le niveau (€)'),
                ('vipGrammesOrParJeton', 50, 'Conversion en jeu : Grammes d’or requis pour 1 Jeton VIP (0 = désactivé)'),
                ('vipCoutBotMode1Jetons', 50, 'Boutique VIP : Coût Contremaître IA Mode 1 Éco/Maintenance (Jetons)'),
                ('vipCoutBotMode2Jetons', 120, 'Boutique VIP : Coût Contremaître IA Mode 2 Standard/Exploitation (Jetons)'),
                ('vipCoutBotMode3Jetons', 250, 'Boutique VIP : Coût Contremaître IA Mode 3 Intégral/Autonome (Jetons)'),
                ('vipDureeBotJours', 7, 'Boutique VIP : Durée d’activation du Contremaître IA (jours)'),
                ('vipBotDefautMinPurete', 3.0, 'Contremaître IA Mode 3 : Teneur minimale par défaut pour accepter une fosse (g/t)'),
                ('botSuperTestActif', 1, 'Activer le Super-Robot de test Magnat_Omega_IA avec tous les boosts permanents (1 = oui, 0 = non)'),
                ('cycleRepartitionBotsMinutes', 60, 'Durée complète de répartition progressive des tours des Robots sur le serveur (minutes)'),
                ('intervalleTourBotsMinutes', 15, 'Intervalle automatique des Contremaîtres VIP des joueurs (minutes)'),
                ('vipMaxEnginsParLot', 300, 'Pass VIP : Nombre maximum d’engins regroupables dans un même lot ou chaîne'),
                ('vipMaxLotsActifs', 25, 'Pass VIP : Nombre maximum de lots/chaînes actifs simultanément par PDG')
            ON CONFLICT (key) DO NOTHING;
            UPDATE game_settings SET value = 300 WHERE key = 'vipMaxEnginsParLot' AND value < 300;
            CREATE INDEX IF NOT EXISTS idx_player_logs_cat_date ON player_logs (category, created_at DESC);
        `);

        // 21. Forum Communautaire, Entraide, Bugs & Guides Officiels
        await client.query(`
            CREATE TABLE IF NOT EXISTS forum_topics (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                author_name VARCHAR(50) NOT NULL,
                author_role VARCHAR(20) DEFAULT 'player',
                categorie VARCHAR(30) NOT NULL DEFAULT 'AIDE',
                titre VARCHAR(150) NOT NULL,
                contenu TEXT NOT NULL,
                statut VARCHAR(20) DEFAULT 'OUVERT',
                is_pinned BOOLEAN DEFAULT FALSE,
                replies_count INTEGER DEFAULT 0,
                last_reply_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS forum_posts (
                id SERIAL PRIMARY KEY,
                topic_id INTEGER REFERENCES forum_topics(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                author_name VARCHAR(50) NOT NULL,
                author_role VARCHAR(20) DEFAULT 'player',
                contenu TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        const checkForum = await client.query('SELECT COUNT(*) FROM forum_topics');
        if (parseInt(checkForum.rows.at(0).count, 10) === 0) {
            await client.query(`
                INSERT INTO forum_topics (author_name, author_role, categorie, titre, contenu, statut, is_pinned)
                VALUES
                ('Direction Gold Mine', 'admin', 'GUIDE', '📖 Bienvenue & Guide de Démarrage du PDG',
                 E'Bienvenue sur le Forum Officiel de Gold Mine !\n\n1. Commencez par affecter vos orpailleurs et vos premiers engins sur le Secteur A.\n2. Pour ouvrir un nouveau secteur : affectez au moins 1 Foreuse compatible sur la parcelle dans Prospection, puis lancez le Carottage (plus vous mettez de foreuses, plus le sondage est rapide).\n3. Une fois le filon découvert et ouvert, décapez le mort-terrain (Bulldozer + Excavatrice + Camion) puis activez les 7 maillons d’extraction.\n4. Pensez à recruter 2 conducteurs par engin roulant et 1 mécanicien par installation fixe dans l’onglet RH.',
                 'VERROUILLE', TRUE),
                ('Direction Gold Mine', 'admin', 'GUIDE', '⚙️ Équilibrer sa Chaîne de Production (7 Maillons)',
                 E'Pour maximiser votre rendement d’or sans surconsommer de carburant ni user vos machines inutilement :\n\n• Chaque secteur en exploitation fonctionne sur 7 étapes : Excavation → Transport → Chargement → Trémie → Convoyeur → Traitement → Lavage.\n• Le débit réel de votre mine est limité par l’étape la plus faible (le maillon limitant).\n• Ajustez la cadence (t/h) de chaque machine dans le panneau Chantier du secteur pour aligner tous les maillons au même débit !',
                 'VERROUILLE', TRUE),
                ('Direction Gold Mine', 'admin', 'BUG', '🐛 Comment signaler un bug efficacement ?',
                 E'Si vous rencontrez un problème en jeu, créez un nouveau sujet dans la rubrique "Signalement de Bug" en précisant :\n\n1. L’onglet ou le secteur concerné (ex: Prospection Secteur B, Bourse, RH...).\n2. L’action que vous veniez d’effectuer.\n3. Le message affiché ou le comportement constaté.\n\nL’équipe Admin passera le sujet en "✅ Résolu" dès que le correctif sera déployé !',
                 'VERROUILLE', TRUE)
            `);
        }

        // 21B. Missions de Carrière (1 à 10) & Contrats Quotidiens
        await client.query(`
            ALTER TABLE mines ADD COLUMN IF NOT EXISTS daily_missions_claimed TEXT DEFAULT '';

            INSERT INTO game_settings (key, value, label) VALUES
                ('recompenseContratQuotidienBase', 4500, 'Prime de base d’un contrat quotidien (€, multipliée par le niveau)'),
                ('bonusPrestigeContratQuotidien', 5, 'Points de Prestige gagnés par contrat quotidien validé'),
                ('bonusPrestigeMissionCarriere', 25, 'Points de Prestige bonus sur les missions de carrière (étapes 6 à 10)'),
                ('bonusJetonsMissionBase', 5, 'Base de Jetons VIP gagnés sur les missions de carrière 1 à 9 (multipliée par palier)'),
                ('bonusJetonsMissionFinale', 50, 'Jetons VIP offerts à l’achèvement de la Mission 10 (Magnat & Privilège VIP)')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 21C. Location de Parcelles / Concessions entre PDG avec Royalties sur la récolte
        await client.query(`
            CREATE TABLE IF NOT EXISTS parcel_leases (
                id SERIAL PRIMARY KEY,
                owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                owner_parcelle_index INTEGER NOT NULL,
                renter_id INTEGER REFERENCES users(id) ON DELETE SET NULL DEFAULT NULL,
                parcelle_nom VARCHAR(100) NOT NULL,
                profondeur_metres INTEGER DEFAULT 20,
                stade_initial VARCHAR(30) DEFAULT 'SONDEE',
                est_ouverte BOOLEAN DEFAULT FALSE,
                est_decapee BOOLEAN DEFAULT FALSE,
                steriles_total NUMERIC DEFAULT 0,
                steriles_restants NUMERIC DEFAULT 0,
                permis_eau_statut VARCHAR(30) DEFAULT NULL,
                permis_eau_expire_at TIMESTAMP DEFAULT NULL,
                reserve_initiale NUMERIC NOT NULL,
                reserve_restante NUMERIC NOT NULL,
                purete_reelle NUMERIC NOT NULL,
                royalty_pct NUMERIC NOT NULL,
                acompte_pct NUMERIC DEFAULT 0,
                acompte_euros NUMERIC DEFAULT 0,
                debit_min_th NUMERIC DEFAULT 0,
                total_royalties_or NUMERIC DEFAULT 0,
                statut VARCHAR(20) DEFAULT 'DISPONIBLE',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                rented_at TIMESTAMP DEFAULT NULL
            );
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS stade_initial VARCHAR(30) DEFAULT 'SONDEE';
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS est_sondee BOOLEAN DEFAULT FALSE;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS est_ouverte BOOLEAN DEFAULT FALSE;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS est_decapee BOOLEAN DEFAULT FALSE;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS steriles_total NUMERIC DEFAULT 0;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS steriles_restants NUMERIC DEFAULT 0;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS permis_eau_statut VARCHAR(30) DEFAULT NULL;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS permis_eau_expire_at TIMESTAMP DEFAULT NULL;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS acompte_pct NUMERIC DEFAULT 0;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS acompte_euros NUMERIC DEFAULT 0;
            ALTER TABLE parcel_leases ADD COLUMN IF NOT EXISTS debit_min_th NUMERIC DEFAULT 0;
            CREATE INDEX IF NOT EXISTS idx_parcel_leases_statut ON parcel_leases (statut, owner_id, renter_id);

            ALTER TABLE mines ADD COLUMN IF NOT EXISTS cadre_levels JSONB DEFAULT '{}'::jsonb;

            INSERT INTO game_settings (key, value, label) VALUES
                ('coutPubBandeauHeure', 500, 'Coût par heure de diffusion d’une annonce publicitaire sur le bandeau haut (€/h)'),
                ('royaltyParcelleMinPct', 0.05, 'Royalties minimum exigibles lors de la location d’une parcelle (0.05 = 5%)'),
                ('royaltyParcelleMaxPct', 0.50, 'Royalties maximum exigibles lors de la location d’une parcelle (0.50 = 50%)'),
                ('acompteParcelleMaxPct', 0.20, 'Acompte maximum exigible à la signature d’un bail sur la valeur estimée du gisement (0.20 = 20%)'),
                ('debitMinParcelleMaxTh', 500, 'Débit minimum maximum exigible lors de la location d’une parcelle (t/h)'),
                ('maxBauxParcellesLocataire', 3, 'Nombre maximum de parcelles louées simultanément par un PDG locataire'),
                ('multTonnageEnginParNiveau', 1.25, 'Multiplicateur de tonnage (t/h) des engins et du matériel par niveau (1.25 = +25%/niv)'),
                ('multReserveParNiveau', 1.50, 'Multiplicateur de réserve de minerai des parcelles par niveau (1.50 = +50%/niv)'),
                ('niveauxRdParNiveauJoueur', 5, 'Nombre de rangs R&D débloqués par niveau du PDG (5 = Rang 5 au Niv. 1, Rang 10 au Niv. 2)'),
                ('rangCadreParNiveauJoueur', 1, 'Rang maximal des cadres du Trombinoscope RH par niveau du PDG (1 = Rang 1 au Niv. 1, Rang 2 au Niv. 2)'),
                ('multCoutPromotionCadre', 2.0, 'Multiplicateur de coût pour promouvoir un cadre RH au rang supérieur (2.0 = x2 par rang)')
            ON CONFLICT (key) DO NOTHING;

            UPDATE game_settings SET value = 0.12 WHERE key = 'tauxOuvertureFossePct' AND value = 0.30;

            UPDATE player_fleet f
            SET prod_tonnes = ROUND((c.prod_tonnes * POWER(GREATEST(1, COALESCE((SELECT value FROM game_settings WHERE key = 'multTonnageEnginParNiveau'), 2.0)), GREATEST(1, COALESCE(m.niveau, 1)) - 1))::numeric, 1),
                vitesse_min_th = GREATEST(1, ROUND(c.vitesse_min_th * POWER(GREATEST(1, COALESCE((SELECT value FROM game_settings WHERE key = 'multTonnageEnginParNiveau'), 2.0)), GREATEST(1, COALESCE(m.niveau, 1)) - 1))),
                vitesse_max_th = GREATEST(2, ROUND(c.vitesse_max_th * POWER(GREATEST(1, COALESCE((SELECT value FROM game_settings WHERE key = 'multTonnageEnginParNiveau'), 2.0)), GREATEST(1, COALESCE(m.niveau, 1)) - 1))),
                vitesse_reglee_th = LEAST(
                    GREATEST(2, ROUND(c.vitesse_max_th * POWER(GREATEST(1, COALESCE((SELECT value FROM game_settings WHERE key = 'multTonnageEnginParNiveau'), 2.0)), GREATEST(1, COALESCE(m.niveau, 1)) - 1))),
                    GREATEST(
                        GREATEST(1, ROUND(c.vitesse_min_th * POWER(GREATEST(1, COALESCE((SELECT value FROM game_settings WHERE key = 'multTonnageEnginParNiveau'), 2.0)), GREATEST(1, COALESCE(m.niveau, 1)) - 1))),
                        ROUND(f.vitesse_reglee_th * (GREATEST(2, ROUND(c.vitesse_max_th * POWER(GREATEST(1, COALESCE((SELECT value FROM game_settings WHERE key = 'multTonnageEnginParNiveau'), 2.0)), GREATEST(1, COALESCE(m.niveau, 1)) - 1))) / GREATEST(1.0, f.vitesse_max_th)))
                    )
                )
            FROM equipment_catalog c, mines m
            WHERE f.catalog_id = c.id
              AND f.owner_id = m.user_id
              AND COALESCE(m.niveau, 1) > 1
              AND f.vitesse_max_th < GREATEST(2, ROUND(c.vitesse_max_th * POWER(GREATEST(1, COALESCE((SELECT value FROM game_settings WHERE key = 'multTonnageEnginParNiveau'), 2.0)), GREATEST(1, COALESCE(m.niveau, 1)) - 1)));
        `);

        // 22. Tchat Natif Intégré (Général, Alliance Consortium & Messages Privés)
        await client.query(`
            CREATE TABLE IF NOT EXISTS game_chat_messages (
                id SERIAL PRIMARY KEY,
                canal_type VARCHAR(20) NOT NULL DEFAULT 'GENERAL',
                consortium_id INTEGER REFERENCES consortiums(id) ON DELETE CASCADE DEFAULT NULL,
                sender_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                sender_name VARCHAR(50) NOT NULL,
                sender_role VARCHAR(20) DEFAULT 'player',
                sender_tag VARCHAR(12) DEFAULT NULL,
                sender_vip BOOLEAN DEFAULT FALSE,
                recipient_id INTEGER REFERENCES users(id) ON DELETE CASCADE DEFAULT NULL,
                recipient_name VARCHAR(50) DEFAULT NULL,
                contenu TEXT NOT NULL,
                is_read BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_game_chat_canal ON game_chat_messages (canal_type, consortium_id, id DESC);
            CREATE INDEX IF NOT EXISTS idx_game_chat_prive ON game_chat_messages (sender_id, recipient_id, id DESC);
        `);

        // 23. Peuplement automatique complet sur base vierge + Promotion Admin Suprême
        await client.query(`
            INSERT INTO game_settings (key, value, label) VALUES
                ('argentDepart', 75000, 'Trésorerie initiale d’un nouveau PDG (€)'),
                ('coursOrInitial', 60, 'Cours initial de l’or (€/g)'),
                ('coursOrMin', 45, 'Plancher mondial du cours de l’or (€/g)'),
                ('coursOrMax', 95, 'Plafond mondial du cours de l’or (€/g)'),
                ('coursCarburantInitial', 1.85, 'Cours initial du gazole industriel (€/L)'),
                ('coursCarburantMin', 1.20, 'Plancher mondial du gazole (€/L)'),
                ('coursCarburantMax', 3.20, 'Plafond mondial du gazole (€/L)'),
                ('coutCarottage', 400, 'Coût de base d’un carottage géologique (€)'),
                ('coutUniteMarketing', 1500, 'Coût d’une campagne marketing régionale (+10 pts) (€)'),
                ('seuilEtudeMarche', 25, 'Points de notoriété requis pour débloquer l’étude de marché'),
                ('taxeMiniere', 0.05, 'Taxe minière appliquée sur les ventes d’or (0.05 = 5%)'),
                ('coutMineur', 350, 'Coût d’embauche d’un orpailleur (€)'),
                ('salaireMineurJour', 120, 'Salaire journalier d’un orpailleur (€/j)'),
                ('prodMineurJour', 1.5, 'Tonnage extrait par jour et par orpailleur (t/j)'),
                ('coutConducteur', 600, 'Coût d’embauche d’un conducteur d’engin (€)'),
                ('salaireConducteurJour', 220, 'Salaire journalier d’un conducteur (€/j)'),
                ('coutMecano', 850, 'Coût d’embauche d’un mécanicien (€)'),
                ('salaireMecanoJour', 280, 'Salaire journalier d’un mécanicien (€/j)'),
                ('coutChef', 1000, 'Coût d’embauche d’un chef d’équipe (€)'),
                ('salaireChefJour', 350, 'Salaire journalier d’un chef d’équipe (€/j)'),
                ('conducteursRequisParEngin', 2, 'Conducteurs requis par engin roulant actif'),
                ('enginsParMecano', 3, 'Nombre d’engins roulants couverts par un mécanicien'),
                ('ouvriersParChef', 8, 'Nombre d’ouvriers encadrés par un chef d’équipe'),
                ('coutRecrutementCadre', 15000, 'Coût de recrutement d’un cadre de direction (€)'),
                ('salaireCadreJour', 800, 'Salaire journalier d’un cadre de direction (€/j)'),
                ('maxConcessionsActives', 5, 'Nombre maximum de concessions ouvertes simultanément'),
                ('tauxOuvertureFossePct', 0.12, 'Coût d’ouverture d’une fosse en % de la valeur estimée'),
                ('coutRehabilitationBase', 3500, 'Coût fixe de réhabilitation environnementale (€)'),
                ('coutRehabilitationParMetre', 150, 'Coût de réhabilitation par mètre de profondeur (€/m)'),
                ('bonusMarketingRehabilitation', 8, 'Points de notoriété gagnés après réhabilitation'),
                ('tauxRevisionUsurePct', 0.35, 'Coût de révision préventive en % du prix neuf'),
                ('tauxLoyerOfficielJourPct', 0.08, 'Loyer journalier location officielle en % du prix neuf'),
                ('commissionBrocantePct', 0.05, 'Commission prélevée sur les ventes entre PDG (0.05 = 5%)'),
                ('pasEnchereMinPct', 0.05, 'Pas minimum de surenchère (0.05 = +5%)'),
                ('cycleMarcheHeures', 4, 'Durée d’un cycle des clients internationaux (heures)'),
                ('ratioSterilesDecapage', 0.15, 'Ratio de stériles à décaper par rapport à la réserve'),
                ('tauxEpargne14jPct', 0.07, 'Rendement d’un placement d’épargne 14 jours (0.07 = +7%)'),
                ('prodMineurTonnes', 1.5, 'Tonnage extrait par jour et par orpailleur (t/j)'),
                ('usureMarketingJour', 0.02, 'Érosion quotidienne naturelle de la notoriété (0.02 = -2%/j)'),
                ('chanceEvenement', 0.15, 'Probabilité quotidienne d’un aléa de chantier (0.15 = 15%/j)'),
                ('coutRevision', 1200, 'Coût d’une révision générale de maintenance (€)'),
                ('coutPrime', 1000, 'Coût d’une prime collective au personnel (€)'),
                ('usureSansMecanoMult', 1.5, 'Multiplicateur d’usure en cas de manque de mécaniciens'),
                ('malusManqueChefPct', 0.20, 'Pénalité de productivité en cas de manque de chefs d’équipe (0.20 = -20%)'),
                ('bonusTrombinoscopeCompletPct', 0.15, 'Bonus de synergie lorsque les 6 cadres sont recrutés (0.15 = +15%)'),
                ('commissionLocationPdgPct', 0.08, 'Commission prélevée sur les loyers d’engins entre PDG (0.08 = 8%)'),
                ('usureLocataireMultiplicateur', 1.15, 'Multiplicateur d’usure d’un engin loué chez un autre PDG'),
                ('bonusMoralRehabilitation', 10, 'Gain de moral après réhabilitation écologique (%)'),
                ('vitesseForageMetresHeure', 5, 'Vitesse de base de carottage d’une foreuse (m/h)'),
                ('profondeurMaxForagePetit', 20, 'Profondeur max foreuse Petit au Niv. 1 (m)'),
                ('profondeurMaxForageMoyen', 40, 'Profondeur max foreuse Moyen au Niv. 1 (m)'),
                ('profondeurMaxForageGeant', 60, 'Profondeur max foreuse Géant au Niv. 1 (m)'),
                ('dureeEnchereDefautHeures', 4, 'Durée par défaut d’une vente ou enchère entre PDG (heures)'),
                ('dureeMaxEnchereHeures', 168, 'Durée maximale d’une vente ou enchère entre PDG (heures)'),
                ('recompenseTutorielEtape', 2500, 'Prime de base des Missions de Carrière (€)'),
                ('delaiRehabBailJours', 3, 'Délai accordé au locataire pour réhabiliter une parcelle épuisée (jours)'),
                ('malusNotorieteAbandonBail', 25, 'Perte de notoriété si un bail épuisé n’est pas réhabilité sous 3j'),
                ('malusPrestigeAbandonBail', 15, 'Perte de prestige si un bail épuisé n’est pas réhabilité sous 3j'),
                ('malusNotorieteParcelleNonRehab', 15, 'Perte de notoriété par parcelle non réhabilitée au changement de niveau')
            ON CONFLICT (key) DO NOTHING;

            UPDATE game_settings SET value = 75000 WHERE key = 'argentDepart';
            UPDATE mines SET marketing_points = 10 WHERE marketing_points::text = 'NaN' OR marketing_points IS NULL;
            UPDATE mines SET stock_or = 0 WHERE stock_or::text = 'NaN' OR stock_or IS NULL;
            UPDATE mines SET moral = 80 WHERE moral::text = 'NaN' OR moral IS NULL;

            INSERT INTO market_state (id, cours_or, historique_cours, cours_carburant, historique_carburant, cours_eau, historique_eau, taux_promoteur_actuel)
            VALUES (1, 60, '[60]'::jsonb, 1.85, '[1.85]'::jsonb, 2.40, '[2.40]'::jsonb, 0.82)
            ON CONFLICT (id) DO NOTHING;

            INSERT INTO site_texts (key, title, content) VALUES
                ('welcome', 'Bienvenue sur Gold Mine', 'Bâtissez votre empire aurifère : prospectez les filons, gérez votre flotte d’engins, négociez avec les acheteurs internationaux et dominez le classement mondial !'),
                ('banner', 'Phase de Test (Bêta) : Le jeu est en cours de test et peut être remis à zéro à tout moment.', 'Merci pour vos retours !')
            ON CONFLICT (key) DO NOTHING;

            INSERT INTO clients_catalog (nom, type_client, secteur, min_gr, max_gr, bonus_min, bonus_max, poids_apparition) VALUES
                ('Raffinerie Helvétique Genève', 'Entreprise', 'Raffinage Haute Pureté', 300, 1800, 0.00, 0.08, 25),
                ('Joaillerie Place Vendôme', 'Entreprise', 'Luxe & Joaillerie', 150, 900, 0.03, 0.12, 20),
                ('Hôtel des Monnaies Paris', 'Entreprise', 'Frappe Souveraine', 500, 2500, 0.02, 0.10, 18),
                ('Banque Centrale Réserve', 'Événementiel', 'Souverain', 500, 2500, 0.05, 0.15, 10),
                ('Fonds Souverain Abu Dhabi', 'Événementiel', 'Fonds d''Investissement', 800, 3000, 0.06, 0.16, 8),
                ('Fonderie Royale de Londres', 'Entreprise', 'Affinage & Lingots', 400, 2200, 0.00, 0.07, 22),
                ('Manufacture Horlogère Zurich', 'Entreprise', 'Haute Horlogerie', 200, 1100, 0.02, 0.11, 20),
                ('Trésorerie Impériale Tokyo', 'Événementiel', 'Réserve Nationale', 600, 2800, 0.04, 0.14, 12),
                ('Syndicat Joaillier de Milan', 'Entreprise', 'Orfèvrerie Fine', 250, 1400, 0.01, 0.09, 20),
                ('Fonds Souverain de Singapour', 'Événementiel', 'Fonds Souverain', 750, 3200, 0.05, 0.16, 9),
                ('Comptoir Métaux Anvers', 'Entreprise', 'Négoce Discount', 600, 2800, -0.06, 0.04, 22),
                ('Affinerie Industrielle Ruhr', 'Entreprise', 'Métallurgie Lourde', 900, 4000, -0.06, 0.05, 20),
                ('Grossiste Lingots Francfort', 'Entreprise', 'Stockage Bancaire', 700, 3500, -0.06, 0.06, 20),
                ('Fonderie Économique Milan', 'Entreprise', 'Transformation', 400, 2000, -0.06, 0.03, 22),
                ('Consortium Approvisionnement Séoul', 'Entreprise', 'Composants Industriels', 1000, 4500, -0.06, 0.05, 18)
            ON CONFLICT (nom) DO NOTHING;

            UPDATE clients_catalog SET bonus_min = -0.06 WHERE bonus_min = -0.05;

            INSERT INTO equipment_catalog (nom, categorie, gabarit, prix_neuf, prod_tonnes, vitesse_min_th, vitesse_max_th, carburant_jour, usure_jour, pieces_panne) VALUES
                ('Foreuse Portable S-10', 'Forage', 'Petit', 8000, 15, 5, 12, 35, 2.5, 1),
                ('Foreuse Hydraulique F-40', 'Forage', 'Moyen', 28000, 45, 15, 35, 95, 2.0, 2),
                ('Bulldozer D6 Chenilles', 'Décapage', 'Petit', 12000, 30, 10, 25, 55, 2.2, 1),
                ('Bulldozer Lourd D9T', 'Décapage', 'Moyen', 42000, 90, 30, 75, 140, 1.8, 2),
                ('Pelle Hydraulique 20T', 'Excavation', 'Petit', 14000, 35, 10, 25, 50, 2.2, 1),
                ('Pelle Minière 45T', 'Excavation', 'Moyen', 48000, 100, 30, 75, 130, 1.8, 2),
                ('Excavatrice Géante 120T', 'Excavation', 'Géant', 145000, 260, 80, 180, 320, 1.4, 3),
                ('Benne Articulée 15T', 'Transport', 'Petit', 11000, 35, 10, 25, 45, 2.3, 1),
                ('Tombereau Minier 40T', 'Transport', 'Moyen', 38000, 100, 30, 75, 115, 1.9, 2),
                ('Tombereau Géant 100T', 'Transport', 'Géant', 120000, 260, 80, 180, 290, 1.5, 3),
                ('Chargeuse sur Pneus L60', 'Chargement', 'Petit', 10000, 35, 10, 25, 40, 2.1, 1),
                ('Chargeuse Lourde L150', 'Chargement', 'Moyen', 34000, 100, 30, 75, 105, 1.7, 2),
                ('Chargeuse Minière L350', 'Chargement', 'Géant', 105000, 260, 80, 180, 260, 1.4, 3),
                ('Trémie Vibrante T-25', 'Trémie', 'Petit', 7500, 35, 10, 25, 20, 1.5, 1),
                ('Trémie Industrielle T-80', 'Trémie', 'Moyen', 24000, 100, 30, 75, 55, 1.3, 2),
                ('Trémie Haute Capacité T-200', 'Trémie', 'Géant', 75000, 260, 80, 180, 130, 1.1, 3),
                ('Convoyeur à Bande C-25', 'Convoyeur', 'Petit', 6500, 35, 10, 25, 18, 1.4, 1),
                ('Convoyeur Blindé C-80', 'Convoyeur', 'Moyen', 21000, 100, 30, 75, 48, 1.2, 2),
                ('Convoyeur Géant C-200', 'Convoyeur', 'Géant', 68000, 260, 80, 180, 115, 1.0, 3),
                ('Concasseur & Trommel P-25', 'Traitement', 'Petit', 13000, 35, 10, 25, 42, 2.0, 1),
                ('Unité de Concassage P-80', 'Traitement', 'Moyen', 44000, 100, 30, 75, 110, 1.7, 2),
                ('Complexe Broyage P-200', 'Traitement', 'Géant', 135000, 260, 80, 180, 270, 1.4, 3),
                ('Rampe de Lavage sluice L-25', 'Lavage', 'Petit', 9500, 35, 10, 25, 30, 1.8, 1),
                ('Table Gravimétrique L-80', 'Lavage', 'Moyen', 32000, 100, 30, 75, 80, 1.5, 2),
                ('Usine Hydro-Cyclone L-200', 'Lavage', 'Géant', 98000, 260, 80, 180, 195, 1.2, 3),
                ('Foreuse Profonde F-120', 'Forage', 'Géant', 85000, 120, 40, 95, 220, 1.6, 3),
                ('Bulldozer Géant D11R', 'Décapage', 'Géant', 125000, 240, 80, 180, 310, 1.5, 3),
                ('Grue Mobile Atelier 25T', 'Levage', 'Petit', 16000, 0, 1, 1, 25, 1.2, 1),
                ('Grue Tout-Terrain 60T', 'Levage', 'Moyen', 45000, 0, 1, 1, 60, 1.0, 2),
                ('Grue Portique Géante 150T', 'Levage', 'Géant', 115000, 0, 1, 1, 140, 0.9, 3),
                ('Niveleuse Compacte 140ch', 'Niveleuse', 'Petit', 13500, 20, 12, 25, 48, 2.0, 1),
                ('Niveleuse Articulée 220ch', 'Niveleuse', 'Moyen', 41000, 45, 25, 55, 120, 1.7, 2),
                ('Niveleuse Lourde 350ch', 'Niveleuse', 'Géant', 118000, 95, 55, 110, 275, 1.4, 3),
                ('Compacteur Monocylindre 10T', 'Compacteur', 'Petit', 11500, 20, 12, 25, 40, 1.9, 1),
                ('Compacteur Vibrant 18T', 'Compacteur', 'Moyen', 36000, 45, 25, 55, 105, 1.6, 2),
                ('Compacteur Lourd 28T', 'Compacteur', 'Géant', 98000, 95, 55, 110, 240, 1.3, 3),
                ('Débourbeur Rotatif Scrubber A-80', 'Traitement', 'Moyen', 52000, 100, 30, 75, 125, 1.7, 2),
                ('Séparateur Centrifuge Knelson A-80', 'Lavage', 'Moyen', 42000, 100, 30, 75, 95, 1.5, 2),
                ('Concasseur à Mâchoires & Broyeur Q-120', 'Traitement', 'Moyen', 68000, 110, 35, 85, 150, 1.8, 2),
                ('Table à Secousses Gravimétrique Q-120', 'Lavage', 'Moyen', 54000, 110, 35, 85, 110, 1.5, 2),
                ('Unité de Flottation Pyrite S-180', 'Traitement', 'Géant', 155000, 260, 80, 180, 290, 1.4, 3),
                ('Cuve de Lixiviation CIL S-180', 'Lavage', 'Géant', 125000, 260, 80, 180, 220, 1.2, 3),
                ('Concasseur Giratoire & Broyeur SAG C-250', 'Traitement', 'Géant', 195000, 280, 90, 200, 340, 1.4, 3),
                ('Usine d''Électrolyse Haute Pureté C-250', 'Lavage', 'Géant', 160000, 280, 90, 200, 260, 1.2, 3)
            ON CONFLICT (nom) DO NOTHING;

            ALTER TABLE equipment_catalog ADD COLUMN IF NOT EXISTS type_minerai VARCHAR(30) DEFAULT 'ALLUVIONNAIRE';
            ALTER TABLE player_fleet ADD COLUMN IF NOT EXISTS type_minerai VARCHAR(30) DEFAULT 'ALLUVIONNAIRE';

            UPDATE equipment_catalog SET type_minerai = 'ARGILEUX' WHERE nom LIKE '%Scrubber%' OR nom LIKE '%Knelson%';
            UPDATE equipment_catalog SET type_minerai = 'QUARTZ' WHERE nom LIKE '%Mâchoires%' OR nom LIKE '%Secousses%';
            UPDATE equipment_catalog SET type_minerai = 'SULFURE' WHERE nom LIKE '%Flottation%' OR nom LIKE '%Lixiviation%';
            UPDATE equipment_catalog SET type_minerai = 'CONGLOMERAT' WHERE nom LIKE '%Giratoire%' OR nom LIKE '%Électrolyse%';

            UPDATE player_fleet f
            SET type_minerai = COALESCE(c.type_minerai, 'ALLUVIONNAIRE')
            FROM equipment_catalog c
            WHERE f.catalog_id = c.id AND (f.type_minerai IS NULL OR f.type_minerai = 'ALLUVIONNAIRE');

            INSERT INTO game_settings (key, value, label) VALUES
                ('malusIncompatibiliteMineraiPct', 0.50, 'Réduction de rendement or si la machine de traitement ou lavage n’est pas adaptée au type de terre (0.50 = -50%)'),
                ('multUsureIncompatibiliteMinerai', 1.60, 'Multiplicateur d’usure des machines de traitement/lavage sur un mauvais type de terre (1.60 = +60% usure)')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 24. Holdings (Maisons-Mères), Filiales, Gouvernance (PDG/DG/DAF/DT), Dividendes, Frais & Votes Actionnaires
        await client.query(`
            CREATE TABLE IF NOT EXISTS holdings (
                id SERIAL PRIMARY KEY,
                nom VARCHAR(90) UNIQUE NOT NULL,
                ticker VARCHAR(8) UNIQUE NOT NULL,
                description TEXT DEFAULT '',
                founder_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                tresorerie NUMERIC DEFAULT 0,
                stock_or NUMERIC DEFAULT 0,
                est_cotee BOOLEAN DEFAULT FALSE,
                total_actions INTEGER DEFAULT 10000,
                prix_action NUMERIC DEFAULT 100,
                variation_24h_pct NUMERIC DEFAULT 0,
                taux_dividende_pct NUMERIC DEFAULT 0.20,
                frais_gestion_jour NUMERIC DEFAULT 2500,
                benefice_jour_courant NUMERIC DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS holding_subsidiaries (
                id SERIAL PRIMARY KEY,
                holding_id INTEGER REFERENCES holdings(id) ON DELETE CASCADE DEFAULT NULL,
                owner_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                pdg_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL DEFAULT NULL,
                nom VARCHAR(90) UNIQUE NOT NULL,
                specialisation VARCHAR(40) DEFAULT 'EXTRACTION',
                capital_social NUMERIC DEFAULT 100000,
                tresorerie NUMERIC DEFAULT 0,
                stock_or NUMERIC DEFAULT 0,
                capacite_tonnes_h NUMERIC DEFAULT 50,
                purete_moyenne NUMERIC DEFAULT 4.5,
                frais_gestion_jour NUMERIC DEFAULT 1200,
                est_cotee BOOLEAN DEFAULT FALSE,
                total_actions INTEGER DEFAULT 5000,
                prix_action NUMERIC DEFAULT 50,
                taux_dividende_pct NUMERIC DEFAULT 0.15,
                actif BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS holding_executives (
                id SERIAL PRIMARY KEY,
                holding_id INTEGER REFERENCES holdings(id) ON DELETE CASCADE DEFAULT NULL,
                subsidiary_id INTEGER REFERENCES holding_subsidiaries(id) ON DELETE CASCADE DEFAULT NULL,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                poste VARCHAR(30) NOT NULL,
                salaire_jour NUMERIC DEFAULT 1500,
                prime_benefice_pct NUMERIC DEFAULT 0.02,
                statut VARCHAR(20) DEFAULT 'ACTIF',
                appointed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS holding_shares (
                id SERIAL PRIMARY KEY,
                target_type VARCHAR(20) NOT NULL DEFAULT 'HOLDING',
                target_id INTEGER NOT NULL,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                actions_detenues INTEGER NOT NULL DEFAULT 0,
                prix_moyen_achat NUMERIC DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (target_type, target_id, user_id)
            );

            CREATE TABLE IF NOT EXISTS holding_proposals (
                id SERIAL PRIMARY KEY,
                target_type VARCHAR(20) NOT NULL DEFAULT 'HOLDING',
                target_id INTEGER NOT NULL,
                proposer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                type_decision VARCHAR(40) NOT NULL,
                titre VARCHAR(150) NOT NULL,
                payload JSONB DEFAULT '{}'::jsonb,
                voix_pour INTEGER DEFAULT 0,
                voix_contre INTEGER DEFAULT 0,
                statut VARCHAR(20) DEFAULT 'EN_COURS',
                expires_at TIMESTAMP NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS holding_votes (
                proposal_id INTEGER REFERENCES holding_proposals(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                choix VARCHAR(10) NOT NULL,
                poids_actions INTEGER NOT NULL,
                voted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (proposal_id, user_id)
            );

            CREATE TABLE IF NOT EXISTS holding_logs (
                id SERIAL PRIMARY KEY,
                holding_id INTEGER REFERENCES holdings(id) ON DELETE CASCADE DEFAULT NULL,
                subsidiary_id INTEGER REFERENCES holding_subsidiaries(id) ON DELETE CASCADE DEFAULT NULL,
                actor_name VARCHAR(50) NOT NULL,
                details TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            INSERT INTO game_settings (key, value, label) VALUES
                ('niveauMinCreationEntreprise', 3, 'Niveau minimum du PDG pour créer une Filiale / Entreprise secondaire'),
                ('coutCreationFiliale', 250000, 'Coût de création d’une Filiale minière (€)'),
                ('coutCreationHolding', 1000000, 'Coût de création d’une Maison-Mère / Holding (€)'),
                ('maxFilialesParJoueur', 8, 'Nombre maximum de Filiales détenues par un PDG ou une Holding'),
                ('fraisGestionJourFiliale', 1200, 'Frais de structure et gestion quotidiens par Filiale (€/j)'),
                ('fraisGestionJourHolding', 2500, 'Frais de structure et cotation quotidiens par Maison-Mère (€/j)'),
                ('partMaxFlottantBoursePct', 0.49, 'Part maximale du capital ouvrable aux investisseurs en Bourse (0.49 = 49%)'),
                ('taxeDividendesBoursePct', 0.10, 'Impôt prélevé sur les dividendes et plus-values boursières (0.10 = 10%)'),
                ('dureeVoteActionnairesHeures', 24, 'Durée d’un scrutin en Assemblée Générale des actionnaires (heures)')
            ON CONFLICT (key) DO NOTHING;
        `);

        // 25. Système de Parrainage, Récompenses & Classement Recruteurs
        await client.query(`
            ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code VARCHAR(24) UNIQUE DEFAULT NULL;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL DEFAULT NULL;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_rewarded BOOLEAN DEFAULT FALSE;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_rewarded_at TIMESTAMP DEFAULT NULL;

            UPDATE users
            SET referral_code = 'GM-' || UPPER(SUBSTRING(MD5(id::text || '-' || username) FROM 1 FOR 6))
            WHERE referral_code IS NULL OR referral_code = '';

            CREATE TABLE IF NOT EXISTS referral_logs (
                id SERIAL PRIMARY KEY,
                parrain_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                filleul_id INTEGER REFERENCES users(id) ON DELETE CASCADE UNIQUE,
                prime_parrain_euros NUMERIC DEFAULT 0,
                jetons_parrain INTEGER DEFAULT 0,
                prestige_parrain INTEGER DEFAULT 0,
                prime_filleul_euros NUMERIC DEFAULT 0,
                jetons_filleul INTEGER DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_referral_logs_parrain ON referral_logs (parrain_id, created_at DESC);

            INSERT INTO game_settings (key, value, label) VALUES
                ('parrainageActif', 1, 'Activer le système de parrainage entre PDG (1 = Oui, 0 = Non)'),
                ('parrainagePrimeParrainEuros', 25000, 'Prime en trésorerie versée au Parrain lors de la validation d’un filleul (€)'),
                ('parrainageJetonsParrain', 10, 'Jetons VIP crédités au Parrain lors de la validation d’un filleul'),
                ('parrainagePrestigeParrain', 15, 'Points de Prestige gagnés par le Parrain par filleul validé'),
                ('parrainagePrimeFilleulEuros', 15000, 'Bonus de bienvenue en trésorerie versé au Filleul validé (€)'),
                ('parrainageJetonsFilleul', 5, 'Jetons VIP de bienvenue crédités au Filleul validé'),
                ('parrainageJourFilleulRequis', 2, 'Jour d’exploitation minimum du filleul requis pour débloquer les primes (2 = Jour 2)'),
                ('maxDebitParcelleBaseTh', 150, 'Débit maximum de base par maillon sur une petite parcelle au Niveau 1 (t/h)'),
                ('multDebitParcelleMoyen', 1.5, 'Multiplicateur de débit maximum sur une parcelle de profondeur moyenne (1.5 = +50%)'),
                ('multDebitParcelleGeant', 2.2, 'Multiplicateur de débit maximum sur une grande parcelle profonde (2.2 = +120%)'),
                ('jacJeuId', 990, 'ID numérique officiel de Gold Mine sur Jeux-Alternatifs (990)'),
                ('voteRecompenseEuros', 10000, 'Prime en trésorerie créditée par vote quotidien validé (€)'),
                ('voteRecompenseJetons', 3, 'Jetons VIP crédités par vote quotidien validé'),
                ('voteRecompensePrestige', 5, 'Points de Prestige gagnés par vote quotidien validé'),
                ('longueurRouteBaseMetres', 150, 'Longueur de base de la piste d’accès à construire à l’ouverture d’une parcelle (m)'),
                ('multLongueurRouteParMetreProf', 5, 'Mètres de piste supplémentaires par mètre de profondeur de la parcelle (m/m)'),
                ('maxDebitRouteBaseMh', 60, 'Plafond réaliste d’avancement de piste au Niveau 1 (m/h, évolue avec multTonnageEnginParNiveau)'),
                ('ratioVitesseRouteBulldozer', 0.80, 'Conversion du débit d’un Bulldozer (t/h) en avancement de terrassement routier (m/h)')
            ON CONFLICT (key) DO NOTHING;
            UPDATE game_settings SET value = 990 WHERE key = 'jacJeuId' AND value = 0;
            CREATE TABLE IF NOT EXISTS player_votes (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                site_source VARCHAR(40) NOT NULL DEFAULT 'JEUX_ALTERNATIFS',
                vote_date DATE NOT NULL DEFAULT CURRENT_DATE,
                ip_voter VARCHAR(64) DEFAULT '',
                recompense_euros NUMERIC DEFAULT 0,
                recompense_jetons INTEGER DEFAULT 0,
                recompense_prestige INTEGER DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (user_id, site_source, vote_date)
            );
            CREATE INDEX IF NOT EXISTS idx_player_votes_date ON player_votes (vote_date DESC, user_id);

            -- 26. Quiz Automatique du Tchat Général (toutes les 15 min) & Banque de Questions Admin
            CREATE TABLE IF NOT EXISTS chat_quiz_questions (
                id SERIAL PRIMARY KEY,
                difficulte VARCHAR(30) NOT NULL DEFAULT 'Moyen',
                theme VARCHAR(60) NOT NULL DEFAULT 'Or & Géologie',
                question TEXT NOT NULL,
                reponse TEXT NOT NULL,
                actif BOOLEAN DEFAULT TRUE,
                times_asked INTEGER DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            ALTER TABLE chat_quiz_questions ADD COLUMN IF NOT EXISTS difficulte VARCHAR(30) NOT NULL DEFAULT 'Moyen';
            CREATE INDEX IF NOT EXISTS idx_chat_quiz_theme_actif ON chat_quiz_questions (actif, theme, difficulte);

            INSERT INTO site_texts (key, title, content) VALUES
                ('quiz_filter_theme', 'ALL', 'Thème actif du Quiz Tchat (ALL = Tous)'),
                ('quiz_filter_diff', 'ALL', 'Difficulté active du Quiz Tchat (ALL = Toutes)')
            ON CONFLICT (key) DO NOTHING;

            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS quiz_question_id INTEGER DEFAULT NULL;
            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS quiz_started_at TIMESTAMP DEFAULT NULL;
            ALTER TABLE market_state ADD COLUMN IF NOT EXISTS quiz_last_slot VARCHAR(32) DEFAULT '';

            INSERT INTO game_settings (key, value, label) VALUES
                ('quizTchatActif', 1, 'Activer le Quiz automatique toutes les 15 minutes dans le Tchat Général (1 = Oui, 0 = Non)'),
                ('quizRecompenseEuros', 2500, 'Prime en trésorerie créditée au gagnant d’une question du Quiz Tchat (€)'),
                ('quizRecompenseJetons', 1, 'Jetons VIP crédités au gagnant d’une question du Quiz Tchat'),
                ('quizRecompensePrestige', 2, 'Points de Prestige crédités au gagnant d’une question du Quiz Tchat')
            ON CONFLICT (key) DO NOTHING;

            INSERT INTO chat_quiz_questions (theme, question, reponse)
            SELECT * FROM (VALUES
                ('Or & Géologie', 'Quel est le symbole chimique de l’or dans le tableau périodique ?', 'Au'),
                ('Or & Géologie', 'Quel est le numéro atomique de l’or ?', '79'),
                ('Or & Géologie', 'Combien de carats correspond à de l’or pur à 99,9 % ?', '24|24 carats'),
                ('Or & Géologie', 'Quelle unité de masse anglo-saxonne (environ 31,103 g) sert de référence mondiale pour coter l’or ?', 'Once|Once troy|Troy ounce'),
                ('Or & Géologie', 'Comment appelle-t-on une masse d’or natif trouvée à l’état naturel dans une rivière ou un filon ?', 'Pepite|Une pepite|Pepite d or'),
                ('Or & Géologie', 'Quel nom donne-t-on à la technique artisanale utilisant une poêle conique pour laver les sables aurifères ?', 'Orpaillage|Batee|La batee'),
                ('Or & Géologie', 'Quelle est la densité approximative de l’or pur (en g/cm³, arrondie à l’entier) ?', '19|19,3|19.3'),
                ('Or & Géologie', 'Quel acide (mélange d’acide nitrique et d’acide chlorhydrique) est capable de dissoudre l’or ?', 'Eau regale|L eau regale'),
                ('Règles Gold Mine', 'Combien de maillons compose la chaîne industrielle d’extraction dans Gold Mine ?', '7|Sept'),
                ('Règles Gold Mine', 'Quel engin de levage est indispensable en atelier pour réparer un engin en panne ?', 'Grue|Une grue'),
                ('Règles Gold Mine', 'Combien de conducteurs faut-il recruter pour piloter un engin roulant à 100 % ?', '2|Deux'),
                ('Règles Gold Mine', 'Quel cadre de direction réduit les coûts de dossier du permis d’eau et de réhabilitation de 25 % ?', 'RSE|Directeur RSE'),
                ('Règles Gold Mine', 'Quel document administratif est obligatoire pour faire tourner le maillon Lavage industriel ?', 'Permis d eau|Permis eau|Permis d utilisation des eaux'),
                ('Histoire & Économie', 'Dans quel État américain a débuté la célèbre ruée vers l’or de 1848-1849 ?', 'Californie|La Californie'),
                ('Histoire & Économie', 'Dans quelle région canadienne s’est déroulée la célèbre ruée vers l’or de 1896 ?', 'Klondike|Yukon|Le Klondike|Le Yukon'),
                ('Histoire & Économie', 'Quel pays est aujourd’hui le premier producteur mondial d’or devant l’Australie et la Russie ?', 'Chine|La Chine'),
                ('Culture Générale', 'Quelle est la capitale de l’Australie ?', 'Canberra'),
                ('Culture Générale', 'Quel est le plus grand océan de la planète Terre ?', 'Pacifique|Ocean Pacifique|L ocean Pacifique'),
                ('Sciences', 'Quelle planète du Système solaire est surnommée la planète rouge ?', 'Mars'),
                ('Sciences', 'À quelle température (en °C) l’or pur entre-t-il en fusion ?', '1064|1064 degres')
            ) AS v(theme, question, reponse)
            WHERE NOT EXISTS (SELECT 1 FROM chat_quiz_questions LIMIT 1);
        `);

        await client.query('COMMIT');
        console.log('✅ Structure PostgreSQL propre initialisée avec succès.');
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('❌ Erreur initialisation DB (basculer en maintenance) :', err.message);
        throw err;
    } finally {
        client.release();
    }
}

module.exports = { pool, initDB };
