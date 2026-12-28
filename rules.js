// Règles de catégorisation — la PREMIÈRE qui correspond gagne.
// g : besoins | envies | epargne | revenus | neutre (mouvements entre tes comptes, ignorés)
// s : 'credit' = seulement les entrées d'argent
const CATS = [
  {n:'Salaire', g:'revenus', s:'credit', k:['salaire','paie','remuneration','vir sepa recu /de']},
  {n:'Aides & remboursements', g:'revenus', s:'credit', k:['caf','cpam','ameli','mutuelle','pole emploi','france travail','dgfip','remboursement']},
  {n:'Épargne & placements', g:'epargne', k:['livret','ldds','pel','assurance vie','pea','boursorama','trade republic','epargne','linxea','yomoni']},
  {n:'Virements internes', g:'neutre', k:['virement interne','vir vers compte','vir de mon compte']},
  {n:'Logement', g:'besoins', k:['loyer','foncia','nexity','syndic','credit immo','pret immo','echeance pret','assurance habitation']},
  {n:'Énergie & eau', g:'besoins', k:['edf','engie','totalenergies elec','veolia','suez','eau de paris','ekwateur']},
  {n:'Télécom & internet', g:'besoins', k:['free mobile','free telecom','freebox','orange','sfr','bouygues','sosh','red by']},
  {n:'Courses', g:'besoins', k:['carrefour','monoprix','franprix','leclerc','auchan','lidl','intermarche','casino','picard','biocoop','naturalia','aldi','super u','u express','boulangerie','primeur']},
  {n:'Transports', g:'besoins', k:['navigo','ratp','sncf','ouigo','uber trip','bolt','blablacar','totalenergies','total access','esso','shell','peage','vinci autoroute','parking','lime','velib']},
  {n:'Santé', g:'besoins', k:['pharmacie','doctolib','medecin','dentiste','opticien','laboratoire','hopital','kine']},
  {n:'Assurances & banque', g:'besoins', k:['assurance','maif','macif','axa','allianz','cotisation','jazz','sobrio','frais bancaires','commission']},
  {n:'Impôts', g:'besoins', k:['impot','dgfip','tresor public','taxe']},
  {n:'Abonnements', g:'envies', k:['netflix','spotify','deezer','disney','canal','prime video','amazon prime','apple.com','icloud','google one','youtube','basic fit','fitness park','neoness','chatgpt','openai','claude.ai']},
  {n:'Restaurants & bars', g:'envies', k:['restaurant','resto','brasserie','bistro','cafe','bar ','mcdo','mcdonald','burger','kfc','sushi','pizza','deliveroo','uber eats','ubereats','just eat','starbucks']},
  {n:'Shopping', g:'envies', k:['amazon','zalando','vinted','zara','h&m','uniqlo','decathlon','fnac','darty','ikea','leroy merlin','sephora','shein','action']},
  {n:'Loisirs & sorties', g:'envies', k:['cinema','ugc','pathe','mk2','fnac spectacles','ticketmaster','musee','theatre','concert','steam','playstation','nintendo','librairie']},
  {n:'Voyages', g:'envies', k:['airbnb','booking','hotel','air france','easyjet','ryanair','transavia','trainline']},
  {n:'Retraits espèces', g:'envies', k:['retrait dab','retrait']},
];
const A_CLASSER = 'À classer', AUTRES_REVENUS = 'Autres revenus';
