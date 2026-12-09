function calculerNouveauCoursEau(coursEauActuel, tonnesLavees4h, cfg) {
    const eauInit = parseFloat(cfg.coursEauInitial) || 2.40;
    const eauMin = parseFloat(cfg.coursEauMin) || 1.20;
    const eauMax = parseFloat(cfg.coursEauMax) || 5.50;
    const base = Number.isFinite(coursEauActuel) && coursEauActuel > 0 ? coursEauActuel : eauInit;

    // Variation saisonnière / hydrique (-4% à +4%) + légère tension selon l'activité minière
    const tensionActivite = Math.min(0.02, (parseFloat(tonnesLavees4h) || 0) * 0.000005);
    const aleaHydrique = (Math.random() * 0.08) - 0.039 + tensionActivite;
    return Math.max(eauMin, Math.min(eauMax, +(base * (1 + aleaHydrique)).toFixed(2)));
}

function calculerCoutEauLavage(tonnesLavees, coursEau, cfg) {
    const tonnes = Math.max(0, parseFloat(tonnesLavees) || 0);
    if (tonnes <= 0) return { volumeM3: 0, coutEuros: 0 };

    const consoParTonne = parseFloat(cfg.consoEauParTonneLavage) || 2.5;
    const prixM3 = parseFloat(coursEau) || parseFloat(cfg.coursEauInitial) || 2.40;
    const volumeM3 = +(tonnes * consoParTonne).toFixed(1);
    const coutEuros = +(volumeM3 * prixM3).toFixed(2);
    return { volumeM3, coutEuros };
}

module.exports = {
    calculerNouveauCoursEau,
    calculerCoutEauLavage
};
