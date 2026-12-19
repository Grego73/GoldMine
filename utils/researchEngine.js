const TECHS_CATALOG = [
    {
        key: 'rendement_lavage',
        nom: '⚗️ Hydrométallurgie & Gravimétrie',
        desc: 'Améliore la récupération des particules d’or fin dans les tables à secousses et circuits CIL.',
        cfgKey: 'bonusRdLavagePct',
        defaultPct: 0.04,
        signe: '+',
        unite: 'Or extrait',
        maxNiv: 5
    },
    {
        key: 'economie_carburant',
        nom: '⛽ Motorisation & Éco-Conduite',
        desc: 'Optimise l’injection des tombereaux et excavatrices lourdes en rampe.',
        cfgKey: 'bonusRdCarburantPct',
        defaultPct: 0.05,
        signe: '-',
        unite: 'Carburant',
        maxNiv: 5
    },
    {
        key: 'economie_eau',
        nom: '💧 Recyclage Eau en Circuit Fermé',
        desc: 'Filtre et réinjecte l’eau des bassins de décantation vers les trommels de lavage.',
        cfgKey: 'bonusRdEauPct',
        defaultPct: 0.08,
        signe: '-',
        unite: 'Eau lavage',
        maxNiv: 5
    },
    {
        key: 'longevite_engins',
        nom: '🛡️ Alliages Haute Résistance',
        desc: 'Renforce les godets, bennes et roulements contre l’abrasion des roches profondes.',
        cfgKey: 'bonusRdUsurePct',
        defaultPct: 0.06,
        signe: '-',
        unite: 'Usure engins',
        maxNiv: 5
    },
    {
        key: 'forage_profond',
        nom: '🛰️ Géophysique & Carottage Profond',
        desc: 'Accélère les sondages carottés et réduit le coût d’exploration jusqu’à 1 000 m.',
        cfgKey: 'bonusRdForagePct',
        defaultPct: 0.07,
        signe: '-',
        unite: 'Coût/Durée forage',
        maxNiv: 5
    }
];

function getMaxNiveauRecherche(niveauJoueur, cfg) {
    const niv = Math.max(1, parseInt(niveauJoueur, 10) || 1);
    const parNiv = Math.max(1, parseInt(cfg?.niveauxRdParNiveauJoueur, 10) || 5);
    return niv * parNiv;
}

function calculerBonusRecherche(researchLevels, cfg, niveauJoueur = 100) {
    const lvls = (researchLevels && typeof researchLevels === 'object') ? researchLevels : {};
    const maxPlafond = getMaxNiveauRecherche(niveauJoueur, cfg);

    const nLavage = Math.min(maxPlafond, Math.max(0, parseInt(lvls.rendement_lavage, 10) || 0));
    const nCarb = Math.min(maxPlafond, Math.max(0, parseInt(lvls.economie_carburant, 10) || 0));
    const nEau = Math.min(maxPlafond, Math.max(0, parseInt(lvls.economie_eau, 10) || 0));
    const nUsure = Math.min(maxPlafond, Math.max(0, parseInt(lvls.longevite_engins, 10) || 0));
    const nForage = Math.min(maxPlafond, Math.max(0, parseInt(lvls.forage_profond, 10) || 0));

    const pctLavage = parseFloat(cfg.bonusRdLavagePct) || 0.04;
    const pctCarb = parseFloat(cfg.bonusRdCarburantPct) || 0.05;
    const pctEau = parseFloat(cfg.bonusRdEauPct) || 0.08;
    const pctUsure = parseFloat(cfg.bonusRdUsurePct) || 0.06;
    const pctForage = parseFloat(cfg.bonusRdForagePct) || 0.07;

    return {
        multOr: 1 + nLavage * pctLavage,
        multCarburant: Math.max(0.20, 1 - nCarb * pctCarb),
        multEau: Math.max(0.20, 1 - nEau * pctEau),
        multUsure: Math.max(0.20, 1 - nUsure * pctUsure),
        multForage: Math.max(0.25, 1 - nForage * pctForage)
    };
}

function calculerCoutProchainNiveau(niveauActuel, cfg) {
    const base = parseFloat(cfg.coutBaseRecherche) || 25000;
    const mult = parseFloat(cfg.multCoutRecherche) || 2.2;
    return Math.round(base * Math.pow(mult, Math.max(0, parseInt(niveauActuel, 10) || 0)));
}

module.exports = {
    TECHS_CATALOG,
    getMaxNiveauRecherche,
    calculerBonusRecherche,
    calculerCoutProchainNiveau
};

