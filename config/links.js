// CENTRALISATION UNIQUE DE TOUTES LES URLS DU PROJET GOLD MINE
require('dotenv').config();

const LINKS = {
    // URL de production du jeu Gold Mine (lue depuis .env / Render, ou localhost par défaut)
    appUrl: process.env.APP_URL || 'http://localhost:3000',

    // Services externes (pour l'envoi d'e-mails Brevo à venir)
    brevoApiUrl: 'https://api.brevo.com/v3/smtp/email',

    // API GitHub pour vérifier le dernier commit de la branche main
    githubCommitApiUrl: 'https://github.com/repos/Grego73/GoldMine/commits/main',
    
    // Vote officiel & API vérification IP Jeux-Alternatifs (ID 990)
    jeuxAlternatifsVoteUrl: 'https://www.jeux-alternatifs.com/Gold-Mine-jeu990_hit-parade_1_1.html',
    jeuxAlternatifsApiUrl: 'https://www.jeux-alternatifs.com/API.php',

    // API publique détection IPv4 du navigateur (pour vérification vote IPv4/IPv6)
    ipifyApiUrl: 'https://api.ipify.org?format=json',

    // Réseaux sociaux officiels Gold Mine
    facebookUrl: process.env.FACEBOOK_URL || 'https://www.facebook.com/profile.php?id=61597949047093',
    discordUrl: process.env.DISCORD_URL || 'https://discord.gg/Ee7Vj2ruzZ'
};

module.exports = LINKS;
