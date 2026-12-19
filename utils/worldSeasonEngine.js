const { calculerProfondeurSecteur } = require('../config/gameConfig');

const REGIONS_MONDIALES = [
    'Bassin Alluvionnaire & Fosses Primaires',
    'Bouclier Guyanais & Filons Profonds',
    'Craton Australien — Super Pit',
    'Cordillère des Andes — Haute Altitude',
    'Grand Nord Canadien — Pergélisol',
    'Désert de Kyzylkoum — Mégagisements'
];

function nomRegionPourSaison(numSaison) {
    const idx = (Math.max(1, parseInt(numSaison, 10) || 1) - 1) % REGIONS_MONDIALES.length;
    return REGIONS_MONDIALES.at(idx);
}

async function getEtatSaisonMondiale(db, cfg) {
    const saisonRes = await db.query(
        'SELECT * FROM world_seasons WHERE is_active = TRUE ORDER BY season_number DESC LIMIT 1'
    );
    const saison = saisonRes.rows.at(0) || {
        season_number: 1,
        region_name: REGIONS_MONDIALES.at(0),
        started_at: new Date()
    };

    const nivCible = Math.max(1, parseInt(cfg.niveauSaturationMonde, 10) || 10);
    const seuilPct = parseFloat(cfg.seuilSaturationMondePct) || 0.70;
    const minActifs = Math.max(1, parseInt(cfg.minJoueursActifsSaturation, 10) || 3);

    const statsRes = await db.query(`
        SELECT
            COUNT(*) AS total_actifs,
            COUNT(*) FILTER (WHERE COALESCE(m.niveau, 1) >= $1) AS total_satures
        FROM mines m
        JOIN users u ON u.id = m.user_id
        WHERE u.is_banned = FALSE
          AND m.updated_at >= NOW() - INTERVAL '14 days'
    `, [nivCible]);

    const totalActifs = parseInt(statsRes.rows.at(0).total_actifs, 10) || 0;
    const totalSatures = parseInt(statsRes.rows.at(0).total_satures, 10) || 0;
    const ratioSature = totalActifs > 0 ? +(totalSatures / totalActifs).toFixed(3) : 0;
    const estSature = totalActifs >= minActifs && ratioSature >= seuilPct;

    return {
        seasonNumber: parseInt(saison.season_number, 10) || 1,
        regionName: saison.region_name,
        startedAt: saison.started_at,
        niveauCible: nivCible,
        seuilPct,
        minActifs,
        totalActifs,
        totalSatures,
        ratioSature,
        estSature
    };
}

async function lancerNouveauMonde(clientDb, cfg, motif = 'Saturation mondiale atteinte') {
    const etat = await getEtatSaisonMondiale(clientDb, cfg);
    const mktRes = await clientDb.query('SELECT cours_or FROM market_state WHERE id = 1');
    const coursOr = mktRes.rows.length > 0 ? parseFloat(mktRes.rows.at(0).cours_or) : (parseFloat(cfg.coursOrInitial) || 60);

    // 1. Inscrire le Top 10 de la saison au Panthéon (Hall of Fame)
    const topRes = await clientDb.query(`
        SELECT u.id AS user_id, u.username, COALESCE(m.niveau, 1) AS niveau,
               COALESCE(m.prestige_points, 0) AS prestige_points,
               (m.argent + m.stock_or * $1) AS patrimoine
        FROM mines m
        JOIN users u ON u.id = m.user_id
        WHERE u.is_banned = FALSE
        ORDER BY COALESCE(m.niveau, 1) DESC, COALESCE(m.prestige_points, 0) DESC, (m.argent + m.stock_or * $1) DESC
        LIMIT 10
    `, [coursOr]);

    for (let i = 0; i < topRes.rows.length; i++) {
        const row = topRes.rows.at(i);
        await clientDb.query(
            `INSERT INTO world_hall_of_fame (season_number, region_name, rank_position, user_id, username, niveau_atteint, prestige_points, patrimoine_final)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [etat.seasonNumber, etat.regionName, i + 1, row.user_id, row.username, row.niveau, row.prestige_points, Math.round(parseFloat(row.patrimoine) || 0)]
        );
    }

    // 2. Clôturer la saison actuelle et ouvrir la suivante
    const prochaineSaison = etat.seasonNumber + 1;
    const prochaineRegion = nomRegionPourSaison(prochaineSaison);

    await clientDb.query('UPDATE world_seasons SET is_active = FALSE, ended_at = NOW() WHERE season_number = $1', [etat.seasonNumber]);
    await clientDb.query(
        'INSERT INTO world_seasons (season_number, region_name, is_active) VALUES ($1, $2, TRUE)',
        [prochaineSaison, prochaineRegion]
    );

    // 3. Réinitialiser collectivement toutes les exploitations pour le Nouveau Monde
    const argentDepart = parseFloat(cfg.argentDepart) || 15000;
    const usersRes = await clientDb.query('SELECT id, username FROM users WHERE is_banned = FALSE');

    await clientDb.query('DELETE FROM parcel_leases');
    await clientDb.query('DELETE FROM market_sell_orders');
    await clientDb.query('DELETE FROM gold_market_listings');
    await clientDb.query('DELETE FROM consortium_project_boosts');
    await clientDb.query('DELETE FROM consortium_projects');
    await clientDb.query('DELETE FROM market_auctions');
    await clientDb.query('DELETE FROM active_rentals');
    await clientDb.query('DELETE FROM player_fleet');
    await clientDb.query('DELETE FROM player_loans');
    await clientDb.query('DELETE FROM player_savings');

    const dureeValiditeH = parseFloat(cfg.dureeValiditePermisEauHeures) || 72;
    const expireSecteurA = new Date(Date.now() + dureeValiditeH * 3600 * 1000).toISOString();

    for (const u of usersRes.rows) {
        const nouvellesParcelles = new Array(12).fill(null).map((_, idx) => {
            const prof = calculerProfondeurSecteur(idx);
            return {
                id: idx,
                nom: `Secteur ${String.fromCharCode(65 + idx)}`,
                profondeurMetres: prof,
                reserveReelle: idx === 0 ? 1500 : (Math.floor(Math.random() * 2500) + 900),
                pureteReelle: idx === 0 ? 5.0 : +(Math.random() * 7.5 + 2.5).toFixed(1),
                estSondee: idx === 0,
                enCoursForage: false,
                forageFinAt: null,
                forageTotalMs: null,
                estOuverte: idx === 0,
                estDecapee: idx === 0,
                sterilesTotal: 0,
                sterilesRestants: 0,
                estimationPurete: idx === 0 ? 5.0 : null,
                estimationReserve: idx === 0 ? 1500 : null,
                permisEauStatut: idx === 0 ? 'ACCORDE' : 'AUCUN',
                permisEauInstructionFinAt: null,
                permisEauExpireAt: idx === 0 ? expireSecteurA : null,
                permisEauProchaineDemandeAt: null
            };
        });

        await clientDb.query(
            `UPDATE mines SET jour = 1, niveau = 1, rang_entreprise = 1, prestige_points = 0, argent = $1, stock_or = 0,
             mineurs = 5, foreuses = 0, conducteurs = 0, mecaniciens = 0, chefs_equipe = 0,
             cadres = '[]'::jsonb, research_levels = '{}'::jsonb, moral = 80, usure = 0, cadence = 1, marketing_points = 10,
             parcelle_active = 0, parcelles = $2, pending_event = NULL, pieces_detachees = 0,
             pieces_stock = '{}'::jsonb, frais_semaine_accumules = 0, facture_en_attente = 0, facture_echeance_at = NULL,
             detecteur_niveau = 0, updated_at = NOW()
             WHERE user_id = $3`,
            [argentDepart, JSON.stringify(nouvellesParcelles), u.id]
        );

        await clientDb.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [u.id, u.username, `🌍 NOUVEAU MONDE — SAISON ${prochaineSaison} (${prochaineRegion}) ! (${motif}) — Votre compagnie repart sur une nouvelle concession vierge !`]
        );
    }

    return {
        ancienneSaison: etat.seasonNumber,
        nouvelleSaison: prochaineSaison,
        regionName: prochaineRegion
    };
}

async function verifierEtBasculerSaisonAuto(clientDb, cfg) {
    const etat = await getEtatSaisonMondiale(clientDb, cfg);
    if (!etat.estSature) return null;
    return await lancerNouveauMonde(clientDb, cfg, `Saturation atteinte (${etat.totalSatures}/${etat.totalActifs} PDG au Niv. ${etat.niveauCible}+)`);
}

module.exports = {
    getEtatSaisonMondiale,
    lancerNouveauMonde,
    verifierEtBasculerSaisonAuto
};
