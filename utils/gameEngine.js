const { pool } = require('../config/db');
const { getGameConfig } = require('../config/gameConfig');
const { EVENTS_CATALOG } = require('../config/eventsCatalog');
const { calculerNouveauCoursEau, calculerCoutEauLavage } = require('./waterMarket');
const { verifierEtBasculerSaisonAuto } = require('./worldSeasonEngine');
const { calculerBonusRecherche } = require('./researchEngine');
const { executerTourBots, executerContremaitresVip } = require('./botPlayersEngine');

function tirerClientPondere(catalogue) {
    const totalPoids = catalogue.reduce((acc, c) => acc + (parseInt(c.poids_apparition) || 10), 0);
    let r = Math.random() * totalPoids;
    for (const item of catalogue) {
        r -= (parseInt(item.poids_apparition) || 10);
        if (r <= 0) return item;
    }
    return catalogue.at(0);
}
async function resoudreCarnetOrdres4h(clientDb, cfg) {
    const ordersRes = await clientDb.query(`
        SELECT o.*, u.username, m.marketing_points, m.cadres, m.niveau,
               c.demande_grammes, c.marge_acceptee_max
        FROM market_sell_orders o
        JOIN users u ON u.id = o.user_id
        JOIN mines m ON m.user_id = o.user_id
        LEFT JOIN market_clients c ON c.id = o.client_id
        WHERE o.statut = 'EN_ATTENTE'
        FOR UPDATE OF o, m
    `);

    if (ordersRes.rows.length === 0) return;

    const rankRes = await clientDb.query(`SELECT COALESCE(AVG(marketing_points), 10) AS moy FROM mines`);
    const moyMkt = parseFloat(rankRes.rows.at(0).moy) || 10;
    const taxeBase = parseFloat(cfg.taxeMiniere) || 0.08;

    // Regrouper les offres par client_id + niveau du PDG (concurrence cloisonnée par division de niveau)
    const parClient = {};
    for (const o of ordersRes.rows) {
        const cid = o.client_id || 0;
        const nivO = Math.min(10, Math.max(1, parseInt(o.niveau, 10) || 1));
        const cleGroupe = `${cid}_${nivO}`;
        if (!parClient[cleGroupe]) parClient[cleGroupe] = [];
        parClient[cleGroupe].push(o);
    }

    const penaliteParPct = parseFloat(cfg.penalitePrixParPctExces) || 8.0;
    const partMinGarantie = Math.max(0.05, Math.min(0.5, parseFloat(cfg.partMinVentePrixEleve) || 0.10));

    for (const cleGroupe of Object.keys(parClient)) {
        const offres = parClient[cleGroupe];
        const nivGroupe = Math.min(10, Math.max(1, parseInt(offres.at(0).niveau, 10) || 1));
        const multDemandeNiv = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0), nivGroupe - 1);
        const demandeClient = Math.round((parseFloat(offres.at(0).demande_grammes) || 0) * multDemandeNiv);
        const margeClientBase = parseFloat(offres.at(0).marge_acceptee_max) || 0;

        const valides = [];
        for (const o of offres) {
            const qte = parseFloat(o.quantite_grammes) || 0;
            const marge = parseFloat(o.marge_demandee) || 0;
            const myMkt = parseFloat(o.marketing_points) || 10;

            if (demandeClient <= 0 || qte <= 0) {
                const motifExp = 'Client expiré ou demande épuisée avant clôture (100% restitué).';
                await clientDb.query('UPDATE mines SET stock_or = stock_or + $1 WHERE user_id = $2', [qte, o.user_id]);
                await clientDb.query(
                    `UPDATE market_sell_orders SET statut = 'REFUSE', quantite_vendue = 0, montant_net = 0, motif_resolution = $1, resolved_at = NOW() WHERE id = $2`,
                    [motifExp, o.id]
                );
                continue;
            }

            // Bonus de notoriété : chaque tranche au-dessus de la moyenne élargit la tolérance et amortit les prix élevés
            const ratioMkt = myMkt / Math.max(10, moyMkt);
            const avantageMkt = Math.max(-0.02, Math.min(0.06, (ratioMkt - 1) * 0.03));
            const toleranceReelle = margeClientBase + avantageMkt;
            const excesPrix = Math.max(0, marge - toleranceReelle);

            let facteurAcceptationPrix = 1.0;
            if (excesPrix > 0) {
                const ptsExces = excesPrix * 100;
                const amortissementNotoriete = Math.max(0.55, Math.min(1.15, 1 / Math.sqrt(Math.max(0.5, ratioMkt))));
                const reduction = (ptsExces * (penaliteParPct / 100)) * amortissementNotoriete;
                facteurAcceptationPrix = Math.max(partMinGarantie, +(1 - reduction).toFixed(3));
            }

            const qteMaxAccepteePrix = Math.max(0.5, +(qte * facteurAcceptationPrix).toFixed(1));
            const poidsNotoriete = 1 + (myMkt / 35);
            const poidsPrix = excesPrix > 0 ? Math.max(0.25, facteurAcceptationPrix) : (1.15 - marge * 0.5);
            const score = qteMaxAccepteePrix * poidsNotoriete * Math.max(0.1, poidsPrix);

            valides.push({
                ...o,
                qte,
                marge,
                myMkt,
                margeClientBase,
                toleranceReelle,
                excesPrix,
                facteurAcceptationPrix,
                qteMaxAccepteePrix,
                score
            });
        }

        if (valides.length === 0) continue;

        const totalAcceptePrix = valides.reduce((acc, v) => acc + v.qteMaxAccepteePrix, 0);
        const totalProposeBrut = +(valides.reduce((acc, v) => acc + v.qte, 0)).toFixed(1);
        const nbOffresClient = valides.length;
        const margeMoyPct = Math.round((valides.reduce((acc, v) => acc + v.marge, 0) / Math.max(1, nbOffresClient)) * 100);
        const mktMoyClient = Math.round(valides.reduce((acc, v) => acc + v.myMkt, 0) / Math.max(1, nbOffresClient));
        const totalScore = valides.reduce((acc, v) => acc + v.score, 0) || 1;
        let resteClient = demandeClient;

        for (let i = 0; i < valides.length; i++) {
            const v = valides.at(i);
            let qteVendue = v.qteMaxAccepteePrix;
            let partageConcurrence = false;

            if (totalAcceptePrix > demandeClient) {
                partageConcurrence = true;
                qteVendue = i === valides.length - 1
                    ? Math.min(v.qteMaxAccepteePrix, +resteClient.toFixed(1))
                    : Math.min(v.qteMaxAccepteePrix, +((v.score / totalScore) * demandeClient).toFixed(1));
            }

            qteVendue = Math.max(0, Math.min(v.qte, +qteVendue.toFixed(1)));
            resteClient = Math.max(0, +(resteClient - qteVendue).toFixed(1));
            const qteNonVendue = Math.max(0, +(v.qte - qteVendue).toFixed(1));

            if (qteNonVendue > 0) {
                await clientDb.query('UPDATE mines SET stock_or = stock_or + $1 WHERE user_id = $2', [qteNonVendue, v.user_id]);
            }

            const pctVendu = v.qte > 0 ? Math.round((qteVendue / v.qte) * 100) : 0;
            const partDemandePct = demandeClient > 0 ? Math.round((qteVendue / demandeClient) * 100) : 0;
            const margeStr = `${v.marge >= 0 ? '+' : ''}${Math.round(v.marge * 100)}%`;
            const margeMoyStr = `${margeMoyPct >= 0 ? '+' : ''}${margeMoyPct}%`;
            const maxClientStr = `${v.margeClientBase >= 0 ? '+' : ''}${Math.round(v.margeClientBase * 100)}%`;
            const mktStr = `${Math.round(v.myMkt)} pts (moy. concurrents ${mktMoyClient} pts, serveur ${Math.round(moyMkt)} pts)`;
            const statsConcurrence = `📊 Concurrence sur ce client : ${nbOffresClient} offre(s) déposée(s) pour ${totalProposeBrut.toLocaleString()} g proposés (demande client : ${Math.round(demandeClient).toLocaleString()} g • marge moy. : ${margeMoyStr} • votre part : ${partDemandePct}% de la demande).`;

            let motifResolution = '';
            if (qteVendue <= 0) {
                motifResolution = `Demande client épuisée face à des concurrents ayant plus de notoriété (${mktStr}). ${v.qte}g restitués.\n${statsConcurrence}`;
            } else if (qteNonVendue <= 0) {
                motifResolution = `100% accepté : prix compétitif (${margeStr} vs budget ${maxClientStr}) & notoriété ${mktStr}.\n${statsConcurrence}`;
            } else if (v.excesPrix > 0 && partageConcurrence) {
                motifResolution = `Vendu à ${pctVendu}% : prix supérieur au budget client (${margeStr} vs ${maxClientStr}) + concurrence partagée selon votre notoriété (${mktStr}). ${qteNonVendue}g restitués.\n${statsConcurrence}`;
            } else if (v.excesPrix > 0) {
                motifResolution = `Vendu à ${pctVendu}% : tarif plus élevé que le budget client (${margeStr} vs ${maxClientStr}), volume maintenu à ${Math.round(v.facteurAcceptationPrix * 100)}% grâce à votre notoriété (${mktStr}). ${qteNonVendue}g restitués.\n${statsConcurrence}`;
            } else {
                motifResolution = `Vendu à ${pctVendu}% : forte demande sur ce client, partagé au prorata de votre notoriété (${mktStr}) et de votre tarif (${margeStr}). ${qteNonVendue}g restitués.\n${statsConcurrence}`;
            }

            let net = 0;
            if (qteVendue > 0) {
                const prixU = parseFloat(v.prix_unitaire) || 60;
                const brut = qteVendue * prixU;
                const hasDAF = Array.isArray(v.cadres) && v.cadres.includes('DAF');
                const taxe = brut * (hasDAF ? Math.max(0, taxeBase - 0.02) : taxeBase);
                net = +(brut - taxe).toFixed(2);

                await clientDb.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [net, v.user_id]);
                const detailLog = `💰 Vente de ${qteVendue}/${v.qte}g à ${v.client_nom} (${prixU} €/g, ${margeStr}) -> +${Math.round(net).toLocaleString()} € net • ${motifResolution}`;
                await clientDb.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [v.user_id, v.username, detailLog]
                );
            } else {
                await clientDb.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [v.user_id, v.username, `↩️ Offre non servie pour ${v.client_nom} : ${motifResolution}`]
                );
            }

            const statutFinal = qteVendue <= 0 ? 'REFUSE' : (qteNonVendue > 0 ? 'PARTIEL' : 'VENDU');
            await clientDb.query(
                `UPDATE market_sell_orders SET statut = $1, quantite_vendue = $2, montant_net = $3, motif_resolution = $4, resolved_at = NOW() WHERE id = $5`,
                [statutFinal, qteVendue, net, motifResolution, v.id]
            );
        }
    }
}

async function calculerDynamiqueMarche4h(clientDb, coursActuel, coursCarburantActuel, cfg) {
    const heuresCycle = Math.max(1, parseInt(cfg.cycleMarcheHeures, 10) || 4);
    const ventesRes = await clientDb.query(`
        SELECT details FROM player_logs
        WHERE category = 'FINANCE'
          AND details LIKE '💰 Vente de %'
          AND created_at >= NOW() - ($1 || ' hours')::INTERVAL
    `, [heuresCycle]);
    let orVendu4h = 0;
    for (const row of ventesRes.rows) {
        const match = row.details.match(/Vente de\s+(\d+(?:\.\d+)?)g/i);
        if (match) orVendu4h += parseFloat(match.at(1)) || 0;
    }

    const prodRes = await clientDb.query(`
        SELECT details FROM player_logs
        WHERE category = 'MINE'
          AND details LIKE '%Extraction horaire%'
          AND created_at >= NOW() - ($1 || ' hours')::INTERVAL
    `, [heuresCycle]);
    let orProduit4h = 0;
    for (const row of prodRes.rows) {
        const match = row.details.match(/\+(\d+(?:\.\d+)?)g d'or/i);
        if (match) orProduit4h += parseFloat(match.at(1)) || 0;
    }

    const achatsRes = await clientDb.query(`
        SELECT COUNT(*) AS nb FROM player_logs
        WHERE category IN ('MATERIEL', 'PROSPECTION')
          AND created_at >= NOW() - ($1 || ' hours')::INTERVAL
    `, [heuresCycle]);
    const nbAchats4h = parseInt(achatsRes.rows.at(0).nb) || 0;

    const inclureBots = Number(cfg.botsActifs) === 1;
    const stocksRes = await clientDb.query(`
        SELECT COALESCE(SUM(m.stock_or), 0) AS total_coffres
        FROM mines m JOIN users u ON u.id = m.user_id
        WHERE u.is_banned = FALSE
          AND ($1::boolean = TRUE OR COALESCE(u.is_bot, FALSE) = FALSE)
    `, [inclureBots]);
    const ordersEnCoursRes = await clientDb.query(`
        SELECT COALESCE(SUM(o.quantite_grammes), 0) AS total_ordres
        FROM market_sell_orders o JOIN users u ON u.id = o.user_id
        WHERE o.statut = 'EN_ATTENTE' AND u.is_banned = FALSE
    `);
    const listingsRes = await clientDb.query(`
        SELECT COALESCE(SUM(g.quantite_grammes), 0) AS total_annonces
        FROM gold_market_listings g JOIN users u ON u.id = g.seller_id
        WHERE u.is_banned = FALSE
    `);
    const catBaseRes = await clientDb.query(`
        SELECT COALESCE(SUM((min_gr + max_gr) / 2.0), 1000) AS demande_base_totale
        FROM clients_catalog WHERE actif = TRUE
    `);

    const totalCoffres = parseFloat(stocksRes.rows.at(0).total_coffres) || 0;
    const totalOrdres = parseFloat(ordersEnCoursRes.rows.at(0).total_ordres) || 0;
    const totalAnnonces = parseFloat(listingsRes.rows.at(0).total_annonces) || 0;
    const totalStockOr = +(totalCoffres + totalOrdres + totalAnnonces).toFixed(1);
    const demandeBaseCatalogue = Math.max(100, parseFloat(catBaseRes.rows.at(0).demande_base_totale) || 1000);

    const coursOrRef = parseFloat(cfg.coursOrInitial) || 60;
    const ratioVenteSurProd = orProduit4h > 0 ? (orVendu4h / orProduit4h) : (orVendu4h > 0 ? 1.2 : 0.8);
    const effetVentes = (0.85 - Math.min(2.0, ratioVenteSurProd)) * 0.025;
    const rappelMoyenneOr = ((coursOrRef - coursActuel) / coursOrRef) * 0.08;
    const aleaMarche = (Math.random() * 0.06) - 0.03;

    const variationTotale = Math.max(-0.07, Math.min(0.07, effetVentes + rappelMoyenneOr + aleaMarche));
    const nouveauCours = Math.max(
        cfg.coursOrMin || 35,
        Math.min(cfg.coursOrMax || 110, +(coursActuel * (1 + variationTotale)).toFixed(2))
    );

    const partStockCible = Math.max(0.1, parseFloat(cfg.partStockOrDemandeClientsPct) || 0.65);
    const multMaxClients = Math.max(1.0, parseFloat(cfg.multMaxDemandeClients) || 20.0);
    const ratioStockDemande = (totalStockOr * partStockCible) / demandeBaseCatalogue;
    const multDemande = +Math.max(1.0, Math.min(multMaxClients, ratioStockDemande)).toFixed(2);

    const carbRef = parseFloat(cfg.coursCarburantInitial) || 1.85;
    const carbMin = parseFloat(cfg.coursCarburantMin) || 1.10;
    const carbMax = parseFloat(cfg.coursCarburantMax) || 3.20;
    const rappelCarb = ((carbRef - coursCarburantActuel) / carbRef) * 0.10;
    const varCarb = (Math.random() * 0.08) - 0.04 + rappelCarb;
    const nouveauCoursCarburant = Math.max(carbMin, Math.min(carbMax, +(coursCarburantActuel * (1 + varCarb)).toFixed(2)));

    return { nouveauCours, nouveauCoursCarburant, multDemande, totalStockOr };
}

function getAncreCycleParisMs(heuresCycle) {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: false
    }).formatToParts(now);
    const get = (t) => parseInt(parts.find(p => p.type === t).value, 10);
    const y = get('year'), m = get('month') - 1, d = get('day');
    const hParis = get('hour') % 24;
    const hCycle = Math.floor(hParis / heuresCycle) * heuresCycle;

    // Calcul exact du décalage UTC <-> Europe/Paris
    const utcEquivalent = Date.UTC(y, m, d, hParis, get('minute'), get('second'));
    const offsetParisMs = utcEquivalent - Math.floor(now.getTime() / 1000) * 1000;
    return Date.UTC(y, m, d, hCycle, 0, 0) - offsetParisMs;
}

async function genererClientsMarche(clientDb, coursOr, cfg, multDemande = 1.0, forceRenouvellement = true) {
    const resCat = await clientDb.query('SELECT * FROM clients_catalog WHERE actif = TRUE ORDER BY id ASC');
    if (resCat.rows.length === 0) return;

    const heuresCycle = Math.max(1, parseInt(cfg.cycleMarcheHeures, 10) || 4);

    const msC = heuresCycle * 3600 * 1000;
    const expiresAt = new Date(getAncreCycleParisMs(heuresCycle) + msC);

    // Supprimer les clients retirés du catalogue Admin ET les éventuels doublons en base
    await clientDb.query(`DELETE FROM market_clients WHERE nom NOT IN (SELECT nom FROM clients_catalog WHERE actif = TRUE)`);
    await clientDb.query(`
        DELETE FROM market_clients a USING market_clients b
        WHERE a.id > b.id AND a.nom = b.nom
    `);

    for (const modele of resCat.rows) {
        const minGr = parseFloat(modele.min_gr) * multDemande;
        const maxGr = parseFloat(modele.max_gr) * multDemande;
        const demande = Math.round(minGr + Math.random() * (maxGr - minGr));

        const bMin = parseFloat(modele.bonus_min);
        const bMax = parseFloat(modele.bonus_max);
        const bonusPrix = bMin + Math.random() * (bMax - bMin);
        const prixBase = +(coursOr * (1 + bonusPrix)).toFixed(2);
        const margeMax = +(Math.random() * (cfg.margeNegociationMax || 0.15)).toFixed(3);

        const existRes = await clientDb.query('SELECT id FROM market_clients WHERE nom = $1', [modele.nom]);
        if (existRes.rows.length > 0) {
            if (forceRenouvellement) {
                await clientDb.query(
                    `UPDATE market_clients
                     SET type_client = $1, secteur = $2, demande_grammes = $3, prix_base_gramme = $4, marge_acceptee_max = $5, expires_at = $6
                     WHERE id = $7`,
                    [modele.type_client, modele.secteur, demande, prixBase, margeMax, expiresAt, existRes.rows.at(0).id]
                );
            }
        } else {
            await clientDb.query(
                `INSERT INTO market_clients (nom, type_client, secteur, demande_grammes, prix_base_gramme, marge_acceptee_max, expires_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [modele.nom, modele.type_client, modele.secteur, demande, prixBase, margeMax, expiresAt]
            );
        }
    }
}

async function resoudreEncheresExpirees(clientDb, cfg) {
    const expiredRes = await clientDb.query(`
        SELECT a.*, f.nom FROM market_auctions a
        LEFT JOIN player_fleet f ON f.id = a.fleet_id
        WHERE a.expires_at <= NOW()
        FOR UPDATE OF a
    `);

    for (const auc of expiredRes.rows) {
        if (auc.nom) {
            if (auc.mode_vente === 'ENCHERE' && auc.highest_bidder_id) {
                const prixFinal = parseFloat(auc.prix_actuel);
                const netVendeur = +(prixFinal * (1 - cfg.commissionBrocantePct)).toFixed(2);

                await clientDb.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [netVendeur, auc.seller_id]);
                await clientDb.query(`UPDATE player_fleet SET owner_id = $1, statut = 'ACTIF', parcelle_index = -1 WHERE id = $2`, [auc.highest_bidder_id, auc.fleet_id]);
            } else {
                await clientDb.query(`UPDATE player_fleet SET statut = 'ACTIF' WHERE id = $1`, [auc.fleet_id]);
            }

        }
        await clientDb.query('DELETE FROM market_auctions WHERE id = $1', [auc.id]);
    }

    const expiredGoldRes = await clientDb.query(`
        SELECT g.*, us.username AS seller_name, ub.username AS buyer_name
        FROM gold_market_listings g
        LEFT JOIN users us ON us.id = g.seller_id
        LEFT JOIN users ub ON ub.id = g.highest_bidder_id
        WHERE g.expires_at <= NOW()
        FOR UPDATE OF g
    `);

    const commPct = parseFloat(cfg.commissionBrocantePct) || 0.05;
    for (const lot of expiredGoldRes.rows) {
        const qte = parseFloat(lot.quantite_grammes) || 0;
        if (lot.mode_vente === 'ENCHERE' && lot.highest_bidder_id) {
            const prixFinal = parseFloat(lot.prix_actuel) || 0;
            const netVendeur = +(prixFinal * (1 - commPct)).toFixed(2);
            await clientDb.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [netVendeur, lot.seller_id]);
            await clientDb.query('UPDATE mines SET stock_or = stock_or + $1 WHERE user_id = $2', [qte, lot.highest_bidder_id]);
            const prixGrLot = qte > 0 ? +(prixFinal / qte).toFixed(2) : 0;
            await clientDb.query(
                `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire, montant_net, marge_demandee, statut, resolved_at)
                 VALUES ($1, NULL, $2, $3, $3, $4, $5, 0, 'VENDU', NOW())`,
                [lot.seller_id, `🔨 Enchère PDG (${lot.buyer_name || 'PDG'})`, qte, prixGrLot, netVendeur]
            );
            await clientDb.query(
                `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire, montant_net, marge_demandee, statut, resolved_at)
                 VALUES ($1, NULL, $2, $3, $3, $4, $5, 0, 'ACHAT_PDG', NOW())`,
                [lot.highest_bidder_id, `🔨 Achat Enchère (${lot.seller_name || 'PDG'})`, qte, prixGrLot, -prixFinal]
            );
            if (lot.seller_name) {
                await clientDb.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [lot.seller_id, lot.seller_name, `🔨 Enchère d'or remportée par ${lot.buyer_name || 'un PDG'} (${qte} g) : +${Math.round(netVendeur).toLocaleString()} € net !`]
                );
            }
            if (lot.buyer_name) {
                await clientDb.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [lot.highest_bidder_id, lot.buyer_name, `🪙 Lot d'or remporté aux enchères : +${qte} g ajoutés à votre coffre (${Math.round(prixFinal).toLocaleString()} €) !`]
                );
            }
        } else {
            await clientDb.query('UPDATE mines SET stock_or = stock_or + $1 WHERE user_id = $2', [qte, lot.seller_id]);
            if (lot.seller_name) {
                await clientDb.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [lot.seller_id, lot.seller_name, `↩️ Annonce d'or expirée sans preneur : ${qte} g restitués dans votre coffre.`]
                );
            }
        }
        await clientDb.query('DELETE FROM gold_market_listings WHERE id = $1', [lot.id]);
    }
}
async function executerCycleHoldingEtBourse(clientDb, cfg, heuresEcoulees = 0, estNouveauJour = false) {
    const mktRes = await clientDb.query(`SELECT cours_or FROM market_state WHERE id = 1`);
    const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || 60;

    // 1. Production horaire d'or des Filiales actives
    if (heuresEcoulees > 0) {
        const subsRes = await clientDb.query(`
            SELECT s.*,
                   EXISTS(SELECT 1 FROM holding_executives e WHERE e.holding_id = s.holding_id AND e.poste = 'DT' AND e.statut = 'ACTIF') AS has_dt
            FROM holding_subsidiaries s
            WHERE s.actif = TRUE
            FOR UPDATE OF s
        `);
        for (const sub of subsRes.rows) {
            const cap = parseFloat(sub.capacite_tonnes_h) || 50;
            const purete = parseFloat(sub.purete_moyenne) || 4.5;
            const bonusDt = sub.has_dt ? 1.15 : 1.0;
            const orProduit = +((cap * purete * 0.35 * bonusDt) * heuresEcoulees).toFixed(2);
            if (orProduit > 0) {
                await clientDb.query(`UPDATE holding_subsidiaries SET stock_or = stock_or + $1 WHERE id = $2`, [orProduit, sub.id]);
            }
        }
    }

    // 2. Clôture quotidienne : Frais de gestion, Salaires & Primes des dirigeants, Dividendes & Cotation Bourse
    if (estNouveauJour) {
        const taxeDivPct = Math.max(0, Math.min(0.50, parseFloat(cfg.taxeDividendesBoursePct) || 0.10));

        // 2a. Frais de gestion quotidiens des Filiales
        const allSubsRes = await clientDb.query(`SELECT id, tresorerie, frais_gestion_jour FROM holding_subsidiaries WHERE actif = TRUE FOR UPDATE`);
        for (const s of allSubsRes.rows) {
            const fraisS = parseFloat(s.frais_gestion_jour) || parseFloat(cfg.fraisGestionJourFiliale) || 1200;
            await clientDb.query(`UPDATE holding_subsidiaries SET tresorerie = tresorerie - $1 WHERE id = $2`, [fraisS, s.id]);
        }

        // 2b. Traitement quotidien de chaque Maison-Mère (Holding)
        const holdingsRes = await clientDb.query(`SELECT * FROM holdings FOR UPDATE`);
        for (const h of holdingsRes.rows) {
            const fraisH = parseFloat(h.frais_gestion_jour) || parseFloat(cfg.fraisGestionJourHolding) || 2500;
            let treso = (parseFloat(h.tresorerie) || 0) - fraisH;
            let benefJour = Math.max(0, (parseFloat(h.benefice_jour_courant) || 0) - fraisH);

            // Salaires & Primes sur bénéfices des joueurs nommés (PDG Filiale, DG, DAF, DT)
            const execsRes = await clientDb.query(`
                SELECT e.*, u.username
                FROM holding_executives e
                JOIN users u ON u.id = e.user_id
                WHERE e.holding_id = $1 AND e.statut = 'ACTIF'
            `, [h.id]);

            for (const ex of execsRes.rows) {
                const sal = Math.max(0, parseFloat(ex.salaire_jour) || 0);
                const prime = benefJour > 0 ? +(benefJour * (parseFloat(ex.prime_benefice_pct) || 0)).toFixed(2) : 0;
                const totalVerse = +(sal + prime).toFixed(2);
                if (totalVerse > 0 && treso >= totalVerse) {
                    treso -= totalVerse;
                    await clientDb.query(`UPDATE mines SET argent = argent + $1 WHERE user_id = $2`, [totalVerse, ex.user_id]);
                    await clientDb.query(
                        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                        [ex.user_id, ex.username, `👔 Rémunération Groupe [${h.ticker}] (${ex.poste}) : +${Math.round(totalVerse).toLocaleString()} € (salaire + prime).`]
                    );
                }
            }

            // Dividendes automatiques aux actionnaires si la Holding est cotée et rentable
            const tauxDiv = Math.max(0, Math.min(0.80, parseFloat(h.taux_dividende_pct) || 0));
            if (h.est_cotee && benefJour > 0 && tauxDiv > 0) {
                const enveloppeDiv = Math.min(treso * 0.5, +(benefJour * tauxDiv).toFixed(2));
                if (enveloppeDiv >= 100) {
                    const shRes = await clientDb.query(`
                        SELECT sh.user_id, sh.actions_detenues, u.username
                        FROM holding_shares sh
                        JOIN users u ON u.id = sh.user_id
                        WHERE sh.target_type = 'HOLDING' AND sh.target_id = $1 AND sh.actions_detenues > 0
                    `, [h.id]);
                    const totAct = Math.max(1, parseInt(h.total_actions, 10) || 10000);
                    treso -= enveloppeDiv;

                    for (const sh of shRes.rows) {
                        const brutDiv = enveloppeDiv * ((parseInt(sh.actions_detenues, 10) || 0) / totAct);
                        const netDiv = +(brutDiv * (1 - taxeDivPct)).toFixed(2);
                        if (netDiv >= 1) {
                            await clientDb.query(`UPDATE mines SET argent = argent + $1 WHERE user_id = $2`, [netDiv, sh.user_id]);
                            await clientDb.query(
                                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                                [sh.user_id, sh.username, `💸 Dividende boursier [${h.ticker}] : +${Math.round(netDiv).toLocaleString()} € net crédités (${sh.actions_detenues} actions).`]
                            );
                        }
                    }
                }
            }

            // Recalcul du cours boursier de l'action selon actifs consolidés
            const valSubsRes = await clientDb.query(`
                SELECT COALESCE(SUM(tresorerie + stock_or * $1 + capacite_tonnes_h * 5000), 0) AS val_subs
                FROM holding_subsidiaries WHERE holding_id = $2 AND actif = TRUE
            `, [coursOr, h.id]);
            const valSubs = parseFloat(valSubsRes.rows.at(0)?.val_subs) || 0;
            const valeurTotaleGroupe = Math.max(100000, treso + (parseFloat(h.stock_or) || 0) * coursOr + valSubs);
            const totActions = Math.max(1, parseInt(h.total_actions, 10) || 10000);
            const ancienPrix = Math.max(1, parseFloat(h.prix_action) || 100);
            const aleaBourse = 0.97 + Math.random() * 0.06;
            const nouveauPrix = Math.max(10, +((valeurTotaleGroupe / totActions) * aleaBourse).toFixed(2));
            const varPct = +(((nouveauPrix - ancienPrix) / ancienPrix) * 100).toFixed(2);

            await clientDb.query(
                `UPDATE holdings
                 SET tresorerie = $1,
                     benefice_jour_courant = 0,
                     prix_action = $2,
                     variation_24h_pct = $3
                 WHERE id = $4`,
                [+treso.toFixed(2), nouveauPrix, varPct, h.id]
            );
        }
    }
}

let _syncPromiseEnCours = null;
let _dernierTourVipAutoMs = 0;
let _dernierCycleVenteBotsMs = 0;
let _derniereMinuteSlotBots = -1;

async function synchroniserHorlogeServeur() {
    if (_syncPromiseEnCours) return _syncPromiseEnCours;
    _syncPromiseEnCours = executerSynchronisationHorloge().finally(() => {
        _syncPromiseEnCours = null;
    });
    return _syncPromiseEnCours;
}

async function executerSynchronisationHorloge() {
    const cfg = getGameConfig();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // 0. Résolution des enchères et annonces expirées
        await resoudreEncheresExpirees(client, cfg);

        // 0B. Finalisation des réparations en atelier terminées
        const repFiniesRes = await client.query(`
            UPDATE player_fleet f
            SET statut = 'ACTIF', usure_actuelle = 0, reparation_fin_at = NULL, reparation_grue_id = NULL
            FROM users u
            WHERE f.owner_id = u.id
              AND f.statut = 'EN_REPARATION'
              AND f.reparation_fin_at <= NOW()
            RETURNING f.owner_id, f.nom, u.username
        `);
        for (const rep of repFiniesRes.rows) {
            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'MATERIEL', $3)`,
                [rep.owner_id, rep.username, `✅ Réparation terminée en atelier : ${rep.nom} est remis en service à 0% d'usure !`]
            );
        }

        // 0C. Finalisation immédiate à la seconde près des réhabilitations écologiques & décapages terminés
        const mktTickRes = await client.query('SELECT last_hourly_tick FROM market_state WHERE id = 1');
        const dernierTickMs = mktTickRes.rows.at(0)?.last_hourly_tick
            ? new Date(mktTickRes.rows.at(0).last_hourly_tick).getTime()
            : Date.now();
        const heuresFracDepuisTick = Math.max(0, Math.min(1, (Date.now() - dernierTickMs) / 3600000));

        const rehabCheckRes = await client.query(`
            SELECT m.user_id, m.niveau, m.moral, m.marketing_points, m.cadres, m.parcelles, m.chefs_equipe, m.conducteurs, m.mecaniciens, u.username
            FROM mines m JOIN users u ON u.id = m.user_id
            WHERE u.is_banned = FALSE
              AND EXISTS (
                  SELECT 1 FROM jsonb_array_elements(m.parcelles) AS elem
                  WHERE COALESCE((elem->>'enCoursRehab')::boolean, FALSE) IS TRUE
                     OR COALESCE((elem->>'enRehabilitation')::boolean, FALSE) IS TRUE
                     OR ((elem->>'estSondee')::boolean IS TRUE AND (elem->>'estOuverte')::boolean IS TRUE AND (elem->>'estRouteConstruite')::boolean IS FALSE AND COALESCE((elem->>'routeRestanteMetres')::numeric, 0) > 0)
                     OR ((elem->>'estSondee')::boolean IS TRUE AND (elem->>'estDecapee')::boolean IS FALSE AND COALESCE((elem->>'sterilesRestants')::numeric, 0) > 0)
              )
            FOR UPDATE OF m
        `);
        for (const mr of rehabCheckRes.rows) {
            const parcs = Array.isArray(mr.parcelles) ? [...mr.parcelles] : [];
            const cadresR = Array.isArray(mr.cadres) ? mr.cadres : [];
            const hasRSER = cadresR.includes('RSE');
            const nivR = Math.max(1, parseInt(mr.niveau, 10) || 1);
            const multResNivR = Math.pow(parseFloat(cfg.multReserveParNiveau) || 2.5, nivR - 1);
            let moralR = parseFloat(mr.moral) || 80;
            let mktR = parseFloat(mr.marketing_points) || 10;
            let modifie = false;
            const secteursTermines = [];
            const secteursDecapes = [];
            const secteursRoutesFinies = [];
            const ratioBullRoute = parseFloat(cfg.ratioVitesseRouteBulldozer) || 0.80;
            const coeffNivR = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25), nivR - 1);
            const palierProfR = (nivR - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
            const maxPR = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palierProfR;
            const maxMR = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palierProfR;
            const multTailleR = (prof) => prof <= maxPR ? 1 : (prof <= maxMR ? (parseFloat(cfg.multDebitParcelleMoyen) || 1.5) : (parseFloat(cfg.multDebitParcelleGeant) || 2.2));

            const flRehabRes = await client.query(
                `SELECT parcelle_index, categorie, gabarit, vitesse_min_th, vitesse_max_th, vitesse_reglee_th FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index >= 0`,
                [mr.user_id]
            );
            const rentRehabRes = await client.query(
                `SELECT r.parcelle_index, r.categorie, COALESCE(c.gabarit, 'Moyen') AS gabarit, r.vitesse_min_th, r.vitesse_max_th, r.vitesse_reglee_th
                 FROM active_rentals r LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
                 WHERE r.renter_id = $1 AND r.statut = 'EN_COURS' AND r.parcelle_index >= 0`,
                [mr.user_id]
            );
            const enginsRehab = [...flRehabRes.rows, ...rentRehabRes.rows];
            const totOuvR = (parseInt(mr.conducteurs, 10) || 0) + (parseInt(mr.mecaniciens, 10) || 0);
            const chefsReqR = totOuvR > 0 ? Math.ceil(totOuvR / (parseInt(cfg.ouvriersParChef, 10) || 8)) : 0;
            const multChefR = (parseInt(mr.chefs_equipe, 10) || 0) < chefsReqR ? (1 - (parseFloat(cfg.malusManqueChefPct) || 0.20)) : 1.0;

            for (let i = 0; i < parcs.length; i++) {
                const p = parcs.at(i);
                if (!p) continue;

                let dDec = 0, dDecRoute = 0, dExc = 0, dTra = 0, dNiv = 0, dComp = 0;
                for (const e of enginsRehab) {
                    if (parseInt(e.parcelle_index, 10) !== i) continue;
                    const v = parseFloat(e.vitesse_reglee_th) || 0;
                    const c = (e.categorie || '').toLowerCase();
                    if (c.includes('décap') || c.includes('decap')) {
                        dDec += v;
                        const vMinB = parseFloat(e.vitesse_min_th) || 30;
                        const vMaxB = parseFloat(e.vitesse_max_th) || 75;
                        const gabB = (e.gabarit || 'Moyen').toLowerCase();
                        const rMinB = (gabB === 'petit' ? 12 : gabB.includes('g') ? 55 : 25) * coeffNivR;
                        const rMaxB = (gabB === 'petit' ? 25 : gabB.includes('g') ? 110 : 55) * coeffNivR;
                        const posB = vMaxB > vMinB ? Math.max(0, Math.min(1, (v - vMinB) / (vMaxB - vMinB))) : 1;
                        dDecRoute += rMinB + posB * (rMaxB - rMinB);
                    }
                    else if (c.includes('niveleus')) dNiv += v;
                    else if (c.includes('compact')) dComp += v;
                    else if (c.includes('transport')) dTra += v;
                    else if (!c.includes('forag') && !c.includes('levag') && !c.includes('grue') && !c.includes('charg') && !c.includes('trém') && !c.includes('trem') && !c.includes('convoy') && !c.includes('traitement') && !c.includes('lavage')) dExc += v;
                }
                const debitTrioInstant = Math.min(dDec, dExc, dTra) * multChefR;
                const plafondSecR = Math.max(20, Math.round((parseFloat(cfg.maxDebitRouteBaseMh) || 60) * coeffNivR * multTailleR(parseInt(p.profondeurMetres, 10) || 20)));
                const debitRouteInstantMh = Math.min(plafondSecR, Math.min(dDecRoute, dNiv, dComp) * multChefR);

                if (p.enCoursRehab || p.enRehabilitation) {
                    const finRehabMs = p.rehabFinAt ? new Date(p.rehabFinAt).getTime() : 0;
                    const remblaiRest = parseFloat(p.remblaiRestant) || 0;
                    const remblaiEstimeMaintenant = Math.max(0, remblaiRest - debitTrioInstant * heuresFracDepuisTick);

                    if ((finRehabMs > 0 && Date.now() >= finRehabMs) || remblaiRest <= 2 || remblaiEstimeMaintenant <= 0.5) {
                        const prof = parseInt(p.profondeurMetres, 10) || 20;
                        const gainMoral = parseFloat(cfg.bonusMoralRehabilitation) || 10;
                        const gainMktBase = parseFloat(cfg.bonusMarketingRehabilitation) || 8;
                        const gainMkt = hasRSER ? gainMktBase * 2 : gainMktBase;
                        moralR = Math.min(100, moralR + gainMoral);
                        mktR = +(mktR + gainMkt).toFixed(1);
                        secteursTermines.push(p.nom || `Secteur ${i + 1}`);
                        modifie = true;

                        const nouvelleParcelleVierge = {
                            id: i,
                            nom: p.nom,
                            profondeurMetres: prof,
                            reserveReelle: Math.round((Math.floor(Math.random() * 2500) + 900) * multResNivR),
                            pureteReelle: +(Math.random() * 7.5 + 2.5).toFixed(1),
                            estSondee: false,
                            enCoursForage: false,
                            forageFinAt: null,
                            forageTotalMs: null,
                            enCoursRehab: false,
                            enRehabilitation: false,
                            rehabFinAt: null,
                            rehabTotalMs: null,
                            remblaiTotal: 0,
                            remblaiRestant: 0,
                            estOuverte: false,
                            estDecapee: false,
                            sterilesTotal: 0,
                            sterilesRestants: 0,
                            estimationPurete: null,
                            estimationReserve: null
                        };
                        parcs[i] = nouvelleParcelleVierge;

                        if (p.isLeased && p.leaseId && p.ownerId) {
                            const leaseRes = await client.query('SELECT owner_parcelle_index, parcelle_nom FROM parcel_leases WHERE id = $1 FOR UPDATE', [p.leaseId]);
                            if (leaseRes.rows.length > 0) {
                                const oIdx = parseInt(leaseRes.rows.at(0).owner_parcelle_index, 10);
                                const oMineRes = await client.query('SELECT parcelles FROM mines WHERE user_id = $1 FOR UPDATE', [p.ownerId]);
                                const oParcs = Array.isArray(oMineRes.rows.at(0)?.parcelles) ? [...oMineRes.rows.at(0).parcelles] : [];
                                if (oParcs.at(oIdx)) {
                                    oParcs[oIdx] = { ...nouvelleParcelleVierge, id: oIdx, nom: oParcs.at(oIdx).nom || leaseRes.rows.at(0).parcelle_nom };
                                    await client.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(oParcs), p.ownerId]);
                                }
                                await client.query(`UPDATE parcel_leases SET statut = 'TERMINE', reserve_restante = 0 WHERE id = $1`, [p.leaseId]);
                                await client.query(
                                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`,
                                    [p.ownerId, p.ownerName || 'Propriétaire', `🌱 Bail terminé : ${leaseRes.rows.at(0).parcelle_nom} a été intégralement réhabilitée par ${mr.username} et vous est restituée vierge !`]
                                );
                            }
                            parcs[i]._retirerBailTermine = true;
                        }
                    }
                } else if (p.estSondee && p.estOuverte && p.estRouteConstruite === false && (parseFloat(p.routeRestanteMetres) || 0) > 0) {
                    const routeRest = parseFloat(p.routeRestanteMetres) || 0;
                    const routeEstimee = Math.max(0, routeRest - debitRouteInstantMh * heuresFracDepuisTick);
                    if (routeEstimee <= 0.05) {
                        parcs[i] = { ...p, estRouteConstruite: true, routeRestanteMetres: 0 };
                        secteursRoutesFinies.push(p.nom || `Secteur ${i + 1}`);
                        modifie = true;
                    }
                } else if (p.estSondee && p.estDecapee === false && (parseFloat(p.sterilesRestants) || 0) > 0) {
                    const sterilesRest = parseFloat(p.sterilesRestants) || 0;
                    const sterilesEstimes = Math.max(0, sterilesRest - debitTrioInstant * heuresFracDepuisTick);
                    if (sterilesEstimes <= 0.05) {
                        parcs[i] = { ...p, estDecapee: true, sterilesRestants: 0 };
                        secteursDecapes.push(p.nom || `Secteur ${i + 1}`);
                        modifie = true;
                    }
                }
            }

            if (modifie) {
                const parcsNettoyes = parcs.filter(sec => !sec || !sec._retirerBailTermine).map((sec, idxClean) => sec ? { ...sec, id: idxClean } : sec);
                await client.query(
                    `UPDATE mines SET parcelles = $1, moral = $2, marketing_points = $3 WHERE user_id = $4`,
                    [JSON.stringify(parcsNettoyes), moralR, mktR, mr.user_id]
                );
                if (secteursTermines.length > 0) {
                    await client.query(
                        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`,
                        [mr.user_id, mr.username, `🌱 Remise en état écologique terminée : ${secteursTermines.join(', ')} prêt(s) pour une nouvelle prospection !`]
                    );
                }
                if (secteursRoutesFinies.length > 0) {
                    await client.query(
                        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`,
                        [mr.user_id, mr.username, `🛣️ Construction de la piste d'accès terminée sur ${secteursRoutesFinies.join(', ')} : le chantier de décapage est désormais accessible !`]
                    );
                }
                if (secteursDecapes.length > 0) {
                    await client.query(
                        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`,
                        [mr.user_id, mr.username, `🚧 Décapage terminé sur ${secteursDecapes.join(', ')} : le filon aurifère est désormais prêt pour l'extraction !`]
                    );
                }
            }
        }

        // 0D. Instruction administrative des demandes de permis d'utilisation des eaux
        const permisCheckRes = await client.query(`
            SELECT m.user_id, m.marketing_points, m.cadres, m.parcelles, u.username
            FROM mines m JOIN users u ON u.id = m.user_id
            WHERE u.is_banned = FALSE
              AND EXISTS (
                  SELECT 1 FROM jsonb_array_elements(m.parcelles) AS elem
                  WHERE elem->>'permisEauStatut' = 'EN_INSTRUCTION'
              )
            FOR UPDATE OF m
        `);
        for (const mp of permisCheckRes.rows) {
            const parcsP = Array.isArray(mp.parcelles) ? [...mp.parcelles] : [];
            const cadresP = Array.isArray(mp.cadres) ? mp.cadres : [];
            const hasRSEP = cadresP.includes('RSE');
            const mktP = parseFloat(mp.marketing_points) || 10;
            const chanceBase = parseFloat(cfg.chanceBasePermisEauPct) || 0.70;
            const bonusRse = hasRSEP ? (parseFloat(cfg.bonusRsePermisEauPct) || 0.25) : 0;
            const bonusMkt = Math.min(0.15, (mktP / 100) * 0.15);
            const probaAcceptation = Math.min(0.98, chanceBase + bonusRse + bonusMkt);
            const dureeValMs = (parseFloat(cfg.dureeValiditePermisEauHeures) || 72) * 3600 * 1000;
            const delaiRejetMs = (parseFloat(cfg.delaiRejetPermisEauHeures) || 2) * 3600 * 1000;

            let modifieP = false;
            const logsPermis = [];

            for (let i = 0; i < parcsP.length; i++) {
                const p = parcsP.at(i);
                if (!p || p.permisEauStatut !== 'EN_INSTRUCTION') continue;
                const finInstMs = p.permisEauInstructionFinAt ? new Date(p.permisEauInstructionFinAt).getTime() : 0;
                if (finInstMs > 0 && Date.now() >= finInstMs) {
                    const accepte = Math.random() < probaAcceptation;
                    modifieP = true;
                    if (accepte) {
                        const expireAt = new Date(Date.now() + dureeValMs).toISOString();
                        parcsP[i] = {
                            ...p,
                            permisEauStatut: 'ACCORDE',
                            permisEauInstructionFinAt: null,
                            permisEauExpireAt: expireAt,
                            permisEauProchaineDemandeAt: null
                        };
                        logsPermis.push(`💧 Permis d'utilisation des eaux ACCORDÉ sur ${p.nom || 'Secteur ' + (i + 1)} (valide ${Math.round(dureeValMs / 3600000)}h) !`);
                    } else {
                        const prochainAt = new Date(Date.now() + delaiRejetMs).toISOString();
                        parcsP[i] = {
                            ...p,
                            permisEauStatut: 'REFUSE',
                            permisEauInstructionFinAt: null,
                            permisEauExpireAt: null,
                            permisEauProchaineDemandeAt: prochainAt
                        };
                        logsPermis.push(`⚠️ Permis d'eau REFUSÉ sur ${p.nom || 'Secteur ' + (i + 1)} (nouvelle demande possible dans ${Math.round(delaiRejetMs / 3600000)}h).`);
                    }
                }
            }

            if (modifieP) {
                await client.query(`UPDATE mines SET parcelles = $1 WHERE user_id = $2`, [JSON.stringify(parcsP), mp.user_id]);
                for (const msgP of logsPermis) {
                    await client.query(
                        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`,
                        [mp.user_id, mp.username, msgP]
                    );
                }
            }
        }

        await client.query(`
            INSERT INTO market_state (id, cours_or, cours_carburant, cours_eau, last_market_tick, last_hourly_tick, last_daily_tick, last_weekly_tick)
            VALUES (1, $1, $2, $3, NOW() - INTERVAL '4 hours', NOW() - INTERVAL '1 hour', CURRENT_DATE, NOW())
            ON CONFLICT (id) DO NOTHING
        `, [parseFloat(cfg.coursOrInitial) || 60, parseFloat(cfg.coursCarburantInitial) || 1.85, parseFloat(cfg.coursEauInitial) || 2.40]);

        const resMkt = await client.query('SELECT * FROM market_state WHERE id = 1 FOR UPDATE');
        const mkt = resMkt.rows.at(0);
        let coursOr = parseFloat(mkt.cours_or);
        let historique = Array.isArray(mkt.historique_cours) ? mkt.historique_cours : [];
        let coursCarburant = parseFloat(mkt.cours_carburant) || parseFloat(cfg.coursCarburantInitial) || 1.85;
        let historiqueCarburant = Array.isArray(mkt.historique_carburant) ? mkt.historique_carburant : [];
        let coursEau = parseFloat(mkt.cours_eau) || parseFloat(cfg.coursEauInitial) || 2.40;
        let historiqueEau = Array.isArray(mkt.historique_eau) ? mkt.historique_eau : [];
        let historiquePromoteur = Array.isArray(mkt.historique_promoteur) ? mkt.historique_promoteur : [];

        // A. CYCLE MARCHÉ PILOTÉ PAR CRON 4H (ON AJOUTE UNIQUEMENT LES NOUVEAUX CLIENTS MANQUANTS)
        const maintenantMs = Date.now();
        const resCountClients = await client.query('SELECT COUNT(*) FROM market_clients');
        const resCountCat = await client.query('SELECT COUNT(*) FROM clients_catalog WHERE actif = TRUE');
        const desyncClients = parseInt(resCountClients.rows.at(0).count) !== parseInt(resCountCat.rows.at(0).count);

        if (desyncClients) {
            await genererClientsMarche(client, coursOr, cfg, 1.0, false);
        }

        // B. EXTRACTION EN DIRECT (MISE À JOUR CONTINUE CHAQUE MINUTE)
        const msPas = 60 * 1000;
        const ancreMinuteActuelleMs = Math.floor(maintenantMs / msPas) * msPas;
        const baseTickHeure = mkt.last_hourly_tick
            ? new Date(mkt.last_hourly_tick).getTime()
            : (ancreMinuteActuelleMs - msPas);
        const tempsEcouleMs = ancreMinuteActuelleMs - baseTickHeure;

        if (tempsEcouleMs >= msPas) {
            const heuresEcoulees = Math.min(24, tempsEcouleMs / (3600 * 1000));


            const resMines = await client.query(`
                SELECT m.*, u.username, COALESCE(c.niveau_alliance, 0) AS niveau_alliance
                FROM mines m
                JOIN users u ON u.id = m.user_id
                LEFT JOIN consortium_members cm ON cm.user_id = m.user_id
                LEFT JOIN consortiums c ON c.id = cm.consortium_id
                WHERE u.is_banned = FALSE
                FOR UPDATE OF m
            `);

            const carbRef = parseFloat(cfg.coursCarburantInitial) || 1.85;
            const ratioPrixCarburant = carbRef > 0 ? (coursCarburant / carbRef) : 1.0;

            for (const mine of resMines.rows) {
                const parcelles = mine.parcelles;
                const cadence = parseFloat(mine.cadence) || 1.0;

                const mineurs = parseInt(mine.mineurs) || 0;
                const conducteurs = parseInt(mine.conducteurs) || 0;
                const mecaniciens = parseInt(mine.mecaniciens) || 0;
                const chefsEquipe = parseInt(mine.chefs_equipe) || 0;
                const cadres = Array.isArray(mine.cadres) ? mine.cadres : [];

                const cadreLvls = (mine.cadre_levels && typeof mine.cadre_levels === 'object') ? mine.cadre_levels : {};
                const rangCadre = (code) => cadres.includes(code) ? Math.max(1, parseInt(cadreLvls[code], 10) || 1) : 0;

                const rangMaintenance = rangCadre('MAINTENANCE');
                const rangMetallurgiste = rangCadre('METALLURGISTE');
                const rangHSE = rangCadre('HSE');
                const rangRSE = rangCadre('RSE');
                const hasRSE = rangRSE > 0;
                const trombinoscopeComplet = cadres.length >= 6;

                let moral = Math.max(0, Math.min(100, parseFloat(mine.moral) - (((cadence - 1) * 20) / 24 * heuresEcoulees) + (((2 + rangRSE * 2) / 24) * heuresEcoulees)));
                const greve = moral < 25;

                const totalFleetRes = await client.query(`SELECT COUNT(*) FROM player_fleet WHERE owner_id = $1`, [mine.user_id]);
                const nbTotalPossedes = parseInt(totalFleetRes.rows.at(0).count) || 0;

                const fleetRes = await client.query(`SELECT * FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' FOR UPDATE`, [mine.user_id]);
                const pannesActivesRes = await client.query(
                    `SELECT parcelle_index, categorie, COALESCE(panne_gravite, 1) AS panne_gravite
                     FROM player_fleet
                     WHERE owner_id = $1 AND statut IN ('EN_PANNE', 'EN_REPARATION') AND parcelle_index >= 0`,
                    [mine.user_id]
                );
                const rentalsRes = await client.query(`
                    SELECT r.*, COALESCE(f.type_minerai, c.type_minerai, 'ALLUVIONNAIRE') AS type_minerai,
                           COALESCE(f.gabarit, c.gabarit, 'Moyen') AS gabarit
                    FROM active_rentals r
                    LEFT JOIN player_fleet f ON f.id = r.fleet_id
                    LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
                    WHERE r.renter_id = $1 AND r.statut = 'EN_COURS'
                    FOR UPDATE OF r
                `, [mine.user_id]);

                const nbEnginsActifs = fleetRes.rows.length + rentalsRes.rows.length;

                const tousEngins = [
                    ...fleetRes.rows.map(f => ({ ...f, _kind: 'FLEET' })),
                    ...rentalsRes.rows.map(r => ({ ...r, _kind: 'RENTAL' }))
                ].sort((a, b) => (parseFloat(b.vitesse_reglee_th) || 3) - (parseFloat(a.vitesse_reglee_th) || 3));

                const estInstallationFixe = (cat) => {
                    const c = (cat || '').toLowerCase();
                    return c.includes('trém') || c.includes('trem') || c.includes('convoy') || c.includes('traitement') || c.includes('lavage');
                };

                const nbEnginsRoulants = tousEngins.filter(e => !estInstallationFixe(e.categorie)).length;
                const nbInstallationsFixes = tousEngins.filter(e => estInstallationFixe(e.categorie)).length;

                // Mécaniciens : 1 par installation fixe + 1 pour 3 engins roulants
                const mecaFixesRequis = nbInstallationsFixes;
                const mecaAtelierRequis = nbEnginsRoulants > 0 ? Math.ceil(nbEnginsRoulants / (cfg.enginsParMecano || 3)) : 0;
                const mecaRequis = mecaFixesRequis + mecaAtelierRequis;

                const estVipActif = Boolean(mine.vip_until && new Date(mine.vip_until).getTime() > Date.now());
                const estTurboActif = Boolean(mine.vip_turbo_until && new Date(mine.vip_turbo_until).getTime() > Date.now());
                const multUsureVip = estVipActif ? Math.max(0.2, 1 - (parseFloat(cfg.vipReductionUsurePct) || 0.15)) : 1.0;
                const multConsoVip = estVipActif ? Math.max(0.2, 1 - (parseFloat(cfg.vipReductionConsoPct) || 0.05)) : 1.0;

                const nivJoueur = Math.max(1, parseInt(mine.niveau) || 1);
                const bonusRd = calculerBonusRecherche(mine.research_levels, cfg, nivJoueur);
                const multUsureMecano = mecaniciens < mecaRequis ? (cfg.usureSansMecanoMult || 1.5) : 1.0;
                const multCadreMaint = rangMaintenance > 0 ? Math.max(0.25, 1 - rangMaintenance * 0.15) : 1.0;
                const multUsureCadre = multCadreMaint * bonusRd.multUsure * multUsureVip;

                const totalOuvriers = conducteurs + mecaniciens;
                const chefsRequis = totalOuvriers > 0 ? Math.ceil(totalOuvriers / (cfg.ouvriersParChef || 8)) : 0;
                const multProdChef = chefsEquipe < chefsRequis ? (1 - (cfg.malusManqueChefPct || 0.20)) : 1.0;

                const debitsSecteur = {};
                const secteursMineraiIncompatible = new Set();
                const multUsureMauvaiseTerre = Math.max(1.0, parseFloat(cfg.multUsureIncompatibiliteMinerai) || 1.60);
                const malusRendementMauvaiseTerre = Math.max(0, Math.min(0.90, parseFloat(cfg.malusIncompatibiliteMineraiPct) || 0.50));
                let conducteursDispo = conducteurs;
                let mecaniciensFixesDispo = mecaniciens;
                const reqParEnginDefaut = parseInt(cfg.conducteursRequisParEngin) || 2;

                let coutCarburantHoraire = 0;
                let coutLoyersHoraire = 0;
                let pannesNoms = [];
                let sommeUsure = 0;


                for (const item of tousEngins) {
                    const sIdxItem = parseInt(item.parcelle_index);
                    if (sIdxItem < 0) {
                        if (item._kind === 'FLEET') {
                            sommeUsure += parseFloat(item.usure_actuelle) || 0;
                        } else {
                            coutLoyersHoraire += (parseFloat(item.loyer_jour) / 24) * heuresEcoulees;
                            if (item.source_type === 'PDG' && item.owner_id) {
                                const netProprio = +(((parseFloat(item.loyer_jour) / 24) * heuresEcoulees) * (1 - cfg.commissionLocationPdgPct)).toFixed(2);
                                await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [netProprio, item.owner_id]);
                            }
                            if (new Date(item.created_at).getTime() + (parseInt(item.jours_restants) * 24 * 3600 * 1000) <= Date.now()) {
                                if (item.source_type === 'PDG' && item.fleet_id) {
                                    await client.query(`UPDATE player_fleet SET statut = 'ACTIF' WHERE id = $1`, [item.fleet_id]);
                                }
                                await client.query('DELETE FROM active_rentals WHERE id = $1', [item.id]);
                            }
                        }
                        continue;
                    }

                    const catLower = (item.categorie || '').toLowerCase();
                    const isFixe = estInstallationFixe(item.categorie);

                    let ratioHoraire = 0;
                    if (isFixe) {
                        // 1 mécanicien requis par installation fixe (Trémie, Convoyeur, Traitement, Lavage)
                        if (mecaniciensFixesDispo >= 1) {
                            mecaniciensFixesDispo -= 1;
                            ratioHoraire = 1;
                        }
                    } else {
                        // 2 conducteurs requis par engin roulant (Excavation, Transport, Chargement)
                        const affectes = Math.min(reqParEnginDefaut, conducteursDispo);
                        conducteursDispo -= affectes;
                        ratioHoraire = affectes / reqParEnginDefaut;
                    }

                    const vReglee = parseFloat(item.vitesse_reglee_th) || 3;
                    const vMax = parseFloat(item.vitesse_max_th) || 5;
                    const ratioVitesse = Math.max(0.1, vReglee / vMax);

                    const estMachineMinerai = catLower.includes('traitement') || catLower.includes('lavage');
                    const typeTerreSecteur = (parcelles.at(sIdxItem)?.typeMinerai || 'ALLUVIONNAIRE').toUpperCase();
                    const typeMachine = (item.type_minerai || 'ALLUVIONNAIRE').toUpperCase();
                    const estTerreIncompatible = estMachineMinerai && parcelles.at(sIdxItem)?.estSondee && typeTerreSecteur !== typeMachine;
                    if (estTerreIncompatible && ratioHoraire > 0) {
                        secteursMineraiIncompatible.add(sIdxItem);
                    }
                    const multUsureTerreItem = estTerreIncompatible ? multUsureMauvaiseTerre : 1.0;

                    if (item._kind === 'FLEET') {
                        const usureHoraireBase = (parseFloat(item.usure_jour) / 24) * heuresEcoulees;
                        const usureGagnee = usureHoraireBase * Math.pow(ratioVitesse, 1.6) * cadence * ratioHoraire * multUsureMecano * multUsureCadre * multUsureTerreItem;
                        const usureEngin = Math.min(100, parseFloat(item.usure_actuelle) + usureGagnee);

                        const panne = ratioHoraire > 0 && ((Math.random() * 100 * (24 / heuresEcoulees)) < usureEngin);

                        if (ratioHoraire > 0) {
                            coutCarburantHoraire += ((parseFloat(item.carburant_jour) / 24) * ratioVitesse * ratioHoraire) * heuresEcoulees;
                        }

                        if (panne) {
                            const sIdxPanne = parseInt(item.parcelle_index) || 0;
                            const sNom = parcelles.at(sIdxPanne)?.nom || 'Secteur A';
                            const p1 = Math.max(0.1, Math.min(0.95, parseFloat(cfg.probaPanneOption1Pct) || 0.55));
                            const p2 = Math.max(0.05, Math.min(0.95 - p1, parseFloat(cfg.probaPanneOption2Pct) || 0.30));
                            const nivMinOpt3 = Math.max(1, parseInt(cfg.niveauMinBlocagePistePanne, 10) || 2);
                            const tiragePanne = Math.random();

                            let gravite = 1;
                            let motifPanne = 'Option 1 — Panne isolée (engin seul immobilisé)';
                            if (tiragePanne >= p1 && (tiragePanne < (p1 + p2) || nivJoueur < nivMinOpt3)) {
                                gravite = 2;
                                motifPanne = `Option 2 — Panne de maillon (${item.categorie} bloqué sur ${sNom})`;
                            } else if (tiragePanne >= (p1 + p2) && nivJoueur >= nivMinOpt3) {
                                gravite = 3;
                                motifPanne = `Option 3 — Blocage de piste (${sNom} entièrement paralysé)`;
                            }

                            pannesNoms.push(`${item.nom} (${sNom} • ${motifPanne})`);
                            pannesActivesRes.rows.push({ parcelle_index: sIdxPanne, categorie: item.categorie, panne_gravite: gravite });
                            await client.query(
                                `UPDATE player_fleet SET usure_actuelle = 100, statut = 'EN_PANNE', panne_gravite = $1, panne_motif = $2 WHERE id = $3`,
                                [gravite, motifPanne, item.id]
                            );
                            sommeUsure += 100;
                        } else {
                            const sIdx = parseInt(item.parcelle_index) || 0;
                            if (!debitsSecteur[sIdx]) debitsSecteur[sIdx] = { Decapage: 0, DecapageRoute: 0, Niveleuse: 0, Compacteur: 0, Excavation: 0, Transport: 0, Chargement: 0, Tremie: 0, Convoyeur: 0, Traitement: 0, Lavage: 0 };
                            const debitEffectif = vReglee * ratioHoraire * cadence * heuresEcoulees;
                            if (catLower.includes('décap') || catLower.includes('decap')) {
                                debitsSecteur[sIdx].Decapage += debitEffectif;
                                const vMinB = parseFloat(item.vitesse_min_th) || 30;
                                const gabB = (item.gabarit || 'Moyen').toLowerCase();
                                const coeffB = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25), nivJoueur - 1);
                                const rMinB = (gabB === 'petit' ? 12 : gabB.includes('g') ? 55 : 25) * coeffB;
                                const rMaxB = (gabB === 'petit' ? 25 : gabB.includes('g') ? 110 : 55) * coeffB;
                                const posB = vMax > vMinB ? Math.max(0, Math.min(1, (vReglee - vMinB) / (vMax - vMinB))) : 1;
                                debitsSecteur[sIdx].DecapageRoute += (rMinB + posB * (rMaxB - rMinB)) * ratioHoraire * cadence * heuresEcoulees;
                            }
                            else if (catLower.includes('niveleus')) debitsSecteur[sIdx].Niveleuse += debitEffectif;
                            else if (catLower.includes('compact')) debitsSecteur[sIdx].Compacteur += debitEffectif;
                            else if (catLower.includes('transport')) debitsSecteur[sIdx].Transport += debitEffectif;
                            else if (catLower.includes('charg')) debitsSecteur[sIdx].Chargement += debitEffectif;
                            else if (catLower.includes('trém') || catLower.includes('trem')) debitsSecteur[sIdx].Tremie += debitEffectif;
                            else if (catLower.includes('convoy')) debitsSecteur[sIdx].Convoyeur += debitEffectif;
                            else if (catLower.includes('traitement')) debitsSecteur[sIdx].Traitement += debitEffectif;
                            else if (catLower.includes('lavage')) debitsSecteur[sIdx].Lavage += debitEffectif;
                            else debitsSecteur[sIdx].Excavation += debitEffectif;

                            sommeUsure += usureEngin;
                            await client.query('UPDATE player_fleet SET usure_actuelle = $1 WHERE id = $2', [usureEngin, item.id]);
                        }
                    } else {
                        const loyerHeure = (parseFloat(item.loyer_jour) / 24) * heuresEcoulees;
                        coutLoyersHoraire += loyerHeure;

                        if (ratioHoraire > 0) {
                            coutCarburantHoraire += ((parseFloat(item.carburant_jour) / 24) * ratioVitesse * ratioHoraire) * heuresEcoulees;
                            const sIdx = parseInt(item.parcelle_index) || 0;
                            if (!debitsSecteur[sIdx]) debitsSecteur[sIdx] = { Decapage: 0, DecapageRoute: 0, Niveleuse: 0, Compacteur: 0, Excavation: 0, Transport: 0, Chargement: 0, Tremie: 0, Convoyeur: 0, Traitement: 0, Lavage: 0 };
                            const debitEffectif = vReglee * ratioHoraire * cadence * heuresEcoulees;
                            if (catLower.includes('décap') || catLower.includes('decap')) {
                                debitsSecteur[sIdx].Decapage += debitEffectif;
                                const vMinB = parseFloat(item.vitesse_min_th) || 30;
                                const gabB = (item.gabarit || 'Moyen').toLowerCase();
                                const coeffB = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25), nivJoueur - 1);
                                const rMinB = (gabB === 'petit' ? 12 : gabB.includes('g') ? 55 : 25) * coeffB;
                                const rMaxB = (gabB === 'petit' ? 25 : gabB.includes('g') ? 110 : 55) * coeffB;
                                const posB = vMax > vMinB ? Math.max(0, Math.min(1, (vReglee - vMinB) / (vMax - vMinB))) : 1;
                                debitsSecteur[sIdx].DecapageRoute += (rMinB + posB * (rMaxB - rMinB)) * ratioHoraire * cadence * heuresEcoulees;
                            }
                            else if (catLower.includes('niveleus')) debitsSecteur[sIdx].Niveleuse += debitEffectif;
                            else if (catLower.includes('compact')) debitsSecteur[sIdx].Compacteur += debitEffectif;
                            else if (catLower.includes('transport')) debitsSecteur[sIdx].Transport += debitEffectif;
                            else if (catLower.includes('charg')) debitsSecteur[sIdx].Chargement += debitEffectif;
                            else if (catLower.includes('trém') || catLower.includes('trem')) debitsSecteur[sIdx].Tremie += debitEffectif;
                            else if (catLower.includes('convoy')) debitsSecteur[sIdx].Convoyeur += debitEffectif;
                            else if (catLower.includes('traitement')) debitsSecteur[sIdx].Traitement += debitEffectif;
                            else if (catLower.includes('lavage')) debitsSecteur[sIdx].Lavage += debitEffectif;
                            else debitsSecteur[sIdx].Excavation += debitEffectif;
                        }


                        if (item.source_type === 'PDG' && item.owner_id) {
                            const netProprio = +(loyerHeure * (1 - cfg.commissionLocationPdgPct)).toFixed(2);
                            await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [netProprio, item.owner_id]);
                            if (item.fleet_id && ratioHoraire > 0) {
                                const mult = cfg.usureLocataireMultiplicateur * multUsureMecano * multUsureCadre * multUsureTerreItem;
                                const usureLoc = ((parseFloat(item.usure_jour) / 24) * heuresEcoulees) * Math.pow(ratioVitesse, 1.6) * mult * ratioHoraire;
                                await client.query(
                                    'UPDATE player_fleet SET usure_actuelle = LEAST(100, usure_actuelle + $1) WHERE id = $2',
                                    [usureLoc, item.fleet_id]
                                );
                            }
                        }

                        if (new Date(item.created_at).getTime() + (parseInt(item.jours_restants) * 24 * 3600 * 1000) <= Date.now()) {
                            if (item.source_type === 'PDG' && item.fleet_id) {
                                await client.query(`UPDATE player_fleet SET statut = 'ACTIF' WHERE id = $1`, [item.fleet_id]);
                            }
                            await client.query('DELETE FROM active_rentals WHERE id = $1', [item.id]);
                        }
                    }
                }

                // 3. Chaîne en 7 étapes dans l'ordre minier : Excavation -> Transport -> Chargement -> Trémie -> Convoyeur -> Traitement -> Lavage
                let orProduitTotal = 0;
                let rocheExtraiteTotale = 0;
                let rocheLaveeIndustrielle = 0;


                const nivAlliance = Math.max(0, Math.min(5, parseInt(mine.niveau_alliance, 10) || 0));
                const bonusAllianceOr = nivAlliance * (parseFloat(cfg.bonusAllianceOrParNiveauPct) || 0.02);
                const multAllianceCarb = Math.max(0.5, 1 - (nivAlliance * (parseFloat(cfg.bonusAllianceCarburantParNiveauPct) || 0.02)));

                const multNiv = 1;
                const multResNiv = Math.pow(parseFloat(cfg.multReserveParNiveau) || 2.5, nivJoueur - 1);
                const prestigePts = parseInt(mine.prestige_points) || 0;

                const bonusPrestigeOr = prestigePts * (parseFloat(cfg.bonusOrParPointPrestigePct) || 0.002);

                let multOr = (1.0 + bonusPrestigeOr) * bonusRd.multOr;
                if (bonusAllianceOr > 0) multOr += bonusAllianceOr;
                if (rangMetallurgiste > 0) multOr += rangMetallurgiste * 0.10;
                if (trombinoscopeComplet) multOr += (cfg.bonusTrombinoscopeCompletPct || 0.15);
                if (estVipActif) multOr += (parseFloat(cfg.vipBonusOrPct) || 0.10);
                if (estTurboActif) multOr += (parseFloat(cfg.vipBonusTurboPct) || 0.20);

                let bonusMarketingRehabTotal = 0;

                for (let idx = 0; idx < parcelles.length; idx++) {
                    const p = parcelles.at(idx);
                    if (!p || !p.estSondee) continue;

                    const d = { ...(debitsSecteur[idx] || { Decapage: 0, Niveleuse: 0, Compacteur: 0, Excavation: 0, Transport: 0, Chargement: 0, Tremie: 0, Convoyeur: 0, Traitement: 0, Lavage: 0 }) };
                    const pannesSec = pannesActivesRes.rows.filter(pa => parseInt(pa.parcelle_index, 10) === idx);
                    const pisteBloqueeOpt3 = pannesSec.some(pa => (parseInt(pa.panne_gravite, 10) || 1) >= 3);
                    if (pisteBloqueeOpt3) {
                        d.Decapage = 0; d.Niveleuse = 0; d.Compacteur = 0; d.Excavation = 0; d.Transport = 0; d.Chargement = 0;
                        d.Tremie = 0; d.Convoyeur = 0; d.Traitement = 0; d.Lavage = 0;
                    } else {
                        for (const pa of pannesSec) {
                            if ((parseInt(pa.panne_gravite, 10) || 1) === 2) {
                                const cPa = (pa.categorie || '').toLowerCase();
                                if (cPa.includes('décap') || cPa.includes('decap')) d.Decapage = 0;
                                else if (cPa.includes('niveleus')) d.Niveleuse = 0;
                                else if (cPa.includes('compact')) d.Compacteur = 0;
                                else if (cPa.includes('transport')) d.Transport = 0;
                                else if (cPa.includes('charg')) d.Chargement = 0;
                                else if (cPa.includes('trém') || cPa.includes('trem')) d.Tremie = 0;
                                else if (cPa.includes('convoy')) d.Convoyeur = 0;
                                else if (cPa.includes('traitement')) d.Traitement = 0;
                                else if (cPa.includes('lavage')) d.Lavage = 0;
                                else if (!cPa.includes('forag') && !cPa.includes('levag') && !cPa.includes('grue')) d.Excavation = 0;
                            }
                        }
                    }

                    // PHASE 0 : RÉHABILITATION ÉCOLOGIQUE EN COURS (Bulldozer + Excavatrice + Camion benne ou chrono)
                    if (p.enCoursRehab) {
                        const finRMs = p.rehabFinAt ? new Date(p.rehabFinAt).getTime() : 0;
                        const totRMs = Math.max(1000, parseInt(p.rehabTotalMs, 10) || 0);
                        const remblaiTot = parseFloat(p.remblaiTotal) || parseFloat(p.remblaiRestant) || 0;
                        let debitRehab = Math.min(d.Decapage, d.Excavation, d.Transport) * multProdChef;
                        if (finRMs > 0 && totRMs > 0 && remblaiTot > 0) {
                            const restRMs = Math.max(0, finRMs - Date.now());
                            const cibleRestantChrono = +((restRMs / totRMs) * remblaiTot).toFixed(1);
                            const deltaChrono = Math.max(0, (parseFloat(p.remblaiRestant) || 0) - cibleRestantChrono);
                            debitRehab = Math.max(debitRehab, deltaChrono);
                        }
                        if (debitRehab > 0 || (parseFloat(p.remblaiRestant) || 0) < 1 || (finRMs > 0 && Date.now() >= finRMs)) {
                            const remblaiEvacue = Math.min(parseFloat(p.remblaiRestant) || 0, debitRehab);
                            const remblaiCalc = (finRMs > 0 && Date.now() >= finRMs)
                                ? 0
                                : Math.max(0, +(parseFloat(p.remblaiRestant) - remblaiEvacue).toFixed(1));
                            p.remblaiRestant = remblaiCalc < 1 ? 0 : remblaiCalc;
                            if (p.remblaiRestant <= 0) {
                                const prof = parseInt(p.profondeurMetres) || 20;
                                const gainMoral = parseFloat(cfg.bonusMoralRehabilitation) || 10;
                                const gainMktBase = parseFloat(cfg.bonusMarketingRehabilitation) || 8;
                                const gainMkt = hasRSE ? gainMktBase * 2 : gainMktBase;
                                moral = Math.min(100, moral + gainMoral);
                                bonusMarketingRehabTotal += gainMkt;

                                parcelles[idx] = {
                                    id: idx,
                                    nom: p.nom,
                                    profondeurMetres: prof,
                                    reserveReelle: Math.round((Math.floor(Math.random() * 2500) + 900) * multResNiv),
                                    pureteReelle: +(Math.random() * 7.5 + 2.5).toFixed(1),
                                    estSondee: false,
                                    enCoursForage: false,
                                    forageFinAt: null,
                                    forageTotalMs: null,
                                    enCoursRehab: false,
                                    remblaiTotal: 0,
                                    remblaiRestant: 0,
                                    estOuverte: false,
                                    estDecapee: false,
                                    sterilesTotal: 0,
                                    sterilesRestants: 0,
                                    estimationPurete: null,
                                    estimationReserve: null
                                };
                            }
                        }
                        continue;
                    }

                    if (p.reserveReelle <= 0) continue;

                    // PHASE 0B : CONSTRUCTION DE LA PISTE D'ACCÈS (Bulldozer + Niveleuse + Compacteur en m/h)
                    if (p.estOuverte && p.estRouteConstruite === false && (parseFloat(p.routeRestanteMetres) || 0) > 0) {
                        const ratioBullR = parseFloat(cfg.ratioVitesseRouteBulldozer) || 0.80;
                        const coeffNivRoute = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25), nivJoueur - 1);
                        const palierProfRoute = (nivJoueur - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
                        const maxPRoute = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palierProfRoute;
                        const maxMRoute = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palierProfRoute;
                        const profP = parseInt(p.profondeurMetres, 10) || 20;
                        const multTailleP = profP <= maxPRoute ? 1 : (profP <= maxMRoute ? (parseFloat(cfg.multDebitParcelleMoyen) || 1.5) : (parseFloat(cfg.multDebitParcelleGeant) || 2.2));
                        const maxRouteMetresTick = Math.max(20, (parseFloat(cfg.maxDebitRouteBaseMh) || 60) * coeffNivRoute * multTailleP) * heuresEcoulees;
                        const debitRouteMetres = Math.min(maxRouteMetresTick, Math.min(d.DecapageRoute || 0, d.Niveleuse, d.Compacteur) * multProdChef);
                        if (debitRouteMetres > 0 || (parseFloat(p.routeRestanteMetres) || 0) < 0.5) {
                            const metresFaits = Math.min(parseFloat(p.routeRestanteMetres) || 0, debitRouteMetres);
                            const routeCalc = Math.max(0, +(parseFloat(p.routeRestanteMetres) - metresFaits).toFixed(1));
                            p.routeRestanteMetres = routeCalc < 0.5 ? 0 : routeCalc;
                            if (p.routeRestanteMetres <= 0) {
                                p.estRouteConstruite = true;
                            }
                        }
                        continue; // Pas de décapage ni d'extraction tant que la piste d'accès n'est pas construite
                    }

                    // PHASE 1 : DÉCAPAGE DES TERRES STÉRILES (Bulldozer + Excavatrice + Camion benne)
                    if (p.estDecapee === false && (parseFloat(p.sterilesRestants) || 0) > 0) {
                        const debitDecapage = Math.min(d.Decapage, d.Excavation, d.Transport) * multProdChef;
                        if (debitDecapage > 0 || (parseFloat(p.sterilesRestants) || 0) < 1) {
                            const sterilesEvacues = Math.min(parseFloat(p.sterilesRestants), debitDecapage);
                            const sterilesCalc = Math.max(0, +(parseFloat(p.sterilesRestants) - sterilesEvacues).toFixed(1));
                            p.sterilesRestants = sterilesCalc < 1 ? 0 : sterilesCalc;
                            if (p.sterilesRestants <= 0) {
                                p.estDecapee = true;
                            }
                        }
                        continue; // Pas d'extraction d'or tant que le décapage n'est pas terminé
                    }

                    // PHASE 2 : EXTRACTION D'OR (Chaîne 7 étapes : Excavation -> Transport -> Chargement -> Trémie -> Convoyeur -> Traitement -> Lavage)
                    const permisValide = (p.permisEauStatut === 'ACCORDE' && p.permisEauExpireAt && new Date(p.permisEauExpireAt).getTime() > Date.now())
                        || (idx === 0 && !p.permisEauStatut);
                    const debitAmont = Math.min(d.Excavation, d.Transport, d.Chargement, d.Tremie, d.Convoyeur);
                    const debitTraitement = Math.min(debitAmont, d.Traitement);
                    const debitChaine = permisValide ? Math.min(debitTraitement, d.Lavage) : 0;

                    let prodManuelle = 0;
                    if (idx === parseInt(mine.parcelle_active) && !greve && !p.enLocationPdg) {
                        const detNiv = parseInt(mine.detecteur_niveau) || 0;
                        let multDetecteur = 1.0;
                        if (detNiv === 1) multDetecteur += (parseFloat(cfg.bonusDetecteur1Pct) || 0);
                        else if (detNiv === 2) multDetecteur += (parseFloat(cfg.bonusDetecteur2Pct) || 0);
                        else if (detNiv >= 3) multDetecteur += (parseFloat(cfg.bonusDetecteur3Pct) || 0);
                        prodManuelle = ((mineurs * cfg.prodMineurTonnes) / 24) * heuresEcoulees * cadence * (moral / 100) * multDetecteur;
                    }

                    const extractionSecteur = (debitChaine + prodManuelle) * multProdChef;
                    if (extractionSecteur > 0) {
                        const roche = Math.min(p.reserveReelle, extractionSecteur);
                        const partIndustrielle = extractionSecteur > 0 ? (debitChaine / (debitChaine + prodManuelle)) : 0;
                        rocheLaveeIndustrielle += roche * partIndustrielle;
                        const reserveCalc = Math.max(0, +(p.reserveReelle - roche).toFixed(1));
                        p.reserveReelle = reserveCalc < 1 ? 0 : reserveCalc;
                        rocheExtraiteTotale += roche;
                        const multCompatTerre = secteursMineraiIncompatible.has(idx)
                            ? (1 - partIndustrielle * malusRendementMauvaiseTerre)
                            : 1.0;
                        const orSecteur = roche * p.pureteReelle * multOr * multCompatTerre;

                        if (p.isLeased && p.leaseId && p.ownerId) {
                            const royPct = Math.max(0, Math.min(0.9, parseFloat(p.royaltyPct) || 0.15));
                            const orProprio = +(orSecteur * royPct).toFixed(2);
                            const orLocataire = +(orSecteur - orProprio).toFixed(2);
                            orProduitTotal += orLocataire;

                            if (orProprio > 0) {
                                await client.query('UPDATE mines SET stock_or = stock_or + $1 WHERE user_id = $2', [orProprio, p.ownerId]);
                            }
                            if (p.reserveReelle <= 0 && !p.epuiseeDepuisAt) {
                                p.epuiseeDepuisAt = new Date().toISOString();
                            }
                            await client.query(
                                `UPDATE parcel_leases
                                 SET reserve_restante = $1,
                                     est_sondee = $2,
                                     est_ouverte = $3,
                                     est_decapee = $4,
                                     steriles_restants = $5,
                                     total_royalties_or = COALESCE(total_royalties_or, 0) + $6
                                 WHERE id = $7`,
                                [p.reserveReelle, Boolean(p.estSondee), Boolean(p.estOuverte), Boolean(p.estDecapee), parseFloat(p.sterilesRestants) || 0, orProprio, p.leaseId]
                            );
                        } else {
                            orProduitTotal += orSecteur;
                        }
                    }
                }

                orProduitTotal = +orProduitTotal.toFixed(2);
                const stockOr = parseFloat(mine.stock_or) + orProduitTotal;

                const salairesHoraires = (((mineurs * cfg.salaireMineurJour)
                    + (conducteurs * cfg.salaireConducteurJour)
                    + (mecaniciens * cfg.salaireMecanoJour)
                    + (chefsEquipe * cfg.salaireChefJour)
                    + (cadres.length * cfg.salaireCadreJour)) / 24) * heuresEcoulees;

                const coutCarburantIndexe = coutCarburantHoraire * ratioPrixCarburant * bonusRd.multCarburant * multConsoVip * multAllianceCarb;
                const { coutEuros: coutEauBase } = calculerCoutEauLavage(rocheLaveeIndustrielle, coursEau, cfg);
                const coutEauHoraire = coutEauBase * bonusRd.multEau * multConsoVip;
                const fraisHeure = +((salairesHoraires + coutCarburantIndexe + coutEauHoraire + coutLoyersHoraire) * multNiv).toFixed(2);
                const fraisSemaine = +(parseFloat(mine.frais_semaine_accumules || 0) + fraisHeure).toFixed(2);

                const usureMoyenne = fleetRes.rows.length > 0 ? +(sommeUsure / fleetRes.rows.length).toFixed(1) : 0;
                const bonusMarketingRSE = rangRSE > 0 ? ((rangRSE * 2) / 24) * heuresEcoulees : 0;
                const marketingPoints = Math.max(1, +((parseFloat(mine.marketing_points) * Math.pow(1 - cfg.usureMarketingJour, heuresEcoulees / 24)) + bonusMarketingRSE + bonusMarketingRehabTotal).toFixed(1));

                const multHse = rangHSE > 0 ? Math.pow(0.6, rangHSE) : 1.0;
                const probaIncident = (cfg.chanceEvenement * multHse) / 24 * heuresEcoulees;
                let pendingEvent = mine.pending_event;
                if (!pendingEvent && Math.random() < probaIncident && EVENTS_CATALOG.length > 0) {
                    pendingEvent = EVENTS_CATALOG.at(Math.floor(Math.random() * EVENTS_CATALOG.length));
                }

                let parcelleActiveMaj = parseInt(mine.parcelle_active, 10) || 0;
                const pActCheck = parcelles.at(parcelleActiveMaj);
                if (pActCheck && pActCheck.enLocationPdg) {
                    const idxDispoOrp = parcelles.findIndex((sec, sIdx) =>
                        sec && !sec.enLocationPdg && !sec.enCoursRehab && (parseFloat(sec.reserveReelle) || 0) > 0
                    );
                    parcelleActiveMaj = idxDispoOrp >= 0 ? idxDispoOrp : 0;
                }

                await client.query(
                    `UPDATE mines SET stock_or = $1, moral = $2, usure = $3, foreuses = $4,
                     marketing_points = $5, parcelles = $6, parcelle_active = $7, pending_event = $8,
                     frais_semaine_accumules = $9, updated_at = NOW()
                     WHERE user_id = $10`,
                    [stockOr, moral, usureMoyenne, nbTotalPossedes, marketingPoints, JSON.stringify(parcelles), parcelleActiveMaj, pendingEvent ? JSON.stringify(pendingEvent) : null, fraisSemaine, mine.user_id]
                );

                if (pannesNoms.length > 0) {
                    await client.query(
                        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'MINE', $3)`,
                        [mine.user_id, mine.username, `🚨 PANNE SUR LE CHANTIER : ${pannesNoms.join(', ')} !`]
                    );
                }

            }

            await executerCycleHoldingEtBourse(client, cfg, heuresEcoulees, false);

            const nouveauTickHeure = new Date(ancreMinuteActuelleMs);
            await client.query(`UPDATE market_state SET last_hourly_tick = $1 WHERE id = 1`, [nouveauTickHeure]);
        }

        // B2. CONTRÔLE DÉLAI DE RÉHABILITATION DES PARCELLES LOUÉES (3 JOURS -> RETOUR PROPRIO + AMENDE +30% + MALUS POINTS)
        const delaiRehabBailMs = (Math.max(1, parseInt(cfg.delaiRehabBailJours, 10) || 3)) * 24 * 3600 * 1000;
        const bauxActifsRes = await client.query(`
            SELECT l.*, ur.username AS renter_name, uo.username AS owner_name
            FROM parcel_leases l
            JOIN users ur ON ur.id = l.renter_id
            JOIN users uo ON uo.id = l.owner_id
            WHERE l.statut = 'EN_COURS' AND l.reserve_restante <= 0
            FOR UPDATE OF l
        `);
        for (const bl of bauxActifsRes.rows) {
            const rMineRes = await client.query('SELECT parcelles, parcelle_active, marketing_points, moral FROM mines WHERE user_id = $1 FOR UPDATE', [bl.renter_id]);
            if (rMineRes.rows.length === 0) continue;
            const rMine = rMineRes.rows.at(0);
            const rParcs = Array.isArray(rMine.parcelles) ? [...rMine.parcelles] : [];
            const slotIdx = rParcs.findIndex(sec => sec && Number(sec.leaseId) === Number(bl.id));
            if (slotIdx < 0) continue;

            const pBail = rParcs.at(slotIdx);
            if (pBail.enCoursRehab) continue;

            const epuiseMs = pBail.epuiseeDepuisAt ? new Date(pBail.epuiseeDepuisAt).getTime() : 0;
            if (!epuiseMs) {
                rParcs[slotIdx] = { ...pBail, epuiseeDepuisAt: new Date().toISOString() };
                await client.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(rParcs), bl.renter_id]);
                continue;
            }

            if (Date.now() - epuiseMs >= delaiRehabBailMs) {
                const prof = parseInt(bl.profondeur_metres, 10) || 20;
                const coutRehabNormal = Math.round((parseFloat(cfg.coutRehabilitationBase) || 3500) + prof * (parseFloat(cfg.coutRehabilitationParMetre) || 150));
                const amendeTotale = Math.round(coutRehabNormal * 1.30);
                const malusMkt = parseFloat(cfg.malusNotorieteAbandonBail) || 25;
                const malusPrestige = parseInt(cfg.malusPrestigeAbandonBail, 10) || 15;
                const malusMoral = 10;

                // Rapatrier les engins du locataire restés sur cette parcelle
                await client.query(`UPDATE player_fleet SET parcelle_index = -1 WHERE owner_id = $1 AND parcelle_index = $2`, [bl.renter_id, slotIdx]);
                await client.query(`UPDATE active_rentals SET parcelle_index = -1 WHERE renter_id = $1 AND parcelle_index = $2`, [bl.renter_id, slotIdx]);

                rParcs.splice(slotIdx, 1);
                rParcs.forEach((sec, k) => { if (sec) sec.id = k; });
                const newAct = Number(rMine.parcelle_active) === slotIdx ? 0 : (Number(rMine.parcelle_active) > slotIdx ? Number(rMine.parcelle_active) - 1 : Number(rMine.parcelle_active));
                const newMkt = Math.max(1, +((parseFloat(rMine.marketing_points) || 10) - malusMkt).toFixed(1));
                const newMoral = Math.max(0, (parseFloat(rMine.moral) || 80) - malusMoral);

                await client.query(
                    `UPDATE mines
                     SET argent = argent - $1,
                         parcelles = $2,
                         parcelle_active = $3,
                         marketing_points = $4,
                         moral = $5,
                         prestige_points = GREATEST(0, COALESCE(prestige_points, 0) - $6)
                     WHERE user_id = $7`,
                    [amendeTotale, JSON.stringify(rParcs), newAct, newMkt, newMoral, malusPrestige, bl.renter_id]
                );

                // Restituer la parcelle épuisée au propriétaire avec indemnisation de réhabilitation
                const oMineRes = await client.query('SELECT parcelles FROM mines WHERE user_id = $1 FOR UPDATE', [bl.owner_id]);
                const oParcs = Array.isArray(oMineRes.rows.at(0)?.parcelles) ? [...oMineRes.rows.at(0).parcelles] : [];
                const oIdx = parseInt(bl.owner_parcelle_index, 10);
                if (oParcs.at(oIdx)) {
                    const copy = {
                        ...oParcs.at(oIdx),
                        reserveReelle: 0,
                        estSondee: true,
                        estOuverte: true,
                        estDecapee: true
                    };
                    delete copy.enLocationPdg;
                    delete copy.locationStatut;
                    delete copy.locationRoyaltyPct;
                    delete copy.locationRenterName;
                    oParcs[oIdx] = copy;
                    await client.query('UPDATE mines SET argent = argent + $1, parcelles = $2 WHERE user_id = $3', [coutRehabNormal, JSON.stringify(oParcs), bl.owner_id]);
                }

                await client.query(`UPDATE parcel_leases SET statut = 'PENALISE' WHERE id = $1`, [bl.id]);
                await client.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [bl.renter_id, bl.renter_name, `🚨 AMENDE ÉCOLOGIQUE BAIL (${bl.parcelle_nom}) : réhabilitation non lancée sous 3 jours — parcelle restituée au propriétaire, amende de ${amendeTotale.toLocaleString()} € (+30% coût réhab.), -${malusMkt} pts notoriété, -${malusPrestige} pts Prestige & -${malusMoral}% moral !`]
                );
                await client.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`,
                    [bl.owner_id, bl.owner_name, `⚖️ Bail expiré sans réhabilitation (${bl.parcelle_nom}) : parcelle restituée + indemnité de réhabilitation de ${coutRehabNormal.toLocaleString()} € versée par ${bl.renter_name}.`]
                );
            }
        }

        // C0. SAISIE FISCALE AUTOMATIQUE SI DÉLAI DE PAIEMENT DE 3 JOURS DÉPASSÉ (+20 % MAJORATION)
        const penalitePct = Math.max(0, parseFloat(cfg.penaliteRetardFacturePct) || 0.20);
        const overdueRes = await client.query(`
            SELECT m.user_id, m.facture_en_attente, u.username
            FROM mines m JOIN users u ON u.id = m.user_id
            WHERE u.is_banned = FALSE
              AND COALESCE(m.facture_en_attente, 0) > 0
              AND m.facture_echeance_at IS NOT NULL
              AND m.facture_echeance_at <= NOW()
            FOR UPDATE OF m
        `);
        for (const ov of overdueRes.rows) {
            const principal = parseFloat(ov.facture_en_attente) || 0;
            const majoration = +(principal * penalitePct).toFixed(2);
            const totalSaisi = +(principal + majoration).toFixed(2);
            await client.query(
                `UPDATE mines SET argent = argent - $1, facture_en_attente = 0, facture_echeance_at = NULL WHERE user_id = $2`,
                [totalSaisi, ov.user_id]
            );
            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                [ov.user_id, ov.username, `🚨 SAISIE FISCALE AUTOMATIQUE : délai dépassé — prélèvement de ${Math.round(totalSaisi).toLocaleString()} € (${Math.round(principal).toLocaleString()} € + ${Math.round(penalitePct * 100)}% de majoration soit +${Math.round(majoration).toLocaleString()} €).`]
            );
        }

        // C. FACTURE HEBDOMADAIRE (1 FOIS PAR SEMAINE = 7 JOURS)
        const delaiFactureJ = Math.max(1, parseInt(cfg.delaiPaiementFactureJours, 10) || 3);
        const msSemaine = 7 * 24 * 3600 * 1000;
        const baseTickSemaine = new Date(mkt.last_weekly_tick || mkt.last_hourly_tick).getTime();
        const tempsEcouleSemaine = Date.now() - baseTickSemaine;

        if (tempsEcouleSemaine >= msSemaine) {
            const resMinesWeek = await client.query(`
                SELECT m.user_id, m.jour, m.frais_semaine_accumules, m.facture_en_attente, m.facture_echeance_at, u.username
                FROM mines m JOIN users u ON u.id = m.user_id
                WHERE u.is_banned = FALSE
                FOR UPDATE OF m
            `);

            for (const mw of resMinesWeek.rows) {
                const cumul = parseFloat(mw.frais_semaine_accumules) || 0;
                const nouvelleFacture = +(parseFloat(mw.facture_en_attente || 0) + cumul).toFixed(2);
                const echeanceAt = nouvelleFacture > 0
                    ? (mw.facture_echeance_at ? new Date(mw.facture_echeance_at) : new Date(Date.now() + delaiFactureJ * 86400000))
                    : null;

                await client.query(
                    `UPDATE mines SET frais_semaine_accumules = 0, facture_en_attente = $1, facture_echeance_at = $2 WHERE user_id = $3`,
                    [nouvelleFacture, echeanceAt, mw.user_id]
                );

                if (cumul > 0) {
                    await client.query(
                        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                        [mw.user_id, mw.username, `🧾 Facture hebdomadaire générée : ${Math.round(cumul).toLocaleString()} € (Total à régler : ${Math.round(nouvelleFacture).toLocaleString()} € sous ${delaiFactureJ}j avant +${Math.round(penalitePct * 100)}% de majoration).`]
                    );
                }
            }

            const semainesPassees = Math.max(1, Math.floor(tempsEcouleSemaine / msSemaine));
            const nouveauTickSemaine = new Date(baseTickSemaine + semainesPassees * msSemaine);
            await client.query(`UPDATE market_state SET last_weekly_tick = $1 WHERE id = 1`, [nouveauTickSemaine]);
            await client.query(
                `INSERT INTO admin_logs (admin_username, action) VALUES ('CRON-JOB', $1)`,
                [`CRON_OK [WEEKLY] (auto) — Facturation hebdomadaire générée pour ${resMinesWeek.rows.length} PDG.`]
            );
        }

        // D. BANQUES : ÉCHÉANCES QUOTIDIENNES & ÉPARGNES À TERME (1 FOIS PAR JOUR PARIS)
        const dateParisRes = await client.query(`SELECT ((NOW() AT TIME ZONE 'Europe/Paris')::DATE - COALESCE(last_daily_tick::DATE, (NOW() AT TIME ZONE 'Europe/Paris')::DATE)) AS diff_jours FROM market_state WHERE id = 1`);
        const joursBanquePasses = Math.max(0, parseInt(dateParisRes.rows.at(0)?.diff_jours, 10) || 0);

        if (joursBanquePasses >= 1) {
            await client.query(
                `UPDATE mines m SET jour = COALESCE(m.jour, 1) + $1
                 FROM users u WHERE u.id = m.user_id AND u.is_banned = FALSE`,
                [joursBanquePasses]
            );

            // 0. Rapport quotidien d'exploitation dans le journal radio
            const rapportRes = await client.query(`
                SELECT m.user_id, m.jour, m.argent, m.stock_or, m.frais_semaine_accumules, u.username
                FROM mines m JOIN users u ON u.id = m.user_id
                WHERE u.is_banned = FALSE
            `);
            for (const rep of rapportRes.rows) {
                const msgRapport = `📊 Rapport du Jour ${rep.jour} : Stock coffre ${Math.round(parseFloat(rep.stock_or) || 0).toLocaleString()} g | Trésorerie ${Math.round(parseFloat(rep.argent) || 0).toLocaleString()} € | Frais semaine : ${Math.round(parseFloat(rep.frais_semaine_accumules) || 0).toLocaleString()} €`;
                await client.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'MINE', $3)`,
                    [rep.user_id, rep.username, msgRapport]
                );
            }

            // 1. Prélèvement des échéances d'emprunts en cours
            const loansRes = await client.query(`
                SELECT l.*, u.username, m.argent
                FROM player_loans l
                JOIN users u ON u.id = l.user_id
                JOIN mines m ON m.user_id = l.user_id
                WHERE l.statut = 'EN_COURS' AND u.is_banned = FALSE
                FOR UPDATE OF l, m
            `);

            for (const loan of loansRes.rows) {
                const nbJours = Math.min(joursBanquePasses, parseInt(loan.jours_restants) || 1);
                const echeance = parseFloat(loan.echeance_jour) || 0;
                const montantPreleve = Math.min(parseFloat(loan.restant_du), +(echeance * nbJours).toFixed(2));
                const nouveauRestant = Math.max(0, +(parseFloat(loan.restant_du) - montantPreleve).toFixed(2));
                const nouveauxJours = Math.max(0, (parseInt(loan.jours_restants) || 1) - nbJours);
                const estSolde = nouveauRestant <= 0 || nouveauxJours <= 0;

                await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [montantPreleve, loan.user_id]);
                await client.query(
                    `UPDATE player_loans SET restant_du = $1, jours_restants = $2, statut = $3 WHERE id = $4`,
                    [estSolde ? 0 : nouveauRestant, estSolde ? 0 : nouveauxJours, estSolde ? 'SOLDE' : 'EN_COURS', loan.id]
                );

                await client.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [loan.user_id, loan.username, `🏦 Échéance prêt (${loan.banque_nom}) : -${Math.round(montantPreleve).toLocaleString()} € (${estSolde ? 'Prêt soldé !' : nouveauxJours + 'j restants'}).`]
                );
            }

            // 2. Décompte et versement des placements d'épargne bloquée
            const savingsRes = await client.query(`
                SELECT s.*, u.username
                FROM player_savings s
                JOIN users u ON u.id = s.user_id
                WHERE s.statut = 'BLOQUE' AND u.is_banned = FALSE
                FOR UPDATE OF s
            `);

            for (const sav of savingsRes.rows) {
                const nouveauxJours = Math.max(0, (parseInt(sav.jours_restants) || 1) - joursBanquePasses);
                if (nouveauxJours <= 0) {
                    const gain = parseFloat(sav.gain_final) || 0;
                    await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [gain, sav.user_id]);
                    await client.query(`UPDATE player_savings SET jours_restants = 0, statut = 'VERSE' WHERE id = $1`, [sav.id]);
                    await client.query(
                        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                        [sav.user_id, sav.username, `📈 Placement à terme arrivé à échéance : +${Math.round(gain).toLocaleString()} € crédités (capital + intérêts) !`]
                    );
                } else {
                    await client.query(`UPDATE player_savings SET jours_restants = $1 WHERE id = $2`, [nouveauxJours, sav.id]);
                }
            }

            await executerCycleHoldingEtBourse(client, cfg, 0, true);

            await client.query(`UPDATE market_state SET last_daily_tick = (NOW() AT TIME ZONE 'Europe/Paris')::DATE WHERE id = 1`);
            await client.query(
                `INSERT INTO admin_logs (admin_username, action) VALUES ('CRON-JOB', $1)`,
                [`CRON_OK [DAILY] (auto) — Nouveau jour (+${joursBanquePasses}j), rapports quotidiens & échéances bancaires traités pour ${rapportRes.rows.length} PDG.`]
            );
        }

        // E. EXÉCUTION RÉPARTIE DES ROBOTS SUR 60 MIN + CONTREMAÎTRES VIP (15 MIN & :55 AVANT CLÔTURE 4H)
        const intervalleVipMs = Math.max(5, parseInt(cfg.intervalleTourBotsMinutes, 10) || 15) * 60 * 1000;
        const heuresCycleBots = Math.max(1, parseInt(cfg.cycleMarcheHeures, 10) || 4);
        const ancreCycleBotsMs = getAncreCycleParisMs(heuresCycleBots);
        const partsParisBots = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Europe/Paris',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).formatToParts(new Date());
        const hParisBots = (parseInt(partsParisBots.find(p => p.type === 'hour')?.value, 10) || 0) % 24;
        const mParisBots = parseInt(partsParisBots.find(p => p.type === 'minute')?.value, 10) || 0;
        const estDeclenchement55 = (((hParisBots + 1) % heuresCycleBots) === 0) && mParisBots >= 55 && _dernierCycleVenteBotsMs !== ancreCycleBotsMs;

        if (estDeclenchement55 || (Date.now() - _dernierTourVipAutoMs >= intervalleVipMs)) {
            try {
                await executerContremaitresVip(client);
                _dernierTourVipAutoMs = Date.now();
                if (estDeclenchement55) _dernierCycleVenteBotsMs = ancreCycleBotsMs;
            } catch (errVip) {
                console.warn('⚠️ Tour auto contremaîtres VIP différé :', errVip.message);
            }
        }

        if (_derniereMinuteSlotBots !== mParisBots) {
            try {
                await executerTourBots(client, { minuteSlot: mParisBots });
                _derniereMinuteSlotBots = mParisBots;
            } catch (errBots) {
                console.warn('⚠️ Tour réparti robots différé :', errBots.message);
            }
        }

        // F. VÉRIFICATION SATURATION MONDIALE & BASCULEMENT COLLECTIF NOUVEAU MONDE
        try {
            await verifierEtBasculerSaisonAuto(client, cfg);
        } catch (errSeason) {
            console.warn('⚠️ Vérification saison différée :', errSeason.message);
        }

        await client.query('COMMIT');
    } catch (err) {

        await client.query('ROLLBACK');
        console.error('❌ Erreur horloge serveur :', err);
    } finally {
        client.release();
    }
}

async function forcerClotureMarche4h() {
    const cfg = getGameConfig();
    const client = await pool.connect();
    const trace = [];
    try {
        await client.query('BEGIN');
        const resMkt = await client.query('SELECT * FROM market_state WHERE id = 1 FOR UPDATE');
        const mkt = resMkt.rows.at(0);
        let coursOr = parseFloat(mkt.cours_or) || 60;
        let historique = Array.isArray(mkt.historique_cours) ? mkt.historique_cours : [];
        let coursCarburant = parseFloat(mkt.cours_carburant) || 1.85;
        let historiqueCarburant = Array.isArray(mkt.historique_carburant) ? mkt.historique_carburant : [];
        let coursEau = parseFloat(mkt.cours_eau) || 2.40;
        let historiqueEau = Array.isArray(mkt.historique_eau) ? mkt.historique_eau : [];
        let historiquePromoteur = Array.isArray(mkt.historique_promoteur) ? mkt.historique_promoteur : [];

        const nbAvantRes = await client.query(`SELECT COUNT(*) AS nb FROM market_sell_orders WHERE statut = 'EN_ATTENTE'`);
        trace.push(`📋 Offres en attente détectées : ${nbAvantRes.rows.at(0).nb}`);

        await resoudreCarnetOrdres4h(client, cfg);

        const nbApresRes = await client.query(`SELECT COUNT(*) AS nb FROM market_sell_orders WHERE statut = 'EN_ATTENTE'`);
        trace.push(`✅ Carnet d'ordres résolu (restantes en attente : ${nbApresRes.rows.at(0).nb})`);

        const dyn = await calculerDynamiqueMarche4h(client, coursOr, coursCarburant, cfg);
        coursOr = dyn.nouveauCours;
        coursCarburant = dyn.nouveauCoursCarburant;

        const heuresCycle = Math.max(1, parseInt(cfg.cycleMarcheHeures, 10) || 4);
        const ancreCycleActuelMs = getAncreCycleParisMs(heuresCycle);
        const dernierCycleMs = mkt.last_market_tick ? new Date(mkt.last_market_tick).getTime() : 0;
        if (dernierCycleMs >= ancreCycleActuelMs) {
            await client.query('ROLLBACK');
            const heureDejaStr = new Date(ancreCycleActuelMs).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
            return { success: true, alreadyDone: true, trace: [`ℹ️ Clôture du cycle ${heureDejaStr} (Paris) déjà exécutée.`] };
        }
        const heureLabel = new Date(ancreCycleActuelMs).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

        historique.push({ label: heureLabel, cours: coursOr });
        if (historique.length > 24) historique.shift();
        historiqueCarburant.push({ label: heureLabel, cours: coursCarburant });
        if (historiqueCarburant.length > 24) historiqueCarburant.shift();

        coursEau = calculerNouveauCoursEau(coursEau, 0, cfg);
        historiqueEau.push({ label: heureLabel, cours: coursEau });
        if (historiqueEau.length > 24) historiqueEau.shift();

        await genererClientsMarche(client, coursOr, cfg, dyn.multDemande, true);
        trace.push(`🤝 Acheteurs internationaux renouvelés — Stock or en jeu : ${Math.round(dyn.totalStockOr || 0).toLocaleString()} g (Demande ×${dyn.multDemande}) | Or : ${coursOr} €/g | Carb : ${coursCarburant} €/L | Eau : ${coursEau} €/m³`);

        const promMin = parseFloat(cfg.promoteurRachatMinPct) || 0.70;
        const promMax = parseFloat(cfg.promoteurRachatMaxPct) || 0.95;
        const nouveauTauxPromoteur = +(promMin + Math.random() * Math.max(0, promMax - promMin)).toFixed(3);
        const prixPromoteurActuel = +(coursOr * nouveauTauxPromoteur).toFixed(2);
        historiquePromoteur.push({ label: heureLabel, cours: prixPromoteurActuel });
        if (historiquePromoteur.length > 24) historiquePromoteur.shift();
        trace.push(`🏛️ Promoteur Express actualisé : ${Math.round(nouveauTauxPromoteur * 100)}% (${prixPromoteurActuel} €/g)`);

        await client.query(
            `UPDATE market_state SET cours_or = $1, historique_cours = $2, cours_carburant = $3, historique_carburant = $4, cours_eau = $5, historique_eau = $6, taux_promoteur_actuel = $7, historique_promoteur = $8, last_market_tick = $9 WHERE id = 1`,
            [coursOr, JSON.stringify(historique), coursCarburant, JSON.stringify(historiqueCarburant), coursEau, JSON.stringify(historiqueEau), nouveauTauxPromoteur, JSON.stringify(historiquePromoteur), new Date(ancreCycleActuelMs)]
        );

        const resBots4h = await executerTourBots(client);
        if (resBots4h.active) {
            trace.push(`🤖 Robots Joueurs : ${resBots4h.botsProcessed} bot(s) ont joué et animé le marché.`);
        }

        await client.query('COMMIT');
        trace.push(`💾 Transaction SQL validée (COMMIT) à ${heureLabel} (Paris).`);
        return { success: true, trace };
    } catch (err) {
        await client.query('ROLLBACK');
        trace.push(`❌ ERREUR SQL (ROLLBACK) : ${err.message}`);
        return { success: false, error: err.message, trace };
    } finally {
        client.release();
    }
}

async function executerCronHoraire() {
    const trace = [];
    const heureParis = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
    trace.push(`⏱️ Début Cron Horaire à ${heureParis} (Paris)`);
    try {
        await synchroniserHorlogeServeur();
        const resBotsH = await executerTourBots();
        if (resBotsH.active) {
            trace.push(`🤖 Robots Joueurs : ${resBotsH.botsProcessed} bot(s) ont géré leur mine.`);
        }
        if ((resBotsH.vipBotsProcessed || 0) > 0) {
            trace.push(`👑 Contremaîtres IA VIP : ${resBotsH.vipBotsProcessed} PDG assisté(s).`);
        }
        const resStats = await pool.query(`
            SELECT COUNT(*) AS nb_mines, COALESCE(SUM(stock_or), 0) AS total_or
            FROM mines m JOIN users u ON u.id = m.user_id WHERE u.is_banned = FALSE
        `);
        const st = resStats.rows.at(0);
        trace.push(`✅ Extraction, usure, ateliers et cycles vérifiés (${st.nb_mines} mines actives, ${Math.round(parseFloat(st.total_or) || 0).toLocaleString()} g en coffres).`);
        return { success: true, trace };
    } catch (err) {
        trace.push(`❌ Erreur Cron Horaire : ${err.message}`);
        return { success: false, error: err.message, trace };
    }
}

async function forcerCycleQuotidien() {
    const trace = [];
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`
            UPDATE mines m SET jour = COALESCE(m.jour, 1) + 1
            FROM users u WHERE u.id = m.user_id AND u.is_banned = FALSE
        `);
        const rapportRes = await client.query(`
            SELECT m.user_id, m.jour, m.argent, m.stock_or, m.frais_semaine_accumules, u.username
            FROM mines m JOIN users u ON u.id = m.user_id
            WHERE u.is_banned = FALSE
        `);
        for (const rep of rapportRes.rows) {
            const msgRapport = `📊 Rapport du Jour ${rep.jour} : Stock coffre ${Math.round(parseFloat(rep.stock_or) || 0).toLocaleString()} g | Trésorerie ${Math.round(parseFloat(rep.argent) || 0).toLocaleString()} € | Frais semaine : ${Math.round(parseFloat(rep.frais_semaine_accumules) || 0).toLocaleString()} €`;
            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'MINE', $3)`,
                [rep.user_id, rep.username, msgRapport]
            );
        }
        trace.push(`📊 Rapports quotidiens publiés pour ${rapportRes.rows.length} PDG.`);

        const loansRes = await client.query(`
            SELECT l.*, u.username FROM player_loans l
            JOIN users u ON u.id = l.user_id
            JOIN mines m ON m.user_id = l.user_id
            WHERE l.statut = 'EN_COURS' AND u.is_banned = FALSE
            FOR UPDATE OF l, m
        `);
        for (const loan of loansRes.rows) {
            const echeance = parseFloat(loan.echeance_jour) || 0;
            const montantPreleve = Math.min(parseFloat(loan.restant_du), +echeance.toFixed(2));
            const nouveauRestant = Math.max(0, +(parseFloat(loan.restant_du) - montantPreleve).toFixed(2));
            const nouveauxJours = Math.max(0, (parseInt(loan.jours_restants) || 1) - 1);
            const estSolde = nouveauRestant <= 0 || nouveauxJours <= 0;
            await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [montantPreleve, loan.user_id]);
            await client.query(
                `UPDATE player_loans SET restant_du = $1, jours_restants = $2, statut = $3 WHERE id = $4`,
                [estSolde ? 0 : nouveauRestant, estSolde ? 0 : nouveauxJours, estSolde ? 'SOLDE' : 'EN_COURS', loan.id]
            );
            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                [loan.user_id, loan.username, `🏦 Échéance prêt (${loan.banque_nom}) : -${Math.round(montantPreleve).toLocaleString()} € (${estSolde ? 'Prêt soldé !' : nouveauxJours + 'j restants'}).`]
            );
        }
        trace.push(`🏦 ${loansRes.rows.length} échéance(s) de prêt traitée(s).`);

        const savingsRes = await client.query(`
            SELECT s.*, u.username FROM player_savings s
            JOIN users u ON u.id = s.user_id
            WHERE s.statut = 'BLOQUE' AND u.is_banned = FALSE
            FOR UPDATE OF s
        `);
        for (const sav of savingsRes.rows) {
            const nouveauxJours = Math.max(0, (parseInt(sav.jours_restants) || 1) - 1);
            if (nouveauxJours <= 0) {
                const gain = parseFloat(sav.gain_final) || 0;
                await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [gain, sav.user_id]);
                await client.query(`UPDATE player_savings SET jours_restants = 0, statut = 'VERSE' WHERE id = $1`, [sav.id]);
                await client.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [sav.user_id, sav.username, `📈 Placement à terme arrivé à échéance : +${Math.round(gain).toLocaleString()} € crédités !`]
                );
            } else {
                await client.query(`UPDATE player_savings SET jours_restants = $1 WHERE id = $2`, [nouveauxJours, sav.id]);
            }
        }
        trace.push(`📈 ${savingsRes.rows.length} placement(s) d'épargne vérifié(s).`);

        await client.query(`UPDATE market_state SET last_daily_tick = (NOW() AT TIME ZONE 'Europe/Paris')::DATE WHERE id = 1`);
        await client.query('COMMIT');
        return { success: true, trace };
    } catch (err) {
        await client.query('ROLLBACK');
        trace.push(`❌ Erreur Cycle Quotidien : ${err.message}`);
        return { success: false, error: err.message, trace };
    } finally {
        client.release();
    }
}

async function forcerFactureHebdomadaire() {
    const cfg = getGameConfig();
    const trace = [];
    const client = await pool.connect();

    try {
        await client.query('BEGIN');
        const resMinesWeek = await client.query(`
            SELECT m.user_id, m.jour, m.frais_semaine_accumules, m.facture_en_attente, u.username
            FROM mines m JOIN users u ON u.id = m.user_id
            WHERE u.is_banned = FALSE
            FOR UPDATE OF m
        `);

        const delaiFactureJ = Math.max(1, parseInt(cfg.delaiPaiementFactureJours, 10) || 3);
        const penalitePct = Math.max(0, parseFloat(cfg.penaliteRetardFacturePct) || 0.20);
        let nbFactures = 0;
        let totalEdite = 0;
        for (const mw of resMinesWeek.rows) {
            const cumul = parseFloat(mw.frais_semaine_accumules) || 0;
            const nouvelleFacture = +(parseFloat(mw.facture_en_attente || 0) + cumul).toFixed(2);
            const echeanceAt = nouvelleFacture > 0 ? new Date(Date.now() + delaiFactureJ * 86400000) : null;
            await client.query(
                `UPDATE mines SET frais_semaine_accumules = 0, facture_en_attente = $1, facture_echeance_at = COALESCE(facture_echeance_at, $2) WHERE user_id = $3`,
                [nouvelleFacture, echeanceAt, mw.user_id]
            );
            if (cumul > 0) {
                nbFactures += 1;
                totalEdite += cumul;
                await client.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [mw.user_id, mw.username, `🧾 Facture hebdomadaire éditée : ${Math.round(cumul).toLocaleString()} € (Total à régler : ${Math.round(nouvelleFacture).toLocaleString()} € sous ${delaiFactureJ}j avant +${Math.round(penalitePct * 100)}% de majoration).`]
                );
            }
        }

        await client.query(`UPDATE market_state SET last_weekly_tick = NOW() WHERE id = 1`);
        await client.query('COMMIT');
        trace.push(`🧾 Facturation hebdomadaire terminée : ${nbFactures} facture(s) éditée(s) pour un total de ${Math.round(totalEdite).toLocaleString()} €.`);
        return { success: true, trace };
    } catch (err) {
        await client.query('ROLLBACK');
        trace.push(`❌ Erreur Facture Hebdomadaire : ${err.message}`);
        return { success: false, error: err.message, trace };
    } finally {
        client.release();
    }
}

module.exports = { synchroniserHorlogeServeur, forcerClotureMarche4h, executerCronHoraire, forcerCycleQuotidien, forcerFactureHebdomadaire };
