import { createMulberry32 } from '../engine/index.js';
import { DifficultyId, PersonalityId } from '../ai/types.js';
import { INITIAL_HUMAN_ELO } from './elo.js';
import { COMPETITION_SCHEMA_VERSION, LeagueParticipant } from './types.js';

export interface BotRosterSeed {
  readonly id: string;
  readonly name: string;
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
  readonly baseElo: number;
  readonly bio: readonly [string, string];
}

export const LEGACY_LEAGUE_PARTICIPANTS = 32;
export const TOTAL_LEAGUE_PARTICIPANTS = 64;

/**
 * 63 AI rivals: 31 original profiles preserved intact + 32 new rivals across all
 * Elo divisions (including gran_maestro and leyenda in the top tiers).
 * Combined with the human player, these form the 64-player League roster.
 * Static bios live strictly here and are never persisted in IndexedDB or backups.
 */
export const BOT_ROSTER_SEEDS: readonly BotRosterSeed[] = [
  // =========================================================================
  // 31 RIVALES ORIGINALES (id, name, difficulty, personality, baseElo intactos)
  // =========================================================================
  {
    id: 'bot_01',
    name: 'Chicho del Bajo',
    difficulty: 'muy_facil',
    personality: 'impredecible',
    baseElo: 850,
    bio: [
      'Aprendió a jugar en una pizzería de paso cerca del puerto, mirando por arriba del hombro a los camioneros que paraban a cenar.',
      'Todavía se olvida de qué cartas salieron, pero su desorden desconcierta a cualquiera: puede tirarte un ancho en primera o cantar falta envido con veintidós.',
    ],
  },
  {
    id: 'bot_02',
    name: 'Tito Vereda',
    difficulty: 'muy_facil',
    personality: 'conservador',
    baseElo: 875,
    bio: [
      'Saca dos reposeras a la puerta de su casa todos los domingos y solo reparte cuando el mate ya está lavado y no hay apuro.',
      'Detesta regalar puntos a lo tonto: si no ve figuras claras en la mano, se va al mazo sin hacerse drama y espera la próxima.',
    ],
  },
  {
    id: 'bot_03',
    name: 'Paco Siete',
    difficulty: 'muy_facil',
    personality: 'agresivo',
    baseElo: 900,
    bio: [
      'Le dicen Siete porque está convencido de que cualquier siete bravo alcanza para dar vuelta una partida perdida.',
      'Canta truco antes de terminar de acomodar el abanico; muchas veces paga caro el apuro, aunque disfruta cada mano como si fuera una final.',
    ],
  },
  {
    id: 'bot_04',
    name: 'Beto Farol',
    difficulty: 'muy_facil',
    personality: 'bluffer',
    baseElo: 925,
    bio: [
      'Se crió contando anécdotas exageradas en la barbería del barrio y llevó exactamente la misma costumbre a las cartas.',
      'Guiña el ojo y sonríe incluso con tres cuatros; si le comprás el teatro se agranda, pero si le retrucás suele quedarse sin libreto.',
    ],
  },
  {
    id: 'bot_05',
    name: 'Lucho Tranquera',
    difficulty: 'muy_facil',
    personality: 'equilibrado',
    baseElo: 955,
    bio: [
      'Viene de un pueblo chico de ruta donde el truco se juega por la vuelta de soda después de cerrar el galpón.',
      'No busca jugadas espectaculares ni adornos: intenta hacer lo lógico en cada mano y aprende rápido de los golpes.',
    ],
  },
  {
    id: 'bot_06',
    name: 'Nando Orilla',
    difficulty: 'muy_facil',
    personality: 'estratega',
    baseElo: 980,
    bio: [
      'Pasa horas mirando partidas ajenas junto al río y anota en la cabeza qué cartas le funcionan mejor a los más veteranos.',
      'A veces se enrieda pensando demasiado una mano simple, pero ya empieza a armar trampas básicas cuando liga un buen tanto.',
    ],
  },
  {
    id: 'bot_07',
    name: 'Cacho Esquina',
    difficulty: 'facil',
    personality: 'equilibrado',
    baseElo: 1020,
    bio: [
      'Dueño de una mesa fija en el bar de la esquina desde hace veinte años, conoce de memoria a todos los que pasan por la vereda.',
      'Juega derecho y sin vueltas: respeta el envido bien puesto y rara vez se sale del libreto clásico de club.',
    ],
  },
  {
    id: 'bot_08',
    name: 'Mingo Estación',
    difficulty: 'facil',
    personality: 'conservador',
    baseElo: 1045,
    bio: [
      'Ferroviario jubilado acostumbrado a medir los tiempos al minuto, trata cada punto del anotador como si fuera oro.',
      'Prefiere ganar de a poco y desgastar al rival; si te acepta un retruco, podés dar por hecho que tiene con qué responder.',
    ],
  },
  {
    id: 'bot_09',
    name: 'Rolo Boliche',
    difficulty: 'facil',
    personality: 'bluffer',
    baseElo: 1070,
    bio: [
      'Animador infaltable de cualquier peña nocturna, disfruta más ganando una mano de mentira que con el ancho de espadas.',
      'Te apura con la mirada y tira envidos dudosos para medirte el pulso; cuando le agarrás el truco, igual vuelve a intentar.',
    ],
  },
  {
    id: 'bot_10',
    name: 'Pocho Almacén',
    difficulty: 'facil',
    personality: 'agresivo',
    baseElo: 1095,
    bio: [
      'Entre pesar fiambre y despachar botellas, corta la tarde para despachar partidas cortas en el fondo del almacén.',
      'No cree en las manos tibias: apenas huele ventaja, sube la apuesta y te obliga a decidir rápido bajo presión.',
    ],
  },
  {
    id: 'bot_11',
    name: 'Fito Mirador',
    difficulty: 'facil',
    personality: 'impredecible',
    baseElo: 1115,
    bio: [
      'Vive en un departamento alto desde donde dice leer el clima y la suerte antes de bajar a jugar al club social.',
      'Cambia de ritmo de una mano a la otra sin aviso: puede dejarte pasar dos envidos seguidos y al tercero jugarse todo con media carta.',
    ],
  },
  {
    id: 'bot_12',
    name: 'Tano Mostrador',
    difficulty: 'facil',
    personality: 'estratega',
    baseElo: 1140,
    bio: [
      'Heredó un viejo café de chapa y madera donde aprendió que escuchar al rival rinde más que mirar las propias cartas.',
      'Lleva la cuenta del tanteador al detalle y elige con cuidado cuándo ceder una primera baza para quedarse con el cierre.',
    ],
  },
  {
    id: 'bot_13',
    name: 'Rubén Cortada',
    difficulty: 'facil',
    personality: 'equilibrado',
    baseElo: 1160,
    bio: [
      'Conocido en las cortadas de su barrio por ser el comodín de todas las parejas cuando falta alguien para armar mesa.',
      'Tiene un juego parejo y sin fisuras obvias: aprovecha los errores ajenos y casi nunca regala una mano por calentura.',
    ],
  },
  {
    id: 'bot_14',
    name: 'Don Hilario',
    difficulty: 'normal',
    personality: 'estratega',
    baseElo: 1190,
    bio: [
      'Relojero retirado de pulso firme, acomoda las cartas en abanico exacto y nunca cambia el gesto durante la partida.',
      'Deduce tu mano por el envido cantado y rara vez cae dos veces en la misma jugada; si lo dejás pensar, te encierra.',
    ],
  },
  {
    id: 'bot_15',
    name: 'Vasco Echeverría',
    difficulty: 'normal',
    personality: 'agresivo',
    baseElo: 1215,
    bio: [
      'Forjado en torneos de sociedad de fomento donde se juega a voz en cuello y golpeando la mesa con el canto de la mano.',
      'Te lleva contra las cuerdas desde el arranque: prefiere perder peleando un vale cuatro que irse callado al mazo.',
    ],
  },
  {
    id: 'bot_16',
    name: 'Turco Mansilla',
    difficulty: 'normal',
    personality: 'bluffer',
    baseElo: 1240,
    bio: [
      'Vendedor ambulante de oficio, tiene el don de convencerte de que lleva treinta y tres cuando apenas junta veinticuatro.',
      'Construye sus mentiras desde la primera carta y sabe elegir el momento exacto del marcador para tirar el anzuelo.',
    ],
  },
  {
    id: 'bot_17',
    name: 'Clara del Sur',
    difficulty: 'normal',
    personality: 'equilibrado',
    baseElo: 1265,
    bio: [
      'Se hizo respetar en las sobremesas familiares de la zona sur ganándoles en fila a sus tíos desde los diecisiete años.',
      'Combina paciencia con determinación: sabe cuándo apretar en las buenas y cuándo proteger la diferencia sin arriesgar de más.',
    ],
  },
  {
    id: 'bot_18',
    name: 'Gringo Salvatierra',
    difficulty: 'normal',
    personality: 'conservador',
    baseElo: 1285,
    bio: [
      'Hombre de campo sereno y de pocas palabras, acostumbrado a partidas largas a treinta puntos donde la ansiedad se paga caro.',
      'Casi imposible de apurar con faroles baratos; espera su momento con disciplina y remata cuando tiene las de ganar.',
    ],
  },
  {
    id: 'bot_19',
    name: 'Lucía Almagro',
    difficulty: 'normal',
    personality: 'impredecible',
    baseElo: 1310,
    bio: [
      'Música de bares porteños que pasa de la guitarra al mazo español en cuanto termina el último bis de la madrugada.',
      'Improvisa cada mano según el humor del momento: rompe patrones a propósito para que nunca sepas si te está tendiendo una trampa.',
    ],
  },
  {
    id: 'bot_20',
    name: 'Negro Quiroga',
    difficulty: 'normal',
    personality: 'estratega',
    baseElo: 1330,
    bio: [
      'Habitual animador de los campeonatos interclubes, guarda en la memoria cómo juega cada rival después de apenas dos manos.',
      'Especialista en esconder cartas bravas para la tercera baza y en sacar jugo a los puntos chicos cuando el partido se traba.',
    ],
  },
  {
    id: 'bot_21',
    name: 'Don Aurelio',
    difficulty: 'dificil',
    personality: 'conservador',
    baseElo: 1360,
    bio: [
      'Veterano de cientos de torneos regionales, tiene fama de ser una muralla cuando defiende ventaja en las buenas.',
      'No regala un solo tanto por orgullo: te obliga a ganarle con cartas reales y castiga con frialdad cualquier exceso de confianza.',
    ],
  },
  {
    id: 'bot_22',
    name: 'Baqueano Sosa',
    difficulty: 'dificil',
    personality: 'equilibrado',
    baseElo: 1390,
    bio: [
      'Recorrió media provincia jugando por asados y copas de club, adaptando su estilo a cada mesa que pisó.',
      'Lee los tiempos del partido con precisión notable: acelera cuando viene abajo y enfría la mesa en cuanto toma la delantera.',
    ],
  },
  {
    id: 'bot_23',
    name: 'Elena Barracas',
    difficulty: 'dificil',
    personality: 'estratega',
    baseElo: 1425,
    bio: [
      'Contadora de día y habitué de las mesas más pesadas de Barracas por la noche, calcula probabilidades sin perder el pulso criollo.',
      'Cruza tus cantos de envido con cada carta jugada para deducir tu última baza con una exactitud que incomoda.',
    ],
  },
  {
    id: 'bot_24',
    name: 'Comisario Luna',
    difficulty: 'dificil',
    personality: 'agresivo',
    baseElo: 1455,
    bio: [
      'De voz grave y gesto imperturbable, impone respeto antes siquiera de cortar el mazo.',
      'Juega al choque y te somete a decisiones límite en cada mano; si dudás medio segundo, te pasa por arriba.',
    ],
  },
  {
    id: 'bot_25',
    name: 'Martín Pampa',
    difficulty: 'dificil',
    personality: 'bluffer',
    baseElo: 1490,
    bio: [
      'Ganó su apodo en festivales del interior donde dejaba helados a rivales con mejores cartas a fuerza de puro temple.',
      'Sus faroles están tan bien armados que resultan indistinguibles de una mano legítima: te hace dudar hasta con un siete de oro.',
    ],
  },
  {
    id: 'bot_26',
    name: 'Celia Riachuelo',
    difficulty: 'dificil',
    personality: 'impredecible',
    baseElo: 1520,
    bio: [
      'Creció entre astilleros y clubes de ribera donde sobrevivir en la mesa exigía no mostrar nunca dos veces el mismo juego.',
      'Mezcla jugadas ortodoxas con golpes desconcertantes en momentos clave; cuando creés haberla descifrado, cambia de plan.',
    ],
  },
  {
    id: 'bot_27',
    name: 'Maestro Zabala',
    difficulty: 'experto',
    personality: 'estratega',
    baseElo: 1550,
    bio: [
      'Excampeón metropolitano y formador de camadas enteras de jugadores de torneo, domina cada rincón del reglamento ASART.',
      'Sabe exactamente cuándo ceder la iniciativa para desarmarte la tercera baza y convierte ventajas mínimas en victorias claras.',
    ],
  },
  {
    id: 'bot_28',
    name: 'Doña Remedios',
    difficulty: 'experto',
    personality: 'conservador',
    baseElo: 1595,
    bio: [
      'Leyenda viva de los clubes del oeste, lleva más de cuatro décadas ganando torneos sin levantar jamás la voz.',
      'Su paciencia es quirúrgica: absorbe la presión de los rivales más bravos y te liquida en el momento exacto en que bajás la guardia.',
    ],
  },
  {
    id: 'bot_29',
    name: 'El Zorro Ibarra',
    difficulty: 'experto',
    personality: 'bluffer',
    baseElo: 1640,
    bio: [
      'Famoso por dar vuelta finales imposibles con cartas modestas, se mueve en la mesa con una picardía de otra época.',
      'Calibra sus mentiras según tus tendencias previas y elige con precisión de cirujano cuándo tirarte un vale cuatro vacío.',
    ],
  },
  {
    id: 'bot_30',
    name: 'Doctor Alvear',
    difficulty: 'experto',
    personality: 'agresivo',
    baseElo: 1690,
    bio: [
      'Abogado de traje impecable que cambia los tribunales por las mesas de apuesta alta apenas cae el sol.',
      'Aplica una presión asfixiante desde el primer envido: domina los números del juego y te fuerza a defender cada punto con uñas y dientes.',
    ],
  },
  {
    id: 'bot_31',
    name: 'Don Segundo',
    difficulty: 'experto',
    personality: 'equilibrado',
    baseElo: 1740,
    bio: [
      'Referente indiscutido del circuito tradicional, su nombre aparece grabado en trofeos de clubes desde hace treinta años.',
      'No tiene puntos débiles evidentes: combina lectura fría, oficio en el envido y un aplomo inquebrantable en los finales cerrados.',
    ],
  },

  // =========================================================================
  // 32 RIVALES NUEVOS (bot_32 .. bot_63) — Curva 835–1890, Bronce a Leyenda
  // =========================================================================
  {
    id: 'bot_32',
    name: 'Pibe Garay',
    difficulty: 'muy_facil',
    personality: 'agresivo',
    baseElo: 835,
    bio: [
      'Es el más chico de la barra y acaba de aprender las reglas en un campamento escolar, pero juega como si hubiera nacido con el mazo.',
      'Le encanta gritar truco en casi todas las manos; le falta paciencia para leer la mesa, aunque más de una vez asusta por puro entusiasmo.',
    ],
  },
  {
    id: 'bot_33',
    name: 'Beba Quiosco',
    difficulty: 'muy_facil',
    personality: 'bluffer',
    baseElo: 890,
    bio: [
      'Atiende un quiosco de diarios frente a la plaza y aprovecha los ratos muertos para desafiar a cualquier vecino que frene a charlar.',
      'Se divierte tirando envidos al aire con una sonrisa cómplice; cuando la descubren se ríe y reparte de nuevo sin perder el ánimo.',
    ],
  },
  {
    id: 'bot_34',
    name: 'Seba Galpón',
    difficulty: 'muy_facil',
    personality: 'impredecible',
    baseElo: 940,
    bio: [
      'Carpintero de oficio que aprendió a jugar entre mates y viruta en los descansos del mediodía.',
      'No sigue ninguna regla de manual: te guarda un tres para el final sin motivo aparente o se va al mazo cuando parecía tener la mano controlada.',
    ],
  },
  {
    id: 'bot_35',
    name: 'Gordo Muelle',
    difficulty: 'facil',
    personality: 'conservador',
    baseElo: 1035,
    bio: [
      'Pescador paciente de fines de semana largos, traslada a las cartas la misma calma con la que espera que pique la caña.',
      'Rara vez se mete en líos innecesarios: defiende sus puntos con cuidado y espera a que el rival se equivoque solo.',
    ],
  },
  {
    id: 'bot_36',
    name: 'Mecha Boedo',
    difficulty: 'facil',
    personality: 'impredecible',
    baseElo: 1060,
    bio: [
      'Moza histórica de una cantina de Boedo que vio miles de manos antes de animarse a sentarse como titular.',
      'Juega por intuición pura y cambia de estrategia a mitad del partido si siente que la suerte dio vuelta el viento.',
    ],
  },
  {
    id: 'bot_37',
    name: 'Pelado Taller',
    difficulty: 'facil',
    personality: 'equilibrado',
    baseElo: 1105,
    bio: [
      'Mecánico metódico que arma mesas improvisadas sobre una rueda de auxilio los sábados después de bajar la persiana.',
      'Práctico y sin vueltas: valora cada carta por lo que pesa y mantiene un ritmo parejo de principio a fin.',
    ],
  },
  {
    id: 'bot_38',
    name: 'Ruso Ferretería',
    difficulty: 'facil',
    personality: 'conservador',
    baseElo: 1150,
    bio: [
      'Conoce el precio de cada tornillo de su local y cuida los tantos del truco con exactamente la misma rigurosidad.',
      'No le regala ni un quiero dudoso a nadie; si el partido se vuelve áspero, se cierra atrás y juega a desgastarte.',
    ],
  },
  {
    id: 'bot_39',
    name: 'Pampa Roldán',
    difficulty: 'normal',
    personality: 'bluffer',
    baseElo: 1180,
    bio: [
      'Tropero retirado de mirada pícara, asegura que un buen gesto vale tanto como el siete de espadas.',
      'Le gusta probar si te animás a pagarle las apuestas grandes y disfruta especialmente robarse manos que parecían perdidas.',
    ],
  },
  {
    id: 'bot_40',
    name: 'Gallego Ponce',
    difficulty: 'normal',
    personality: 'agresivo',
    baseElo: 1205,
    bio: [
      'Dueño de una panadería de madrugada que se despeja jugando partidos rápidos y frontales al mediodía.',
      'Ataca sin especular apenas liga una carta decente; prefiere definir en dos bazas rápidas antes que enredarse en especulaciones.',
    ],
  },
  {
    id: 'bot_41',
    name: 'Nora Costanera',
    difficulty: 'normal',
    personality: 'estratega',
    baseElo: 1230,
    bio: [
      'Habitual de los torneos de verano junto al Paraná, aprendió a leer las caras tanto como las cartas que caen al paño.',
      'Planifica cada mano pensando en la que viene y aprovecha con astucia su condición de mano o pie para inclinar el marcador.',
    ],
  },
  {
    id: 'bot_42',
    name: 'Polaco Berisso',
    difficulty: 'normal',
    personality: 'agresivo',
    baseElo: 1275,
    bio: [
      'Descendiente de obreros portuarios de Berisso, creció en clubes donde el truco se jugaba a sangre caliente y sin concesiones.',
      'Embestidor nato: te discute cada envido y convierte las manos parejas en duelos de puro coraje.',
    ],
  },
  {
    id: 'bot_43',
    name: 'Chino Caseros',
    difficulty: 'normal',
    personality: 'bluffer',
    baseElo: 1320,
    bio: [
      'Rápido de manos y de reflejos, se ganó fama en los billares del oeste por ganar pozos imposibles sin mostrar jamás sus cartas.',
      'Alterna verdades y mentiras con total soltura; cuando te convencés de que está faroleando, te baja el ancho.',
    ],
  },
  {
    id: 'bot_44',
    name: 'Vero Rosario',
    difficulty: 'dificil',
    personality: 'impredecible',
    baseElo: 1345,
    bio: [
      'Llegó desde los clubes náuticos de Rosario con un estilo chispeante que desconcierta a los jugadores demasiado estructurados.',
      'Sabe romper el ritmo en el momento justo: te adormece con dos manos tranquilas y de golpe te mete un retruco inesperado.',
    ],
  },
  {
    id: 'bot_45',
    name: 'Sargento Vera',
    difficulty: 'dificil',
    personality: 'conservador',
    baseElo: 1380,
    bio: [
      'Disciplinado hasta la obsesión, encara cada partida como una maniobra táctica donde el orden vale más que el brillo.',
      'Comete poquísimos errores no forzados y rara vez muerde un anzuelo; para quebrarlo hay que tener cartas y paciencia.',
    ],
  },
  {
    id: 'bot_46',
    name: 'Tucho Córdoba',
    difficulty: 'dificil',
    personality: 'impredecible',
    baseElo: 1410,
    bio: [
      'Curtido en peñas serranas y campeonatos universitarios, mezcla humor cordobés con una picardía feroz sobre la mesa.',
      'No hay forma de encasillarlo: te tira una segunda carta rarísima solo para descolocarte y robarte la iniciativa.',
    ],
  },
  {
    id: 'bot_47',
    name: 'Mabel Recoleta',
    difficulty: 'dificil',
    personality: 'equilibrado',
    baseElo: 1440,
    bio: [
      'Elegante y serena, pasó de las mesas de bridge de salón a dominar los circuitos más exigentes de truco porteño.',
      'Equilibrio puro en cada decisión: no se apura nunca, calcula el riesgo exacto y cierra los partidos con una frialdad admirable.',
    ],
  },
  {
    id: 'bot_48',
    name: 'Cabezón Luján',
    difficulty: 'dificil',
    personality: 'agresivo',
    baseElo: 1475,
    bio: [
      'Camionero de larga distancia que jugó en paradores de todo el país y forjó un estilo tan pesado como directo.',
      'Te castiga cada vacilación con apuestas fuertes y se agranda especialmente cuando el marcador entra en las buenas.',
    ],
  },
  {
    id: 'bot_49',
    name: 'Flaco Mendoza',
    difficulty: 'dificil',
    personality: 'bluffer',
    baseElo: 1505,
    bio: [
      'Criado entre bodegas y tertulias cuyanas, tiene la sangre fría necesaria para sostener un engaño hasta la última carta.',
      'Teje sus faroles con coherencia impecable desde el envido hasta el vale cuatro, dejando en jaque incluso a rivales veteranos.',
    ],
  },
  {
    id: 'bot_50',
    name: 'Graciela Tigre',
    difficulty: 'experto',
    personality: 'conservador',
    baseElo: 1535,
    bio: [
      'Campeona de torneos del Delta conocida por su temple de acero en las mesas más largas de la liga.',
      'Exprime cada mano favorable sin regalar un solo punto en defensa; si intentás apurarla sin respaldo, te deja sin aire.',
    ],
  },
  {
    id: 'bot_51',
    name: 'Indio Tucumán',
    difficulty: 'experto',
    personality: 'estratega',
    baseElo: 1565,
    bio: [
      'Referente del norte argentino, se ganó respeto nacional por su lectura afilada del envido y el manejo del tiempo.',
      'Arma la mano dos jugadas por delante y suele esconder su carta más fuerte hasta que ya no tenés escapatoria.',
    ],
  },
  {
    id: 'bot_52',
    name: 'Cuervo Avellaneda',
    difficulty: 'experto',
    personality: 'bluffer',
    baseElo: 1580,
    bio: [
      'Forjado en clubes de barrio del sur del conurbano donde mentir bien es casi un arte marcial.',
      'Lee tu nivel de cautela en un par de manos y te dispara faroles calibrados justo en el umbral donde te cuesta pagar.',
    ],
  },
  {
    id: 'bot_53',
    name: 'La Leona Paz',
    difficulty: 'experto',
    personality: 'agresivo',
    baseElo: 1615,
    bio: [
      'Ganó su apodo arrasando cuadros enteros de torneos provinciales sin ceder jamás la iniciativa de la mesa.',
      'Combina agresividad feroz con un cálculo preciso: cuando siente que puede cerrarte el partido, no te deja respirar.',
    ],
  },
  {
    id: 'bot_54',
    name: 'Profe Domínguez',
    difficulty: 'gran_maestro',
    personality: 'estratega',
    baseElo: 1650,
    bio: [
      'Docente de matemática que estudia el truco como un sistema de información incompleta sin perder el respeto por el oficio criollo.',
      'Deduce rangos enteros de tu mano a partir de un simple envido y castiga cualquier patrón repetitivo con precisión quirúrgica.',
    ],
  },
  {
    id: 'bot_55',
    name: 'Correntino Ruiz',
    difficulty: 'gran_maestro',
    personality: 'impredecible',
    baseElo: 1675,
    bio: [
      'Litoral puro: sonrisa tranquila, chamamé de fondo y una capacidad diabólica para elegir la línea que menos esperás.',
      'Alterna trampas sutiles con embates repentinos, volviendo casi imposible construir una lectura estable contra él.',
    ],
  },
  {
    id: 'bot_56',
    name: 'Sonia Palermo',
    difficulty: 'gran_maestro',
    personality: 'equilibrado',
    baseElo: 1695,
    bio: [
      'Bicampeona de circuitos abiertos porteños, sobresale por una serenidad que desarma a los rivales más temperamentales.',
      'Balancea valor y engaño a la perfección: sabe ceder cuando toca y golpear con contundencia en los momentos decisivos.',
    ],
  },
  {
    id: 'bot_57',
    name: 'Viejo Alcorta',
    difficulty: 'gran_maestro',
    personality: 'equilibrado',
    baseElo: 1715,
    bio: [
      'Caballero de club clásico que jugó contra tres generaciones distintas y sigue dando cátedra en las mesas de élite.',
      'Su juego no tiene adornos ni fisuras: administra el marcador con maestría y rara vez pierde una definición cerrada.',
    ],
  },
  {
    id: 'bot_58',
    name: 'El Zurdo Molina',
    difficulty: 'gran_maestro',
    personality: 'impredecible',
    baseElo: 1730,
    bio: [
      'El jugador más temido en los cruces de eliminación directa por su talento para sacar jugadas fuera de catálogo bajo presión.',
      'Domina tanto la técnica fina como el caos controlado: te obliga a adivinar en cada mano importante.',
    ],
  },
  {
    id: 'bot_59',
    name: 'Doña Inés',
    difficulty: 'gran_maestro',
    personality: 'conservador',
    baseElo: 1765,
    bio: [
      'Matriarca de una familia entera de campeones de truco en el interior bonaerense, famosa por su temple imperturbable.',
      'Es casi imposible sacarla de eje con faroles: defiende cada punto con sabiduría y te ahoga lentamente hasta el cierre.',
    ],
  },
  {
    id: 'bot_60',
    name: 'Gato Pereyra',
    difficulty: 'leyenda',
    personality: 'bluffer',
    baseElo: 1795,
    bio: [
      'Considerado el mayor ilusionista del mazo español en la liga, capaz de ganar finales históricas sin haber ligado un solo ancho.',
      'Su lectura psicológica es demoledora: detecta tus miedos al instante y te envuelve en engaños imposibles de distinguir.',
    ],
  },
  {
    id: 'bot_61',
    name: 'Capitán Juárez',
    difficulty: 'leyenda',
    personality: 'agresivo',
    baseElo: 1825,
    bio: [
      'Forjó su leyenda en torneos de alto voltaje imponiendo un ritmo demoledor que quiebra a casi cualquier rival antes de las buenas.',
      'Juega al límite del cálculo óptimo con una ferocidad implacable: cada mano contra él es una batalla por la iniciativa.',
    ],
  },
  {
    id: 'bot_62',
    name: 'Alma Montes',
    difficulty: 'leyenda',
    personality: 'equilibrado',
    baseElo: 1855,
    bio: [
      'Prodigio de la nueva generación que arrasó las ligas federadas estudiando cada detalle de la teoría moderna del truco.',
      'Combina velocidad de cálculo, adaptación inmediata y temple de veterana; no concede grietas en ninguna fase de la partida.',
    ],
  },
  {
    id: 'bot_63',
    name: 'Don Jacinto Ortiz',
    difficulty: 'leyenda',
    personality: 'estratega',
    baseElo: 1890,
    bio: [
      'La cima indiscutida de la Liga: una figura casi mítica que lleva décadas invicto en las mesas más respetadas del país.',
      'Juega cada mano como una partida de ajedrez con naipes españoles; te lee el envido, te desarma los faroles y decide el final antes de que empiece.',
    ],
  },
];

export const BOT_ROSTER_BY_ID: ReadonlyMap<string, BotRosterSeed> = new Map(
  BOT_ROSTER_SEEDS.map((seed) => [seed.id, seed]),
);

export function getBotRosterSeed(playerId: string): BotRosterSeed | null {
  return BOT_ROSTER_BY_ID.get(playerId) ?? null;
}

export function getParticipantBio(playerId: string): readonly [string, string] | null {
  return BOT_ROSTER_BY_ID.get(playerId)?.bio ?? null;
}

export function getBotBio(playerId: string): readonly [string, string] | null {
  return getParticipantBio(playerId);
}

export function getParticipantDisplayName(
  participant: Pick<LeagueParticipant, 'playerId' | 'isHuman' | 'displayName'>,
): string {
  if (participant.isHuman) {
    return sanitizeDisplayName(participant.displayName);
  }
  return BOT_ROSTER_BY_ID.get(participant.playerId)?.name ?? participant.displayName;
}

export function hydrateParticipantDisplayName(
  participant: Pick<LeagueParticipant, 'playerId' | 'isHuman' | 'displayName'>,
): string {
  return getParticipantDisplayName(participant);
}

export function sanitizeDisplayName(raw: string): string {
  const collapsed = raw
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (collapsed.length === 0) {
    return 'Vos';
  }
  return collapsed.slice(0, 24);
}

/**
 * Generates a deterministic UUID-formatted local identifier without DOM/crypto APIs.
 */
export function generateDeterministicPlayerId(seed: number): string {
  const rng = createMulberry32(seed >>> 0 || 1);
  const hexBlock = (len: number): string => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += Math.floor(rng() * 16).toString(16);
    }
    return out;
  };
  return `${hexBlock(8)}-${hexBlock(4)}-4${hexBlock(3)}-8${hexBlock(3)}-${hexBlock(12)}`;
}

export function createParticipantFromSeed(
  seed: BotRosterSeed,
  nowMs: number,
): LeagueParticipant {
  return {
    schemaVersion: COMPETITION_SCHEMA_VERSION,
    playerId: seed.id,
    isHuman: false,
    displayName: seed.name,
    botConfig: {
      difficulty: seed.difficulty,
      personality: seed.personality,
    },
    baseElo: seed.baseElo,
    elo: seed.baseElo,
    peakElo: seed.baseElo,
    lastEloDelta: 0,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    currentStreak: 0,
    tournamentsWon: 0,
    updatedAt: nowMs,
  };
}

export function createInitialParticipants(
  playerId: string,
  displayName: string,
  nowMs: number,
): LeagueParticipant[] {
  const human: LeagueParticipant = {
    schemaVersion: COMPETITION_SCHEMA_VERSION,
    playerId,
    isHuman: true,
    displayName: sanitizeDisplayName(displayName),
    botConfig: null,
    baseElo: INITIAL_HUMAN_ELO,
    elo: INITIAL_HUMAN_ELO,
    peakElo: INITIAL_HUMAN_ELO,
    lastEloDelta: 0,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    currentStreak: 0,
    tournamentsWon: 0,
    updatedAt: nowMs,
  };

  const bots: LeagueParticipant[] = BOT_ROSTER_SEEDS.map((seed) =>
    createParticipantFromSeed(seed, nowMs),
  );

  return [human, ...bots];
}
