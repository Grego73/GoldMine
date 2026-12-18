const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const { getGameConfig, genererParcellesInitiales } = require('../config/gameConfig');

const NOMS_ROBOTS_BASE = [
    'Yukon_Bot',
    'Klondike_AI',
    'Sierra_Mining_Bot',
    'Alaska_Gold_Corp',
    'Eldorado_Auto',
    'Dawson_Digger_AI',
    'Bering_Gold_Bot',
    'CrippleCreek_AI',
    'Kalgoorlie_Bot',
    'Witwatersrand_AI'
];

async function assurerRobotsServeur(clientDb, nbCible) {
    const cible = Math.max(0, Math.min(20, parseInt(nbCible, 10) || 0));
    const existRes = await clientDb.query(
        `SELECT id, username FROM users WHERE is_bot = TRUE ORDER BY id ASC`
    );
    const actuels = existRes.rows;
    if (actuels.length >= cible) return actuels.slice(0, cible);

    const cfg = getGameConfig();
    const argentDepart = parseFloat(cfg.argentDepart) || 15000;
    const parcellesInit = JSON.stringify(genererParcellesInitiales());
    const hashDummy = await bcrypt.hash('BotSystemLocked#2026!', 8);

    const nomsPris = new Set(actuels.map(r => r.username));
    const nouveaux = [...actuels];

    for (let i = 0; nouveaux.length < cible; i++) {
        const base = i < NOMS_ROBOTS_BASE.length ? NOMS_ROBOTS_BASE.at(i) : `MineBot_${i + 1}`;
        let nomCandidat = base;
        let suffixe = 2;
        while (nomsPris.has(nomCandidat)) {
            nomCandidat = `${base}_${suffixe}`;
            suffixe += 1;
        }
        nomsPris.add(nomCandidat);

        const emailBot = `${nomCandidat.toLowerCase()}@bot.goldmine.local`;
        const uRes = await clientDb.query(
            `INSERT INTO users (username, email, password_hash, role, is_verified, is_bot, profile_region, profile_motto, last_active_at)
             VALUES ($1, $2, $3, 'player', TRUE, TRUE, 'Secteur Automatisé IA', 'Exploitation minière autonome de test', NOW())
             ON CONFLICT (username) DO UPDATE SET is_bot = TRUE, is_verified = TRUE
             RETURNING id, username`,
            [nomCandidat, emailBot, hashDummy]
        );
        const uRow = uRes.rows.at(0);
        if (!uRow) continue;

        await clientDb.query(
            `INSERT INTO mines (user_id, argent, parcelles)
             VALUES ($1, $2, $3::jsonb)
             ON CONFLICT (user_id) DO NOTHING`,
            [uRow.id, argentDepart, parcellesInit]
        );
        nouveaux.push(uRow);
    }

    return nouveaux;
}

async function executerTourBots(clientDbExterne = null) {
    const cfg = getGameConfig();
    if (Number(cfg.botsActifs) !== 1) return { active: false, botsProcessed: 0 };

    const nbBots = Math.max(0, Math.min(20, parseInt(cfg.nbBotsServeur, 10) || 0));
    if (nbBots <= 0) return { active: false, botsProcessed: 0 };

    const participerMarche = Number(cfg.botsParticipationMarche) === 1;
    const ownsClient = !clientDbExterne;
    const clientDb = clientDbExterne || await pool.connect();

    try {
        if (ownsClient) await clientDb.query('BEGIN');

        const bots = await assurerRobotsServeur(clientDb, nbBots);
        if (bots.length === 0) {
            if (ownsClient) await clientDb.query('COMMIT');
            return { active: true, botsProcessed: 0 };
        }

        const mktRes = await clientDb.query('SELECT cours_or, taux_promoteur_actuel FROM market_state WHERE id = 1');
        const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
        const tauxPromo = parseFloat(mktRes.rows.at(0)?.taux_promoteur_actuel) || 0.82;

        const catRes = await clientDb.query('SELECT * FROM equipment_catalog WHERE actif = TRUE ORDER BY prix_neuf ASC');
        const catalogue = catRes.rows;

        const clientsRes = participerMarche
            ? await clientDb.query('SELECT * FROM market_clients WHERE demande_grammes > 5 AND expires_at > NOW() ORDER BY prix_base_gramme DESC')
            : { rows: [] };
        const clientsDispos = clientsRes.rows;

        const coutMineur = parseFloat(cfg.coutMineur) || 350;
        const coutConducteur = parseFloat(cfg.coutConducteur) || 600;
        const coutMecano = parseFloat(cfg.coutMecano) || 850;
        const coutChef = parseFloat(cfg.coutChef) || 1000;
        const tauxRev = parseFloat(cfg.tauxRevisionUsurePct) || 0.35;
        const margeMax = parseFloat(cfg.margeNegociationMax) || 0.15;
        const taxeBase = parseFloat(cfg.taxeMiniere) || 0.05;

        for (let bIdx = 0; bIdx < bots.length; bIdx++) {
            const bot = bots.at(bIdx);
            const mineRes = await clientDb.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [bot.id]);
            if (mineRes.rows.length === 0) continue;

            const mine = mineRes.rows.at(0);
            let argent = parseFloat(mine.argent) || 0;
            let stockOr = parseFloat(mine.stock_or) || 0;
            let mineurs = parseInt(mine.mineurs, 10) || 0;
            let conducteurs = parseInt(mine.conducteurs, 10) || 0;
            let mecaniciens = parseInt(mine.mecaniciens, 10) || 0;
            let chefsEquipe = parseInt(mine.chefs_equipe, 10) || 0;
            let detecteur = parseInt(mine.detecteur_niveau, 10) || 0;
            let niveau = parseInt(mine.niveau, 10) || 1;
            let prestige = parseInt(mine.prestige_points, 10) || 0;
            let moral = Math.min(100, Math.max(65, (parseFloat(mine.moral) || 80) + 2));
            let parcelleActive = parseInt(mine.parcelle_active, 10) || 0;
            let factureAttente = parseFloat(mine.facture_en_attente) || 0;
            const parcelles = Array.isArray(mine.parcelles) ? mine.parcelles : genererParcellesInitiales();
            const actionsBot = [];

            // 1. Présence en ligne réaliste & règlement facture hebdomadaire
            await clientDb.query('UPDATE users SET last_active_at = NOW() WHERE id = $1', [bot.id]);
            if (factureAttente > 0 && argent >= factureAttente) {
                actionsBot.push(`Facture réglée (-${Math.round(factureAttente).toLocaleString()} €)`);
                argent -= factureAttente;
                factureAttente = 0;
            }

            // 2. Effectifs orpaillage & détecteur
            if (mineurs < 10 && argent > coutMineur * 4) {
                const ajout = Math.min(10 - mineurs, 2);
                mineurs += ajout;
                argent -= ajout * coutMineur;
                actionsBot.push(`+${ajout} mineur(s)`);
            }
            if (detecteur < 3) {
                const coutDet = parseFloat(cfg[`coutDetecteur${detecteur + 1}`]) || (1500 * (detecteur + 1));
                if (argent > coutDet * 2.5) {
                    detecteur += 1;
                    argent -= coutDet;
                    actionsBot.push(`Détecteur Niv.${detecteur} (-${Math.round(coutDet).toLocaleString()} €)`);
                }
            }

            // 3. Maintenance de la flotte existante (révision préventive & réparation pannes)
            const fleetRes = await clientDb.query('SELECT * FROM player_fleet WHERE owner_id = $1', [bot.id]);
            const flotte = fleetRes.rows;

            for (let fIdx = 0; fIdx < flotte.length; fIdx++) {
                const engin = flotte.at(fIdx);
                const usureAct = parseFloat(engin.usure_actuelle) || 0;
                const catItem = catalogue.find(c => Number(c.id) === Number(engin.catalog_id));
                const prixRef = catItem ? parseFloat(catItem.prix_neuf) : 5000;

                if (engin.statut === 'EN_PANNE') {
                    const coutRep = Math.round(prixRef * 0.15);
                    if (argent > coutRep * 1.5) {
                        argent -= coutRep;
                        await clientDb.query(
                            `UPDATE player_fleet SET statut = 'ACTIF', usure_actuelle = 10, reparation_fin_at = NULL WHERE id = $1`,
                            [engin.id]
                        );
                    }
                } else if (engin.statut === 'ACTIF' && usureAct >= 65) {
                    const coutRev = Math.round(prixRef * tauxRev * (usureAct / 100));
                    if (argent > coutRev * 2) {
                        argent -= coutRev;
                        await clientDb.query('UPDATE player_fleet SET usure_actuelle = 0 WHERE id = $1', [engin.id]);
                    }
                }
            }

            // 4. Ajustement RH pour couvrir la flotte
            const condRequis = flotte.length * (parseInt(cfg.conducteursRequisParEngin, 10) || 2);
            if (conducteurs < condRequis && argent > coutConducteur * 3) {
                const diffCond = Math.min(4, condRequis - conducteurs);
                conducteurs += diffCond;
                argent -= diffCond * coutConducteur;
            }
            const mecRequis = Math.ceil(flotte.length / (parseInt(cfg.enginsParMecano, 10) || 3)) + 1;
            if (mecaniciens < mecRequis && argent > coutMecano * 3) {
                mecaniciens += 1;
                argent -= coutMecano;
            }
            const totalOuvriers = mineurs + conducteurs + mecaniciens;
            const chefsRequis = Math.ceil(totalOuvriers / (parseInt(cfg.ouvriersParChef, 10) || 8));
            if (chefsEquipe < chefsRequis && argent > coutChef * 3) {
                chefsEquipe += 1;
                argent -= coutChef;
            }

            // 5. Développement de la flotte : compléter en priorité les 7 maillons de la chaîne d'extraction
            const MAILLONS_CHAINE = ['Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage'];
            const normCat = (cat) => {
                const c = (cat || '').toLowerCase();
                if (c.includes('transport')) return 'Transport';
                if (c.includes('charg')) return 'Chargement';
                if (c.includes('trém') || c.includes('trem')) return 'Trémie';
                if (c.includes('convoy')) return 'Convoyeur';
                if (c.includes('traitement')) return 'Traitement';
                if (c.includes('lavage')) return 'Lavage';
                if (c.includes('excav') || c.includes('pelle')) return 'Excavation';
                return cat || 'Autre';
            };
            const maillonsPresents = new Set(flotte.map(e => normCat(e.categorie)));
            const maillonsManquants = MAILLONS_CHAINE.filter(m => !maillonsPresents.has(m));

            if (catalogue.length > 0 && flotte.length < 18) {
                let candidat = null;
                for (const mManquant of maillonsManquants) {
                    candidat = catalogue.find(c => normCat(c.categorie) === mManquant && argent >= parseFloat(c.prix_neuf) * 1.15);
                    if (candidat) break;
                }
                if (!candidat && maillonsManquants.length === 0) {
                    candidat = catalogue.find(c => MAILLONS_CHAINE.includes(normCat(c.categorie)) && argent > parseFloat(c.prix_neuf) * 2.2);
                }

                if (candidat) {
                    const prixAchat = parseFloat(candidat.prix_neuf);
                    argent -= prixAchat;
                    maillonsPresents.add(normCat(candidat.categorie));
                    const vitesseInit = Math.round(((parseFloat(candidat.vitesse_min_th) || 30) + (parseFloat(candidat.vitesse_max_th) || 60)) / 2);
                    await clientDb.query(
                        `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                        [bot.id, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Moyen', candidat.prod_tonnes, candidat.vitesse_min_th, candidat.vitesse_max_th, vitesseInit, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
                    );
                    flotte.push({ categorie: candidat.categorie, nom: candidat.nom });
                    actionsBot.push(`Achat ${candidat.nom} [${normCat(candidat.categorie)}] (-${Math.round(prixAchat).toLocaleString()} €)`);
                }
            }

            // 6. Prospection, ouverture et bascule de toute la flotte vers le secteur suivant dès épuisement
            const fosseCourante = parcelles.at(parcelleActive);
            if (fosseCourante && (parseFloat(fosseCourante.reserveReelle) || 0) < 250) {
                const idxSuivant = parcelles.findIndex((p, i) => i !== parcelleActive && (parseFloat(p.reserveReelle) || 0) >= 250);
                if (idxSuivant >= 0) {
                    const fosseSuiv = parcelles.at(idxSuivant);
                    if (!fosseSuiv.estOuverte && argent > 10000) {
                        fosseSuiv.estSondee = true;
                        fosseSuiv.estOuverte = true;
                        fosseSuiv.estDecapee = true;
                        fosseSuiv.sterilesRestants = 0;
                        argent -= 5000;
                        actionsBot.push(`Ouverture Secteur ${String.fromCharCode(65 + idxSuivant)} (-5 000 €)`);
                    }
                    if (fosseSuiv.estOuverte) {
                        parcelleActive = idxSuivant;
                        await clientDb.query(
                            `UPDATE player_fleet SET parcelle_index = $1 WHERE owner_id = $2`,
                            [parcelleActive, bot.id]
                        );
                    }
                }
            }

            // 7. Vente d'or sur le marché réel (Clients Internationaux ou Promoteur Express)
            if (participerMarche && stockOr >= 25) {
                const qteAVendre = Math.floor(stockOr * 0.75);
                if (qteAVendre >= 10) {
                    const clientCible = clientsDispos.at(bIdx % Math.max(1, clientsDispos.length));
                    if (clientCible && parseFloat(clientCible.demande_grammes) >= qteAVendre) {
                        const margeBot = +((Math.random() * 0.08) - 0.02).toFixed(3);
                        const margeBornee = Math.max(-margeMax, Math.min(margeMax, margeBot));
                        const prixBase = parseFloat(clientCible.prix_base_gramme) || coursOr;
                        const prixU = +(prixBase * (1 + margeBornee)).toFixed(2);
                        stockOr -= qteAVendre;
                        await clientDb.query(
                            `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, prix_unitaire, marge_demandee, statut)
                             VALUES ($1, $2, $3, $4, $5, $6, 'EN_ATTENTE')`,
                            [bot.id, clientCible.id, clientCible.nom, qteAVendre, prixU, margeBornee]
                        );
                        actionsBot.push(`Offre ${qteAVendre}g à ${clientCible.nom} (${prixU} €/g)`);
                    } else {
                        const prixPromo = +(coursOr * tauxPromo).toFixed(2);
                        const brut = qteAVendre * prixPromo;
                        const net = +(brut * (1 - taxeBase)).toFixed(2);
                        stockOr -= qteAVendre;
                        argent += net;
                        actionsBot.push(`Vente Promoteur ${qteAVendre}g (+${Math.round(net).toLocaleString()} €)`);
                    }
                }
            }

            // 8. Progression de niveau géologique si le patrimoine atteint le seuil
            const seuilBase = parseFloat(cfg.seuilPrestigePatrimoine) || 10000000;
            const multNiv = parseFloat(cfg.multiplicateurSeuilNiveau) || 2.5;
            const patrimoine = argent + (stockOr * coursOr);
            const seuilRequis = Math.round(seuilBase * Math.pow(multNiv, Math.max(0, niveau - 1)));
            let niveauUpLog = '';
            if (patrimoine >= seuilRequis && niveau < 15) {
                niveau += 1;
                prestige += 100;
                niveauUpLog = `🏆 Passage au Niveau ${niveau}`;
            }

            const manquantsApres = MAILLONS_CHAINE.filter(m => !maillonsPresents.has(m));
            const etatChaineBot = manquantsApres.length === 0
                ? 'Chaîne 7/7 ✅'
                : `Chaîne ${7 - manquantsApres.length}/7 (Manque : ${manquantsApres.join(', ')})`;
            const detailActions = actionsBot.length > 0 ? `Actions : ${actionsBot.join(', ')} • ` : '';
            const resumeBot = [
                niveauUpLog,
                `${detailActions}Trésorerie : ${Math.round(argent).toLocaleString()} €`,
                `Coffre : ${Math.round(stockOr).toLocaleString()} g`,
                `Flotte : ${flotte.length} engin(s) (${etatChaineBot}) sur Secteur ${String.fromCharCode(65 + parcelleActive)}`
            ].filter(Boolean).join(' • ');

            await clientDb.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'BOT', $3)`,
                [bot.id, bot.username, `🤖 Tour IA exécuté — ${resumeBot}`]
            );

            await clientDb.query(
                `UPDATE mines SET argent = $1, stock_or = $2, mineurs = $3, conducteurs = $4, mecaniciens = $5, chefs_equipe = $6, detecteur_niveau = $7, niveau = $8, prestige_points = $9, moral = $10, parcelles = $11::jsonb, parcelle_active = $12, facture_en_attente = $13, updated_at = NOW()
                 WHERE user_id = $14`,
                [
                    +argent.toFixed(2),
                    +stockOr.toFixed(2),
                    mineurs,
                    conducteurs,
                    mecaniciens,
                    chefsEquipe,
                    detecteur,
                    niveau,
                    prestige,
                    moral,
                    JSON.stringify(parcelles),
                    parcelleActive,
                    +factureAttente.toFixed(2),
                    bot.id
                ]
            );
        }

        if (ownsClient) await clientDb.query('COMMIT');
        return { active: true, botsProcessed: bots.length };
    } catch (err) {
        if (ownsClient) await clientDb.query('ROLLBACK');
        console.error('Erreur executerTourBots :', err);
        throw err;
    } finally {
        if (ownsClient) clientDb.release();
    }
}

module.exports = { assurerRobotsServeur, executerTourBots };

