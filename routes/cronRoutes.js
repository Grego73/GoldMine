const express = require('express');
const router = express.Router();
const { pool, initDB } = require('../config/db');
const { loadGameConfig, getGameConfig } = require('../config/gameConfig');
const { executerCronHoraire, forcerClotureMarche4h, forcerCycleQuotidien, forcerFactureHebdomadaire } = require('../utils/gameEngine');

function verifierCleCron(req) {
    const secret = process.env.CRON_SECRET;
    if (!secret) return true;
    return req.query.key === secret || req.headers['x-cron-key'] === secret;
}

// Endpoint unique avec paramètre ?mode=hourly | market-4h | daily | weekly | all
router.get('/', async (req, res) => {
    if (!verifierCleCron(req)) return res.status(403).json({ error: 'Clé Cron invalide' });

    const mode = (req.query.mode || 'all').toLowerCase();
    const rapports = {};
    const debutMs = Date.now();

    try {
        const cfg = getGameConfig();
        if (!cfg || Object.keys(cfg).length === 0) {
            await initDB();
            await loadGameConfig();
        }

        if (mode === 'hourly' || mode === 'all') {
            rapports.hourly = await executerCronHoraire();
        }
        if (mode === 'market-4h' || mode === 'all') {
            rapports.market4h = await forcerClotureMarche4h();
        }
        if (mode === 'daily' || mode === 'all') {
            rapports.daily = await forcerCycleQuotidien();
        }
        if (mode === 'weekly' || mode === 'all') {
            rapports.weekly = await forcerFactureHebdomadaire();
        }

        const ok = Object.values(rapports).every(r => r && r.success);
        const dureeMs = Date.now() - debutMs;
        const resume = Object.entries(rapports)
            .map(([k, v]) => `${k}: ${v && v.success ? (v.message || 'OK') : (v?.error || 'Erreur')}`)
            .join(' | ');

        const actionLog = `${ok ? 'CRON_OK' : 'CRON_ERR'} [${mode.toUpperCase()}] (${dureeMs}ms) — ${resume}`;
        await pool.query(
            `INSERT INTO admin_logs (admin_username, action) VALUES ($1, $2)`,
            ['CRON-JOB', actionLog]
        ).catch(() => {});

        res.status(ok ? 200 : 500).json({ success: ok, mode, dureeMs, rapports });
    } catch (err) {
        const dureeMs = Date.now() - debutMs;
        await pool.query(
            `INSERT INTO admin_logs (admin_username, action) VALUES ($1, $2)`,
            ['CRON-JOB', `CRON_ERR [${mode.toUpperCase()}] (${dureeMs}ms) — Exception: ${err.message}`]
        ).catch(() => {});
        res.status(500).json({ success: false, mode, error: err.message });
    }
});

module.exports = router;
