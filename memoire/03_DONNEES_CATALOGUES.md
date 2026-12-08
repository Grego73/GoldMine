# 📦 MÉMOIRE 3/3 : SAUVEGARDE DES DONNÉES & CATALOGUES — GOLD MINE (V1.6.0)

=== 1. VARIABLES D'ÉQUILIBRAGE (/admin/settings.html — 98 variables) ===

argentDepart ; Trésorerie de départ d'un nouveau PDG (€) ; 15000
coursOrInitial ; Cours initial de l'or au démarrage (€/g) ; 60
coursOrMin ; Plancher mondial du cours de l'or (€/g) ; 35
coursOrMax ; Plafond mondial du cours de l'or (€/g) ; 110
coursCarburantInitial ; Cours initial du carburant (€/L) ; 1.85
coursCarburantMin ; Plancher du cours du carburant (€/L) ; 1.20
coursCarburantMax ; Plafond du cours du carburant (€/L) ; 3.20
coutMineur ; Coût recrutement 1 mineur (€) ; 800
salaireMineurJour ; Salaire quotidien 1 mineur (€/j) ; 120
prodMineurTonnes ; Extraction quotidienne 1 mineur (t/j) ; 1.5
coutForeuse ; Coût achat foreuse de base (€) ; 5000
carburantForeuseJour ; Carburant foreuse de base (€/j) ; 450
prodForeuseTonnes ; Extraction foreuse de base (t/j) ; 30
usureParForeuse ; Usure quotidienne foreuse de base (%/j) ; 4
coutRevision ; Coût révision atelier de base (€) ; 900
tauxRevisionUsurePct ; Coefficient révision proportionnel à l'usure (0.35 = 35% du prix neuf à 100%) ; 0.35
coutPanneForcee ; Coût dépannage d'urgence (€) ; 2500
coutPrime ; Coût prime moral +15% (€) ; 600
coutCarottage ; Coût carottage géologique (€) ; 1500
vitesseForageMetresHeure ; Vitesse de sondage géologique (m/h) ; 5
profondeurMaxForagePetit ; Profondeur max sondage Foreuse Petit (m) ; 20
profondeurMaxForageMoyen ; Profondeur max sondage Foreuse Moyen (m) ; 40
profondeurMaxForageGeant ; Profondeur max sondage Foreuse Géant (m) ; 60
tauxOuvertureFossePct ; Coût ouverture de fosse en % de la valeur estimée de l'or (0.30 = 30%) ; 0.30
maxConcessionsActives ; Nombre maximum de concessions ouvertes simultanément ; 5
ratioSterilesDecapage ; Part de terre stérile à décaper par rapport à la réserve (0.15 = 15%) ; 0.15
coutDemenagement ; Coût déménagement équipe (€) ; 1000
taxeMiniere ; Redevance minière sur ventes (0.08 = 8%) ; 0.08
chanceEvenement ; Probabilité quotidienne d'incident (0.25 = 25%) ; 0.25
heureClotureJour ; Heure de référence clôture (h) ; 3
margeNegociationMax ; Marge négociation client max (0.15 = 15%) ; 0.15
coutUniteMarketing ; Coût campagne marketing +10 pts (€) ; 1200
usureMarketingJour ; Baisse quotidienne notoriété (0.05 = 5%) ; 0.05
seuilEtudeMarche ; Points marketing requis pour étude de marché ; 25
impactOffreDemande ; Impact ventes sur cours mondial ; 0.02
dureeEnchereDefautHeures ; Durée enchère par défaut (heures) ; 4
dureeMaxEnchereHeures ; Durée max enchère (168h = 7 jours) ; 168
pasEnchereMinPct ; Surenchère minimale (0.05 = +5%) ; 0.05
commissionBrocantePct ; Commission vente occasion/enchère (0.05 = 5%) ; 0.05
coeffLoyerJeu ; Coefficient loyer parc officiel (0.08 = 8%) ; 0.08
dureeMaxLocationJours ; Durée max contrat location (jours) ; 7
commissionLocationPdgPct ; Commission location entre PDG (0.05 = 5%) ; 0.05
usureLocataireMultiplicateur ; Multiplicateur usure engin loué (1.2) ; 1.2
recompenseTutorielEtape ; Récompense de base par étape du tutoriel (€) ; 2000
conducteursRequisParEngin ; Conducteurs requis par engin (24h/24) ; 2
enginsParMecano ; Nombre d'engins gérés par 1 mécanicien ; 3
ouvriersParChef ; Nombre max d'ouvriers par chef d'équipe ; 8
coutConducteur ; Coût recrutement 1 conducteur (€) ; 1000
salaireConducteurJour ; Salaire quotidien 1 conducteur (€/j) ; 160
coutMecano ; Coût recrutement 1 mécanicien (€) ; 1400
salaireMecanoJour ; Salaire quotidien 1 mécanicien (€/j) ; 210
coutChef ; Coût recrutement 1 chef d'équipe (€) ; 2200
salaireChefJour ; Salaire quotidien 1 chef d'équipe (€/j) ; 320
coutRecrutementCadre ; Coût recrutement 1 directeur trombinoscope (€) ; 5000
salaireCadreJour ; Salaire quotidien 1 directeur trombinoscope (€/j) ; 550
bonusTrombinoscopeCompletPct ; Bonus production si trombinoscope complet (0.15 = +15%) ; 0.15
malusManqueChefPct ; Malus production si manque de chef (0.20 = -20%) ; 0.20
usureSansMecanoMult ; Multiplicateur usure si manque de mécano (1.5 = +50%) ; 1.5
prixPieceForage ; Prix de base pièce Concessionnaire Forage (€) ; 550
prixPieceLevage ; Prix de base pièce Concessionnaire Grue / Levage (€) ; 600
prixPieceDecapage ; Prix de base pièce Concessionnaire Bulldozer / Décapage (€) ; 650
prixPieceExcavation ; Prix de base pièce Concessionnaire Excavation (€) ; 500
prixPieceTransport ; Prix de base pièce Concessionnaire Transport (€) ; 600
prixPieceChargement ; Prix de base pièce Concessionnaire Chargement (€) ; 550
prixPieceTremie ; Prix de base pièce Concessionnaire Trémie (€) ; 450
prixPieceConvoyeur ; Prix de base pièce Concessionnaire Convoyeur (€) ; 500
prixPieceTraitement ; Prix de base pièce Concessionnaire Traitement (€) ; 800
prixPieceLavage ; Prix de base pièce Concessionnaire Lavage (€) ; 900
coeffPiecePetit ; Multiplicateur prix pièce gabarit Petit ; 1
coeffPieceMoyen ; Multiplicateur prix pièce gabarit Moyen ; 2
coeffPieceGeant ; Multiplicateur prix pièce gabarit Géant ; 4
nbClientsMarche ; Nombre de clients actifs par cycle de 4h ; 6
cycleMarcheHeures ; Durée d'un cycle de marché et prix clients (h) ; 4
ratioEndettementMax ; Plafond emprunt en % du patrimoine net (0.33 = 33%) ; 0.33
tauxBanqueRegionale ; Taux d'intérêt Crédit Minier Régional (0.05 = 5%) ; 0.05
tauxBanqueAlpes ; Taux d'intérêt Banque Industrielle des Alpes (0.08 = 8%) ; 0.08
tauxFondsAurifere ; Taux d'intérêt Fonds Investissement Aurifère (0.12 = 12%) ; 0.12
tauxEpargne7j ; Rendement placement bloqué 7 jours (0.03 = 3%) ; 0.03
tauxEpargne14j ; Rendement placement bloqué 14 jours (0.07 = 7%) ; 0.07
penaliteRetardBanque ; Pénalité si échéance impayée (0.02 = 2%) ; 0.02
coutDetecteur1 ; Coût achat Détecteur VLF Niv. 1 (€) ; 1500
bonusDetecteur1Pct ; Bonus rendement orpaillage Détecteur Niv. 1 (0.25 = +25%) ; 0.25
coutDetecteur2 ; Coût achat Détecteur Multi-Fréquences Niv. 2 (€) ; 4500
bonusDetecteur2Pct ; Bonus rendement orpaillage Détecteur Niv. 2 (0.60 = +60%) ; 0.60
coutDetecteur3 ; Coût achat Détecteur Induction Pulsée Niv. 3 (€) ; 12000
bonusDetecteur3Pct ; Bonus rendement orpaillage Détecteur Niv. 3 (1.00 = +100%) ; 1.00
dureeReparationPetitH ; Durée réparation panne gabarit Petit (heures) ; 1
dureeReparationMoyenH ; Durée réparation panne gabarit Moyen (heures) ; 2
dureeReparationGeantH ; Durée réparation panne gabarit Géant (heures) ; 4
delaiNouveauFilonHeures ; Délai réapparition nouveau filon après refus (heures) ; 24
seuilPrestigePatrimoine ; Patrimoine de base requis pour changer de niveau (€) ; 10000000
multiplicateurNiveauPrix ; Multiplicateur des prix et gains par niveau (1000 = +3 zéros) ; 1000
bonusOrParPointPrestigePct ; Bonus rendement or par point de prestige (0.002 = +0.2%) ; 0.002
tauxConservationNotorietePrestige ; Part de notoriété conservée au changement de niveau (0.25 = 25%) ; 0.25
tonnesRemblaiParMetre ; Tonnes de remblai à déplacer par mètre de profondeur lors d’une réhabilitation ; 15

=== 2. BOUTIQUE ENGINS (/admin/catalog.html — 30 équipements : 10 familles x 3 gabarits) ===

Foreuse Portative 20m ; Forage ; Petit ; 4500 ; 2 ; 5 ; 380 ; 3.5 ; 1
Foreuse Hydraulique 40m ; Forage ; Moyen ; 19000 ; 8 ; 16 ; 950 ; 2.8 ; 2
Foreuse Profonde 60m ; Forage ; Géant ; 72000 ; 25 ; 50 ; 2900 ; 2.2 ; 4
Grue Mobile 15t (Niv. 1) ; Levage ; Petit ; 5500 ; 2 ; 5 ; 350 ; 3.0 ; 1
Grue Télescopique 50t (Niv. 2) ; Levage ; Moyen ; 21000 ; 8 ; 16 ; 900 ; 2.5 ; 2
Grue Portique Lourde 150t (Niv. 3) ; Levage ; Géant ; 78000 ; 25 ; 50 ; 2600 ; 2.0 ; 4
Bulldozer Compact D4 ; Décapage ; Petit ; 6500 ; 2 ; 5 ; 500 ; 3.8 ; 1
Bulldozer sur Chenilles D7 ; Décapage ; Moyen ; 25000 ; 8 ; 16 ; 1300 ; 3.0 ; 2
Bulldozer Minier D11 ; Décapage ; Géant ; 95000 ; 25 ; 50 ; 4100 ; 2.4 ; 4
Mini-pelle Compacte ; Excavation ; Petit ; 5000 ; 2 ; 5 ; 450 ; 4.0 ; 1
Pelleteuse Hydraulique 35t ; Excavation ; Moyen ; 22000 ; 8 ; 16 ; 1200 ; 3.2 ; 2
Excavatrice Géante 120t ; Excavation ; Géant ; 85000 ; 25 ; 50 ; 3800 ; 2.5 ; 4
Dumper Articulé 15t ; Transport ; Petit ; 7000 ; 2 ; 5 ; 520 ; 3.8 ; 1
Tombereau 35t ; Transport ; Moyen ; 26000 ; 8 ; 16 ; 1350 ; 3.0 ; 2
Tombereau Minier 100t ; Transport ; Géant ; 95000 ; 25 ; 50 ; 4200 ; 2.4 ; 4
Chargeuse Compacte 924 ; Chargement ; Petit ; 6000 ; 2 ; 5 ; 480 ; 3.8 ; 1
Chargeuse sur Pneus 966 ; Chargement ; Moyen ; 24000 ; 8 ; 16 ; 1250 ; 3.0 ; 2
Chargeuse Géante 994K ; Chargement ; Géant ; 90000 ; 25 ; 50 ; 4000 ; 2.4 ; 4
Trémie d'Alimentation 10t ; Trémie ; Petit ; 3500 ; 2 ; 5 ; 180 ; 2.8 ; 1
Trémie Industrielle 30t ; Trémie ; Moyen ; 14000 ; 8 ; 16 ; 450 ; 2.2 ; 2
Trémie Haute Capacité 80t ; Trémie ; Géant ; 52000 ; 25 ; 50 ; 1400 ; 1.8 ; 4
Convoyeur Mobile 15m ; Convoyeur ; Petit ; 4000 ; 2 ; 5 ; 220 ; 3.2 ; 1
Convoyeur Industriel 30m ; Convoyeur ; Moyen ; 16000 ; 8 ; 16 ; 580 ; 2.6 ; 2
Convoyeur Géant 60m ; Convoyeur ; Géant ; 60000 ; 25 ; 50 ; 1800 ; 2.0 ; 4
Concasseur Mobile ; Traitement ; Petit ; 12000 ; 2 ; 5 ; 750 ; 3.5 ; 1
Concasseur Primaire ; Traitement ; Moyen ; 42000 ; 8 ; 16 ; 1950 ; 2.8 ; 2
Complexe de Broyage ; Traitement ; Géant ; 140000 ; 25 ; 50 ; 5800 ; 2.2 ; 4
Rampe de Lavage ; Lavage ; Petit ; 9000 ; 2 ; 5 ; 600 ; 3.6 ; 1
Trommel Industriel ; Lavage ; Moyen ; 35000 ; 8 ; 16 ; 1650 ; 2.9 ; 2
Station CIL Haute Capacité ; Lavage ; Géant ; 180000 ; 25 ; 50 ; 7500 ; 2.0 ; 4

=== 3. CLIENTS ACHETEURS (/admin/catalog.html — 10 clients) ===

Joaillerie Place Vendôme ; Entreprise ; Luxe & Horlogerie ; 50 ; 250 ; 0.04 ; 0.12 ; 20
Fonderie Nationale Suisse ; Entreprise ; Raffinage ; 200 ; 1000 ; 0.00 ; 0.05 ; 25
Collectionneur Privé Genève ; Particulier ; Investissement ; 10 ; 80 ; 0.02 ; 0.10 ; 30
Banque Centrale Réserve ; Événementiel ; Souverain ; 500 ; 2500 ; 0.05 ; 0.15 ; 10
Manufacture Électronique Tokyo ; Entreprise ; Industrie Tech ; 150 ; 600 ; 0.01 ; 0.07 ; 25
Hôtel des Monnaies ; Entreprise ; Frappe Monétaire ; 300 ; 1200 ; 0.02 ; 0.08 ; 15
Bijoutier Artisan Lyon ; Particulier ; Artisanat ; 15 ; 90 ; 0.03 ; 0.09 ; 30
Fonds Souverain Abu Dhabi ; Événementiel ; Fonds d'Investissement ; 800 ; 3000 ; 0.06 ; 0.16 ; 8
Laboratoire Aérospatial Munich ; Entreprise ; Haute Technologie ; 100 ; 450 ; 0.03 ; 0.10 ; 20
Négociant Métaux Précieux Londres ; Entreprise ; Courtage International ; 400 ; 1800 ; 0.01 ; 0.06 ; 18