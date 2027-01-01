// CENTRALISATION UNIQUE DE TOUTES LES URLS DU PROJET GOLD MINE
require('dotenv').config();

const LINKS = {
    // URL de production du jeu Gold Mine (lue depuis .env / Render, ou localhost par défaut)
    appUrl: process.env.APP_URL || 'http://localhost:3000',

    // Passerelle vers la communauté et l'aide sur TchatGC
    tchatgcUrl: process.env.TCHATGC_URL || 'https://tchatgc-1.onrender.com',

    // Services externes (pour l'envoi d'e-mails Brevo à venir)
    brevoApiUrl: 'https://api.brevo.com/v3/smtp/email',

    // API GitHub pour vérifier le dernier commit de la branche main
    githubCommitApiUrl: 'https://github.com/repos/Grego73/GoldMine/commits/main',
    
    // Vote officiel & API vérification IP Jeux-Alternatifs (ID 990)
    jeuxAlternatifsVoteUrl: 'https://www.jeux-alternatifs.com/Gold-Mine-jeu990_hit-parade_1_1.html',
    jeuxAlternatifsApiUrl: 'https://www.jeux-alternatifs.com/API.php',

    // API publique détection IPv4 du navigateur (pour vérification vote IPv4/IPv6)
    ipifyApiUrl: 'https://api.ipify.org?format=json'
};

module.exports = LINKS;
