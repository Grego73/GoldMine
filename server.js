const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const path = require('path');
require('dotenv').config();

const { pool, initDB } = require('./config/db');
const { loadGameConfig } = require('./config/gameConfig');
const LINKS = require('./config/links');
const { APP_VERSION } = require('./config/version');
const { synchroniserHorlogeServeur } = require('./utils/gameEngine');

const authRoutes = require('./routes/authRoutes');
const gameRoutes = require('./routes/gameRoutes');
const adminRoutes = require('./routes/adminRoutes');
const equipmentRoutes = require('./routes/equipmentRoutes');
const { router: hrRoutes } = require('./routes/hrRoutes');
const bankRoutes = require('./routes/bankRoutes');
const consortiumRoutes = require('./routes/consortiumRoutes');
const researchRoutes = require('./routes/researchRoutes');
const cronRoutes = require('./routes/cronRoutes');
const { router: vipRoutes, stripeWebhookHandler } = require('./routes/vipRoutes');
const forumRoutes = require('./routes/forumRoutes');
const chatRoutes = require('./routes/chatRoutes');
const goldAdsRoutes = require('./routes/goldAdsRoutes');
const holdingRoutes = require('./routes/holdingRoutes');
const app = express();
const PORT = process.env.PORT || 3000;
let isMaintenance = true;
let isTickRunning = false;
let clockInterval = null;

app.set('trust proxy', 1);
app.post('/api/vip/webhook', express.raw({ type: 'application/json' }), stripeWebhookHandler);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
    store: new PgSession({
        pool,
        tableName: 'user_sessions',
        createTableIfMissing: true
    }),
    secret: process.env.SESSION_SECRET || 'gold-mine-secret-key-2026',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: process.env.NODE_ENV === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000
    }
}));

const _lastPresencePing = new Map();
app.use((req, res, next) => {
    if (req.session && req.session.userId && req.path !== '/api/auth/logout') {
        const uid = Number(req.session.userId);
        const now = Date.now();
        if (now - (_lastPresencePing.get(uid) || 0) > 20 * 1000) {
            if (_lastPresencePing.size > 5000) _lastPresencePing.clear();
            _lastPresencePing.set(uid, now);
            pool.query('UPDATE users SET last_active_at = CURRENT_TIMESTAMP WHERE id = $1', [uid]).catch(() => {});
        }
    }
    next();
});

app.use((req, res, next) => {
    if (req.path.endsWith('.html') || req.path === '/' || req.path.endsWith('.js')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
    next();
});

function getBaseUrlSeo(req) {
    if (LINKS.appUrl && !LINKS.appUrl.includes('localhost')) {
        return LINKS.appUrl.replace(/\/+$/, '');
    }
    return `${req.protocol}://${req.get('host')}`;
}

app.get('/robots.txt', (req, res) => {
    const baseUrl = getBaseUrlSeo(req);
    res.type('text/plain').send(
        `User-agent: *\nAllow: /\nAllow: /index.html\nAllow: /regles.html\nAllow: /mentions-legales.html\nAllow: /cgu.html\nAllow: /confidentialite.html\nAllow: /cookies.html\nAllow: /contact.html\nDisallow: /game.html\nDisallow: /admin/\nDisallow: /api/\nSitemap: ${baseUrl}/sitemap.xml\n`
    );
});

app.get(['/sitemap.xml', '/sitemap-gm.xml'], (req, res) => {
    const baseUrl = getBaseUrlSeo(req);
    const today = new Date().toISOString().slice(0, 10);
    const xmlNs = 'http://' + 'www.sitemaps.org' + '/schemas/sitemap/0.9';
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="${xmlNs}">
  <url><loc>${baseUrl}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>
  <url><loc>${baseUrl}/regles.html</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>${baseUrl}/contact.html</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>
  <url><loc>${baseUrl}/mentions-legales.html</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.4</priority></url>
  <url><loc>${baseUrl}/cgu.html</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.5</priority></url>
  <url><loc>${baseUrl}/confidentialite.html</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.4</priority></url>
  <url><loc>${baseUrl}/cookies.html</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.4</priority></url>
</urlset>`);
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/links', (req, res) => res.json(LINKS));
app.get('/api/version', (req, res) => res.json({ version: APP_VERSION }));

function demarrerHorloge() {
    if (clockInterval) return;
    clockInterval = setInterval(async () => {
        if (isMaintenance || isTickRunning) return;
        isTickRunning = true;
        try {
            await synchroniserHorlogeServeur();
        } finally {
            isTickRunning = false;
        }
    }, 5 * 60 * 1000);
}

// Routes toujours accessibles (même en maintenance)
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/cron', async (req, res, next) => {
    try { await loadGameConfig(); } catch (e) {}
    next();
}, cronRoutes);

app.get('/api/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'ok', maintenance: isMaintenance, timestamp: new Date().toISOString() });
    } catch (err) {
        res.status(500).json({ status: 'error', error: err.message });
    }
});

// Verrou de maintenance pour les routes de jeu uniquement (avec tentative de reprise auto)
app.use('/api', async (req, res, next) => {
    if (isMaintenance) {
        try {
            await loadGameConfig();
            isMaintenance = false;
            demarrerHorloge();
            console.log('✅ Base de données prête : sortie automatique du mode maintenance.');
            return next();
        } catch (e) {
            return res.status(503).json({
                maintenance: true,
                error: 'Site en maintenance : base de données temporairement inaccessible ou non configurée.'
            });
        }
    }
    next();
});

app.use('/api/game', gameRoutes);
app.use('/api/equipment', equipmentRoutes);
app.use('/api/hr', hrRoutes);
app.use('/api/bank', bankRoutes);
app.use('/api/consortium', consortiumRoutes);
app.use('/api/research', researchRoutes);
app.use('/api/vip', vipRoutes);
app.use('/api/forum', forumRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/gold-ads', goldAdsRoutes);
app.use('/api/holding', holdingRoutes);

async function startServer() {
    try {
        await initDB();
        await loadGameConfig();
        isMaintenance = false;
        await synchroniserHorlogeServeur();
        demarrerHorloge();

        console.log(`🚀 Gold Mine v${APP_VERSION} opérationnel (Mode BDD strict actif).`);
    } catch (err) {
        isMaintenance = true;
        console.error('⚠️ Serveur démarré en MODE MAINTENANCE :', err.message);
    }

    app.listen(PORT, () => {
        console.log(`🌐 Serveur HTTP à l'écoute sur le port ${PORT}`);
    });
}

startServer();
