const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const { getGameConfig } = require('../config/gameConfig');
const { TECHS_CATALOG, calculerBonusRecherche, calculerCoutProchainNiveau } = require('../utils/researchEngine');

function requireAuth(req, res, next) {
    const uid = req.session && (req.session.userId || (req.session.user && req.session.user.id));
    if (!uid) return res.status(401).json({ error: 'Non connecté' });
    req.session.userId = uid;
    next();
}

// =========================================================================
// 1. ÉTAT DES TECHNOLOGIES R&D DU PDG
// =========================================================================
router.get('/', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const cfg = getGameConfig();
    try {
        const mineRes = await pool.query('SELECT argent, research_levels FROM mines WHERE user_id = $1', [userId]);
        const lvls = (mineRes.rows.at(0)?.research_levels && typeof mineRes.rows.at(0).research_levels === 'object')
            ? mineRes.rows.at(0).research_levels
            : {};

        const techs = TECHS_CATALOG.map(t => {
            const niv = Math.min(t.maxNiv, Math.max(0, parseInt(lvls[t.key], 10) || 0));
            const pctVal = parseFloat(cfg[t.cfgKey]) || t.defaultPct;
            const bonusActuelPct = Math.round(niv * pctVal * 100);
            const bonusProchainPct = Math.round((niv + 1) * pctVal * 100);
            const coutProchain = niv < t.maxNiv ? calculerCoutProchainNiveau(niv, cfg) : 0;

            return {
                key: t.key,
                nom: t.nom,
                desc: t.desc,
                signe: t.signe,
                unite: t.unite,
                niveau: niv,
                maxNiv: t.maxNiv,
                bonusActuelPct,
                bonusProchainPct,
                coutProchain
            };
        });

        res.json({
            argent: parseFloat(mineRes.rows.at(0)?.argent) || 0,
            bonus: calculerBonusRecherche(lvls, cfg),
            techs
        });
    } catch (err) {
        console.error('Erreur GET /api/research :', err);
        res.status(500).json({ error: 'Erreur chargement module R&D' });
    }
});

// =========================================================================
// 2. DÉBLOQUER / AMÉLIORER UNE TECHNOLOGIE R&D
// =========================================================================
router.post('/upgrade', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const techKey = (req.body.techKey || '').trim();
    const tech = TECHS_CATALOG.find(t => t.key === techKey);
    if (!tech) return res.status(400).json({ error: 'Technologie R&D inconnue.' });

    const cfg = getGameConfig();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT argent, research_levels FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);

        const argent = parseFloat(mineRes.rows.at(0).argent) || 0;
        const lvls = (mineRes.rows.at(0).research_levels && typeof mineRes.rows.at(0).research_levels === 'object')
            ? { ...mineRes.rows.at(0).research_levels }
            : {};

        const nivActuel = Math.min(tech.maxNiv, Math.max(0, parseInt(lvls[tech.key], 10) || 0));
        if (nivActuel >= tech.maxNiv) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `La technologie "${tech.nom}" est déjà au niveau maximum (${tech.maxNiv}/${tech.maxNiv}).` });
        }

        const cout = calculerCoutProchainNiveau(nivActuel, cfg);
        if (argent < cout) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante (${cout.toLocaleString()} € requis pour le Niveau ${nivActuel + 1}).` });
        }

        const nouveauNiv = nivActuel + 1;
        lvls[tech.key] = nouveauNiv;

        await client.query(
            'UPDATE mines SET argent = argent - $1, research_levels = $2, updated_at = NOW() WHERE user_id = $3',
            [cout, JSON.stringify(lvls), userId]
        );

        const msg = `🔬 R&D : ${tech.nom} améliorée au Niveau ${nouveauNiv}/${tech.maxNiv} (-${cout.toLocaleString()} €) !`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'MINE', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /api/research/upgrade :', err);
        res.status(500).json({ error: 'Erreur amélioration technologie R&D' });
    } finally {
        client.release();
    }
});

module.exports = router;
