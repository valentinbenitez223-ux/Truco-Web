import { nextFloat } from '../engine/index.js';
import { BotSpeed, PersonalityId } from '../ai/types.js';

export const BANTER_STORAGE_KEY = 'truco_banter';

export type CallFlavorCategory =
  | 'truco'
  | 'retruco'
  | 'vale4'
  | 'envido'
  | 'real_envido'
  | 'falta_envido'
  | 'flor'
  | 'contraflor'
  | 'accept'
  | 'reject'
  | 'mazo';

export type AmbientMoment =
  | 'won_trick'
  | 'lost_trick'
  | 'player_mazo'
  | 'decisive_hand'
  | 'close_envido_won'
  | 'close_envido_lost';

interface PersonalityVoiceBank {
  readonly truco: readonly string[];
  readonly raiseTruco: readonly string[];
  readonly envido: readonly string[];
  readonly flor: readonly string[];
  readonly accept: readonly string[];
  readonly reject: readonly string[];
  readonly mazo: readonly string[];
  readonly wonTrick: readonly string[];
  readonly lostTrick: readonly string[];
  readonly playerMazo: readonly string[];
  readonly decisiveHand: readonly string[];
  readonly closeEnvidoWon: readonly string[];
  readonly closeEnvidoLost: readonly string[];
  readonly thinking: readonly string[];
  readonly greeting: readonly string[];
  readonly winMatch: readonly string[];
  readonly loseMatch: readonly string[];
}

const VOICE_BANKS: Readonly<Record<PersonalityId, PersonalityVoiceBank>> = {
  conservador: {
    truco: [
      'Vamos despacio, pero firme.',
      'Con calma, esta la peleo.',
      'Te mido en esta baza.',
      'Por algo te canto.',
      'Sin apuro, vamos por dos.',
    ],
    raiseTruco: [
      'Ahora sí vale arriesgar.',
      'No acostumbro, pero subo.',
      'Con base firme se retruca.',
      'Hasta acá llego con respaldo.',
      'No me gusta regalar puntos.',
    ],
    envido: [
      'A ver esos tantos.',
      'Algo sumé de mano.',
      'Probemos qué tenés.',
      'Con respeto, van los tantos.',
      'Solo si cierra el número.',
    ],
    flor: [
      'Salió vestida de punta en blanco.',
      'Tres del mismo palo, sin rodeos.',
      'Cuando viene sola, se canta.',
      'No la esperaba, pero acá está.',
      'Con licencia, tengo Flor.',
    ],
    accept: [
      'Me alcanza para mirar.',
      'Acepto con respaldo.',
      'Bueno, vamos a ver.',
      'No regalo nada hoy.',
      'Esta sí la pago.',
    ],
    reject: [
      'Paso, no me convence.',
      'Prefiero cuidar los puntos.',
      'No vale forzar la suerte.',
      'Mejor guardo para la que viene.',
      'Esa te la dejo pasar.',
    ],
    mazo: [
      'Con calma, falta mucho.',
      'Mejor achicarse a tiempo.',
      'No tiene caso quemarse acá.',
      'A otra cosa, sin apuro.',
      'Paso y barajamos de nuevo.',
    ],
    wonTrick: [
      'Paso a paso se suma.',
      'Justo lo necesario.',
      'Buena lectura de la mesa.',
      'Sin gastar de más.',
      'Queda bien parada la mano.',
    ],
    lostTrick: [
      'Bien jugada esa.',
      'Linda carta pusiste.',
      'Se respeta la mano.',
      'Todavía queda tela.',
      'Anotado, seguimos.',
    ],
    playerMazo: [
      'Cuidás bien tu tanteador.',
      'Sabia retirada.',
      'A veces conviene esperar.',
      'Sumamos uno tranquilos.',
      'Siguiente mano.',
    ],
    decisiveHand: [
      'Recta final, cabeza fría.',
      'Ahora cada tanto pesa.',
      'Sin errores en el cierre.',
      'Mano brava esta.',
      'Paso corto y seguro.',
    ],
    closeEnvidoWon: [
      'Por un pelito nomás.',
      'Justito alcanzó.',
      'Qué cierre apretado.',
      'Suficiente para llevarla.',
      'Todo cuenta en el tanteador.',
    ],
    closeEnvidoLost: [
      'Por nada se escapó.',
      'Bien cantado ese tanto.',
      'Buen pie tuviste ahí.',
      'Me ganaste por la mínima.',
      'Linda suma tenías.',
    ],
    thinking: ['Mmm…', 'A ver…', 'Calculando…', 'Con calma…', 'Veamos…'],
    greeting: [
      'Buenas tardes, a jugar parejo.',
      'Que salga una linda partida.',
      'Sin apuro, suerte en la mesa.',
      'Arrancamos tranquilos.',
      'Mesura y buen juego.',
    ],
    winMatch: [
      'Paciencia y oficio dieron fruto.',
      'Buen partido, se definió con calma.',
      'Cuidar cada punto paga al final.',
      'Bien jugado igual, hasta la próxima.',
      'Se cerró sin sobresaltos.',
    ],
    loseMatch: [
      'Bien ganado, jugaste sólido.',
      'Nada que reprochar, justa victoria.',
      'Supiste esperar tu momento.',
      'Gran partida, me ganaste bien.',
      'Felicitaciones, linda mano tuviste.',
    ],
  },
  agresivo: {
    truco: [
      '¡Vení que te espero!',
      'Acá no se arruga.',
      '¡Poné lo mejor que tengas!',
      'A ver si te la bancás.',
      '¡Subimos la apuesta ya!',
    ],
    raiseTruco: [
      '¡Si te animás, dale!',
      '¡Doblamos y a fondo!',
      'Acá se juega sin freno.',
      '¡No alcanza con eso, subo!',
      '¡Poné las cartas en la mesa!',
    ],
    envido: [
      '¡Medite si te da!',
      '¡Vamos por los tantos!',
      'Arrancamos fuerte de entrada.',
      '¿Tenés o mirás de afuera?',
      '¡Al choque en primera!',
    ],
    flor: [
      '¡Mirame esta Flor!',
      '¡Tres del mismo palo, papá!',
      '¡Agarrate que viene brava!',
      '¡Acá mando yo de entrada!',
      '¡Pura pinta en la mano!',
    ],
    accept: [
      '¡Siempre quiero!',
      '¡Traélo nomás!',
      '¡No me achico ni loco!',
      '¡Venga esa parada!',
      '¡A ver qué mostrás!',
    ],
    reject: [
      'Esta te la regalo, ya vuelvo.',
      'Guardate ese puntito.',
      'Ahora no, en la próxima te paso por arriba.',
      'Paso esta para volver más fuerte.',
      'Tomá, no me mueve la aguja.',
    ],
    mazo: [
      '¡Barajá rápido que seguimos!',
      'No te regales la fiesta, a la otra.',
      'Esta no sirve, ¡dame otra!',
      'Uno para vos, ya te agarro.',
      '¡Dale que recién empieza!',
    ],
    wonTrick: [
      '¡Adentro esa baza!',
      '¡Dale que se enfría!',
      '¡Así se pisa la mesa!',
      '¡Vamos arriba!',
      '¡Aplastando de frente!',
    ],
    lostTrick: [
      '¡Uff, zafaste ahí!',
      'No pasa nada, falta la mía.',
      'Disfrutala que dura poco.',
      '¡Ahora vas a ver!',
      'Bien puesta, ¡pero no alcanza!',
    ],
    playerMazo: [
      '¡Ja! Se olió el peligro.',
      '¡Sabía que no aguantabas!',
      '¡A cobrar y repartir!',
      '¡Miedo en la mesa!',
      'Eso, mejor guardate.',
    ],
    decisiveHand: [
      '¡Ahora se define a todo o nada!',
      '¡A matar o morir en esta!',
      '¡No queda margen, metele!',
      '¡Último tirón, vení!',
      '¡Acá se ve quién pesa!',
    ],
    closeEnvidoWon: [
      '¡Adentro por un pelo!',
      '¡Te pasé por encima en el filo!',
      '¡Qué linda robada de tantos!',
      '¡Hasta en eso te gané!',
      '¡Cobro y sigo apretando!',
    ],
    closeEnvidoLost: [
      '¡Qué suerte tuviste ahí!',
      '¡Por uno solo me sacaste!',
      'Safaste raspando, eh.',
      '¡En el Truco te cobro doble!',
      'Mirá vos ese tanto justo.',
    ],
    thinking: ['¡Dale…!', 'A ver…', '¡Ya va!', 'Mmm…', '¡Pará!'],
    greeting: [
      '¡Preparate que juego al ataque!',
      '¡Dale que arrancamos con todo!',
      'Acá se juega fuerte desde la primera.',
      '¡Poné el pecho que vengo cargado!',
      'Sin piedad en el paño.',
    ],
    winMatch: [
      '¡No pudiste aguantar el ritmo!',
      '¡Victoria contundente, como debe ser!',
      '¡Te pasé por arriba en el cierre!',
      '¡Cuando quieras la revancha!',
      '¡Acá manda el que aprieta!',
    ],
    loseMatch: [
      '¡Me la ganaste de guapo!',
      '¡Dame revancha ya mismo!',
      'Te salió todo hoy, bien jugado.',
      '¡La próxima no te salvás!',
      'Aguantaste los golpes, mérito tuyo.',
    ],
  },
  estratega: {
    truco: [
      'Momento óptimo para presionar.',
      'Hacé bien tus cuentas.',
      'La probabilidad me acompaña.',
      'Es ahora o nunca.',
      'Veamos cómo defendés esta.',
    ],
    raiseTruco: [
      'Tu respuesta me dio el dato.',
      'Ese naipe tuyo no alcanza.',
      'Subo con lectura completa.',
      'Te quedaste corto en la secuencia.',
      'Matemática simple: quiero más.',
    ],
    envido: [
      'Información gratis no doy.',
      'Evaluemos los tantos primero.',
      'Conviene abrir el juego acá.',
      'Tu cara dice menos que tu baza.',
      'Sumemos antes de la segunda.',
    ],
    flor: [
      'Tres cartas alineadas.',
      'Cambia toda la ecuación.',
      'Ventaja limpia desde el reparto.',
      'El Envido quedó afuera.',
      'Buen punto de partida.',
    ],
    accept: [
      'Los números cierran.',
      'Te pago según lo esperado.',
      'Tenés rango amplio acá, acepto.',
      'Consistente con la mesa.',
      'Adentro, quiero verla.',
    ],
    reject: [
      'Costo-beneficio desfavorable.',
      'No regalo valor esperado.',
      'Tu línea es demasiado sólida acá.',
      'Cedo uno para ganar tres después.',
      'Decisión fría: no quiero.',
    ],
    mazo: [
      'No hay salvación en tercera.',
      'Mejor cortar pérdidas ya.',
      'Siguiente mano con ventaja de pie.',
      'Inútil mostrar cartas sin motivo.',
      'Reagrupamos.',
    ],
    wonTrick: [
      'Justo según el plan.',
      'La primera define el camino.',
      'Todo calculado.',
      'Control de ritmo intacto.',
      'Posición ganadora.',
    ],
    lostTrick: [
      'Interesante salida…',
      'Ya te saqué la ficha.',
      'Esa carta explica bastante.',
      'Buen dato para la tercera.',
      'Anotado en el mapa de mano.',
    ],
    playerMazo: [
      'Retirada lógica de tu parte.',
      'Evitaste un mal peor.',
      'Lectura correcta.',
      'Un punto limpio al tanteador.',
      'Seguimos con ventaja.',
    ],
    decisiveHand: [
      'Mano crítica de cierre.',
      'Falta vale partido: máxima precisión.',
      'Cada carta cuenta por dos ahora.',
      'No hay espacio para faroles vacíos.',
      'Final de tablero.',
    ],
    closeEnvidoWon: [
      'Margen mínimo, ganancia máxima.',
      'Sabía que te superaba por uno.',
      'Exactitud pura en el pie.',
      'Esa ventaja de mano rindió.',
      'Suma clave en este tramo.',
    ],
    closeEnvidoLost: [
      'Desvío mínimo en la cuenta.',
      'Bien jugado el tanto.',
      'Ajusto el modelo para la siguiente.',
      'Tenías justo el corte superior.',
      'Buen tanteo de tu parte.',
    ],
    thinking: ['Analizando…', 'Mmm…', 'Veamos tus cartas…', 'Un segundo…', 'Calculando…'],
    greeting: [
      'Buenas. Que gane la mejor lectura.',
      'Cada descarte habla. Suerte.',
      'Veremos quién lee mejor la mesa.',
      'Partida pareja, a pensar bien.',
      'Listo para medir estrategias.',
    ],
    winMatch: [
      'La lectura de largo plazo funcionó.',
      'Buen duelo táctico, me quedé con el cierre.',
      'Cada punto chico armó la diferencia.',
      'Buen partido, muy peleado.',
      'Se cumplió el plan.',
    ],
    loseMatch: [
      'Excelente lectura en los momentos clave.',
      'Me quebraste la estrategia, felicitaciones.',
      'Tu manejo de tiempos fue superior.',
      'Bien merecido, jugaste muy fino.',
      'Tomo nota para la revancha.',
    ],
  },
  bluffer: {
    truco: [
      'Tengo un caño, vos fijate…',
      '¿Te animás o te vas al mazo?',
      '¡Mirá que no te miento, eh!',
      'Mirá mi cara y decidí…',
      'Te va a doler si pagás.',
    ],
    raiseTruco: [
      '¿Estabas probando? ¡Mirá esto!',
      '¡Si es verso, vení a verlo!',
      '¡Más grande todavía, dale!',
      '¡Te tiembla el pulso o pagás?',
      '¡A ver si me sacás la ficha!',
    ],
    envido: [
      'Treinta y tantos… o capaz cuatro.',
      '¿Pagás para ver el chiste?',
      'Acá hay ligue grande, creeme.',
      '¡Cuidado con el ancho escondido!',
      'Un regalito o un susto, elegí.',
    ],
    flor: [
      '¡Puro lujo y cero cuento!',
      '¡Esta sí que no es verso!',
      '¡Destapá los ojos, hay Flor!',
      '¿Me la creías si no la mostraba?',
      '¡De catálogo, compañero!',
    ],
    accept: [
      'Ponele que me la creo…',
      '¡Te veo el farol completo!',
      '¡A mí no me corrés con la vaina!',
      '¡Pago por ver, dale!',
      '¡Qué lindo verso te armaste!',
    ],
    reject: [
      'Esta vez te la dejo creer.',
      'Guardate la actuación para después.',
      '¡Sos bravo vos también, eh!',
      'Paso… por ahora.',
      'No compro hoy.',
    ],
    mazo: [
      '¡Ja! Casi te la hago comer.',
      'Hoy no ligó el chamuyo.',
      'Me voy calladito, che.',
      'Esta no se podía remar ni con verso.',
      'A otra cosa, sin rencor.',
    ],
    wonTrick: [
      '¿Viste que había algo?',
      '¡Y todavía no viste nada!',
      'Te quedaste pensando, ¿no?',
      '¡Puro teatro del bueno!',
      'Uno nunca sabe con qué vengo.',
    ],
    lostTrick: [
      'Era carnada nomás…',
      '¡Justo esa tenía guardada!',
      'Te la dejé ganar a propósito.',
      'Aún queda el as bajo la manga.',
      'Mmm, no cayó en la trampa.',
    ],
    playerMazo: [
      '¡Comiste completo el amague!',
      '¡Qué fácil te asustaste!',
      '¿Viste? Ni hizo falta mostrar.',
      '¡Chau pichón, un puntito adentro!',
      'Con cara de póker nomás.',
    ],
    decisiveHand: [
      '¡Último acto, subí el telón!',
      '¿Verdad o mentira en el cierre?',
      '¡Acá se juega con nervios de acero!',
      '¡No pestañees ahora!',
      'Todo vale en esta mano.',
    ],
    closeEnvidoWon: [
      '¡Justito para la foto!',
      '¿Te dije o no te dije?',
      '¡A cobrar el susto!',
      '¡Con chamuyo y todo adentro!',
      'Puro timing.',
    ],
    closeEnvidoLost: [
      '¡Me quemaste en la puerta!',
      '¡Casi te la robo con lo justo!',
      'No te comiste ni un caramelo.',
      '¡Bien aguantado ese tanto!',
      'Tenías el número clavado.',
    ],
    thinking: ['Mmm…', '¿Y si…?', 'A ver qué invento…', 'Jeje…', 'Dejame ver…'],
    greeting: [
      '¡Ojo con creer todo lo que canto!',
      'Buenas… traé paciencia que hoy chicanéo.',
      '¡A ver quién miente mejor en el paño!',
      'Sonrisa firme y cartas tapadas.',
      '¡Que empiece el show!',
    ],
    winMatch: [
      '¡Te comiste todos los amagues!',
      '¡Mitad cartas, mitad chamuyo puro!',
      '¡El Zorro no pierde la maña!',
      '¡Lindos nervios, nos vemos en la revancha!',
      '¡Puro oficio de boliche!',
    ],
    loseMatch: [
      '¡No me compraste ni un buzón hoy!',
      '¡Imposible engrupírsete así!',
      'Me leíste hasta las pestañas.',
      '¡Bien ganado, sos duro de roer!',
      'La próxima traigo truco nuevo.',
    ],
  },
  impredecible: {
    truco: [
      'Hoy juego por corazonada.',
      '¡A ver qué sale de acá!',
      'Me picó el bicho: ¡Truco!',
      '¿Probamos suerte en esta?',
      'Capaz tengo, capaz no…',
    ],
    raiseTruco: [
      '¡Me entusiasmo fácil, mirá!',
      '¡Doble o nada por qué no!',
      '¡La intuición me grita que sí!',
      '¡Pongámosle pimienta!',
      '¡Giró el viento, subo!',
    ],
    envido: [
      '¿Y si medimos ahora?',
      'Me dio ganas de cantar tantos.',
      'A ver si coincide la suerte.',
      'Un pálpito de primera baza.',
      '¡Tiro la moneda al aire!',
    ],
    flor: [
      '¡Mirá qué sorpresa trajo el mazo!',
      '¡Tres iguales de la nada!',
      '¡Hoy ligó el viento a favor!',
      '¡Qué linda mesa se armó!',
      '¡Flor inesperada!',
    ],
    accept: [
      '¡Me mando de cabeza!',
      '¡Por curiosidad nomás, quiero!',
      '¡Qué se va a hacer, adentro!',
      '¡Hoy no digo que no!',
      '¡Vamos a ver qué pasa!',
    ],
    reject: [
      'Me cambió la corazonada.',
      'Mejor salto del barco acá.',
      'Mmm, no me vibró esta.',
      'Paso y cambio de aire.',
      'Hoy no tocaba esa.',
    ],
    mazo: [
      '¡Chau cartas, traigan otras!',
      'Esta salió torcida de entrada.',
      'Me aburrí de estas tres, al mazo.',
      'Cambio de mazo ya.',
      'Vuelta de página.',
    ],
    wonTrick: [
      '¡Opa, mirá qué bien salió!',
      '¡Qué linda mesa!',
      '¡Cuando menos se espera!',
      'La corazonada no falló.',
      '¡Viento a favor!',
    ],
    lostTrick: [
      '¡Epa! No la vi venir.',
      'Bueno, así gira la rueda.',
      '¡Qué lindo naipe tiraste!',
      'Cambiemos de libreto entonces.',
      'Me sorprendiste ahí.',
    ],
    playerMazo: [
      '¡Uy, te fuiste antes de tiempo!',
      '¡Lástima, quería ver tus cartas!',
      'Un puntito de regalo.',
      'Me dejaste con la intriga.',
      '¡Bueno, seguimos!',
    ],
    decisiveHand: [
      '¡Se viene el remolino final!',
      '¡Todo puede pasar ahora!',
      '¡Última vuelta, agarrate!',
      '¡Corazón contra corazón!',
      '¡A pura intuición!',
    ],
    closeEnvidoWon: [
      '¡Qué chiripa hermosa!',
      '¡Cayó del lado mío por uno!',
      '¡Pegó en el palo y entró!',
      '¡Cómo se festejan esos tantos!',
      '¡Suerte loca!',
    ],
    closeEnvidoLost: [
      '¡Pegó en el palo y salió!',
      '¡Por un suspiro!',
      '¡Ay, ese unito de diferencia!',
      'Estuvo picante ese canto.',
      'Bien ahí por la mínima.',
    ],
    thinking: ['¿Y si…?', '¡A ver!', 'Mmm…', 'Qué dilema…', 'Veamos…'],
    greeting: [
      '¡Buenas! Hoy juego sin manual.',
      '¡Qué linda partida se viene!',
      'Ni yo sé qué voy a cantar hoy.',
      '¡A divertirse en el paño!',
      '¡Suerte y buenas cartas!',
    ],
    winMatch: [
      '¡Salió redondo este partido loco!',
      '¡La corazonada ganó hoy!',
      '¡Qué montaña rusa, estuvo genial!',
      '¡Gracias por la partida, un lujo!',
      '¡A festejar!',
    ],
    loseMatch: [
      '¡Qué partidazo igual!',
      'Hoy la moneda cayó de tu lado.',
      '¡Muy divertida, quiero revancha!',
      'Bien ganada, no pude agarrar ritmo.',
      '¡Bravo! Jugaste bárbaro.',
    ],
  },
  equilibrado: {
    truco: [
      'A ver qué traés.',
      'Vamos por dos puntos.',
      'Linda mano para pelearla.',
      '¡Truco como manda la costumbre!',
      'Ponemos primera en el paño.',
    ],
    raiseTruco: [
      'Con esto hay que responder.',
      'Subimos un escalón más.',
      'Si me invitás, voy con todo.',
      'Hay respaldo para subir.',
      '¡Que se ponga lindo!',
    ],
    envido: [
      'Primero los tantos, che.',
      '¿Cómo venimos de palos?',
      'A ver quién ligó mejor.',
      'Arrancamos por lo clásico.',
      'Cantemos de entrada.',
    ],
    flor: [
      '¡Flor en el paño!',
      'Tres hermanas de ley.',
      'Salió redonda de entrada.',
      'Lujo del reparto.',
      'De las buenas, che.',
    ],
    accept: [
      '¡Adentro, quiero ver!',
      'Dale, juguemos por esos puntos.',
      'No te voy a dejar fácil.',
      'Acepto la parada.',
      '¡Vamos nomás!',
    ],
    reject: [
      'Esta vez paso, che.',
      'Mejor guardo cartas.',
      'Bien cobrado, sigo en la que viene.',
      'No me da para pagar esta.',
      'Llevátela nomás.',
    ],
    mazo: [
      'Hasta acá llegué en esta.',
      'Otra vuelta, a barajar.',
      'No salió carta, vamos de nuevo.',
      'Mejor en la siguiente.',
      'Al mazo y cabeza fresca.',
    ],
    wonTrick: [
      'Linda mano.',
      'Esa baza suma confianza.',
      'Bien puesta en el centro.',
      'Seguimos en carrera.',
      'Una menos.',
    ],
    lostTrick: [
      'Buena esa, che.',
      'Firme tu carta ahí.',
      'Empieza a apretarse la mano.',
      'Bien respondido.',
      'Queda partida por delante.',
    ],
    playerMazo: [
      'Un punto sano al tanteador.',
      'A veces hay que achicarse.',
      'Vamos a la siguiente.',
      'Bien jugada igual.',
      'Seguimos.',
    ],
    decisiveHand: [
      'Últimas manos, a cuidar todo.',
      'En buenas se define el asado.',
      '¡Linda definición tenemos!',
      'Cada baza vale oro ahora.',
      'Con oficio hasta el final.',
    ],
    closeEnvidoWon: [
      '¡Por uno, qué partidazo!',
      'Justo alcanzó la mano.',
      'Bien cobrados esos tantos.',
      'Qué cierre finito.',
      'Suman oro en el tanteador.',
    ],
    closeEnvidoLost: [
      'Son buenas, che.',
      'Por la mínima, bien ahí.',
      'Linda suma sacaste.',
      'Casi empatamos en esa.',
      'Merecido el tanto.',
    ],
    thinking: ['Mmm…', 'A ver…', 'Veamos…', 'Pensando…', 'Un momento…'],
    greeting: [
      '¡Buenas! Linda mesa para un mano a mano.',
      'Que sea un gran partido, suerte.',
      'Mate listo y cartas en mesa.',
      'A jugar un buen Truco.',
      '¡Arrancamos!',
    ],
    winMatch: [
      '¡Gran partido! Se definió en buena ley.',
      'Linda victoria, cuando quieras revancha.',
      'Se dio sobre el final, muy peleado.',
      '¡Salud! Excelente duelo.',
      'Partidazo de club.',
    ],
    loseMatch: [
      '¡Bien ganado! Excelente mano a mano.',
      'Merecida victoria, jugaste muy parejo.',
      '¡Felicitaciones! Lindas cartas moviste.',
      'La próxima me tomo desquite.',
      'Un gusto jugar así, salud.',
    ],
  },
};

export interface BanterSessionState {
  readonly rngState: number;
  readonly recentPhrases: readonly string[];
  readonly cooldownSteps: number;
}

export function createInitialBanterState(seed: number): BanterSessionState {
  return {
    rngState: (seed ^ 0x517cc1b7) >>> 0 || 1,
    recentPhrases: [],
    cooldownSteps: 0,
  };
}

export function readBanterPreference(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return true;
    }
    return localStorage.getItem(BANTER_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeBanterPreference(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BANTER_STORAGE_KEY, enabled ? 'on' : 'off');
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function hashString32(input: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash || 1;
}

function pickFromPool(
  pool: readonly string[],
  state: BanterSessionState,
): { readonly line: string; readonly nextState: BanterSessionState } {
  const freshPool = pool.filter((item) => !state.recentPhrases.includes(item));
  const candidates = freshPool.length > 0 ? freshPool : pool;
  const step = nextFloat(state.rngState);
  const idx = Math.min(candidates.length - 1, Math.floor(step.value * candidates.length));
  const chosen = candidates[idx] ?? candidates[0] ?? '';
  const updatedRecent = [...state.recentPhrases, chosen].slice(-4);
  return {
    line: chosen,
    nextState: {
      ...state,
      rngState: step.nextState,
      recentPhrases: updatedRecent,
    },
  };
}

function getPoolForCallCategory(
  bank: PersonalityVoiceBank,
  category: CallFlavorCategory,
): readonly string[] {
  switch (category) {
    case 'truco':
      return bank.truco;
    case 'retruco':
    case 'vale4':
      return bank.raiseTruco;
    case 'envido':
    case 'real_envido':
    case 'falta_envido':
      return bank.envido;
    case 'flor':
    case 'contraflor':
      return bank.flor;
    case 'accept':
      return bank.accept;
    case 'reject':
      return bank.reject;
    case 'mazo':
      return bank.mazo;
  }
}

function getPoolForAmbientMoment(
  bank: PersonalityVoiceBank,
  moment: AmbientMoment,
): readonly string[] {
  switch (moment) {
    case 'won_trick':
      return bank.wonTrick;
    case 'lost_trick':
      return bank.lostTrick;
    case 'player_mazo':
      return bank.playerMazo;
    case 'decisive_hand':
      return bank.decisiveHand;
    case 'close_envido_won':
      return bank.closeEnvidoWon;
    case 'close_envido_lost':
      return bank.closeEnvidoLost;
  }
}

export function stepBanterCooldown(state: BanterSessionState): BanterSessionState {
  if (state.cooldownSteps <= 0) {
    return state;
  }
  return {
    ...state,
    cooldownSteps: state.cooldownSteps - 1,
  };
}

export function pickCallFlavorLine(
  state: BanterSessionState,
  personality: PersonalityId,
  category: CallFlavorCategory,
  enabled: boolean,
): { readonly line: string | null; readonly nextState: BanterSessionState } {
  if (!enabled) {
    return { line: null, nextState: state };
  }
  const roll = nextFloat(state.rngState);
  const rolledState: BanterSessionState = { ...state, rngState: roll.nextState };
  const isOffensive =
    category !== 'accept' && category !== 'reject' && category !== 'mazo';
  const prob = isOffensive ? 0.72 : 0.48;
  if (roll.value >= prob) {
    return { line: null, nextState: rolledState };
  }
  const bank = VOICE_BANKS[personality];
  const picked = pickFromPool(getPoolForCallCategory(bank, category), rolledState);
  return {
    line: picked.line,
    nextState: {
      ...picked.nextState,
      cooldownSteps: 1,
    },
  };
}

export function pickAmbientBanterLine(
  state: BanterSessionState,
  personality: PersonalityId,
  moment: AmbientMoment,
  enabled: boolean,
  probabilityOverride?: number,
): { readonly line: string | null; readonly nextState: BanterSessionState } {
  if (!enabled) {
    return { line: null, nextState: state };
  }
  if (state.cooldownSteps > 0) {
    return {
      line: null,
      nextState: {
        ...state,
        cooldownSteps: state.cooldownSteps - 1,
      },
    };
  }
  const roll = nextFloat(state.rngState);
  const rolledState: BanterSessionState = { ...state, rngState: roll.nextState };
  const prob = probabilityOverride ?? 0.36;
  if (roll.value >= prob) {
    return { line: null, nextState: rolledState };
  }

  const bank = VOICE_BANKS[personality];
  const picked = pickFromPool(getPoolForAmbientMoment(bank, moment), rolledState);
  const cdRoll = nextFloat(picked.nextState.rngState);
  const cooldownSteps = cdRoll.value < 0.5 ? 1 : 2;
  return {
    line: picked.line,
    nextState: {
      ...picked.nextState,
      rngState: cdRoll.nextState,
      cooldownSteps,
    },
  };
}

export function pickThinkingMurmur(
  state: BanterSessionState,
  personality: PersonalityId,
  enabled: boolean,
): { readonly text: string | null; readonly nextState: BanterSessionState } {
  if (!enabled) {
    return { text: null, nextState: state };
  }
  const roll = nextFloat(state.rngState);
  const rolledState: BanterSessionState = { ...state, rngState: roll.nextState };
  if (roll.value >= 0.35) {
    return { text: null, nextState: rolledState };
  }
  const bank = VOICE_BANKS[personality];
  const picked = pickFromPool(bank.thinking, rolledState);
  return {
    text: picked.line,
    nextState: picked.nextState,
  };
}

export function pickCompetitiveGreeting(
  opponentId: string,
  personality: PersonalityId,
): string {
  const bank = VOICE_BANKS[personality];
  const idx = hashString32(opponentId) % bank.greeting.length;
  return bank.greeting[idx] ?? bank.greeting[0]!;
}

export function pickCompetitiveClosingQuote(
  opponentId: string,
  personality: PersonalityId,
  botWon: boolean,
): string {
  const bank = VOICE_BANKS[personality];
  const pool = botWon ? bank.winMatch : bank.loseMatch;
  const idx = hashString32(`${opponentId}:${botWon ? 'W' : 'L'}`) % pool.length;
  return pool[idx] ?? pool[0]!;
}

export interface BotPacingInput {
  readonly speed: BotSpeed;
  readonly decisionKind: 'play_card' | 'respond_call';
  readonly hadRecentCallOrReveal: boolean;
  readonly personality: PersonalityId;
  readonly rngState: number;
  readonly playerCount?: 2 | 4 | 6;
}

export interface BotPacingResult {
  readonly thinkingDelayMs: number;
  readonly readingPauseMs: number;
  readonly totalDelayMs: number;
  readonly nextRngState: number;
}

function getTeamPacingFactor(playerCount: 2 | 4 | 6 | undefined): number {
  if (playerCount === 6) {
    return 0.48;
  }
  if (playerCount === 4) {
    return 0.55;
  }
  return 1;
}

/**
 * Computes human-like bot pacing strictly from public state & personality.
 * Never depends on private cards or hand strength (Zero Timing Tells).
 */
export function computeBotPacingDelay(input: BotPacingInput): BotPacingResult {
  const s1 = nextFloat(input.rngState);
  const s2 = nextFloat(s1.nextState);
  const s3 = nextFloat(s2.nextState);
  const teamFactor = getTeamPacingFactor(input.playerCount);

  if (input.speed === 'fast') {
    const fastDelay = Math.round((150 + s1.value * 70) * teamFactor);
    return {
      thinkingDelayMs: fastDelay,
      readingPauseMs: 0,
      totalDelayMs: fastDelay,
      nextRngState: s3.nextState,
    };
  }

  const baseMs =
    input.decisionKind === 'respond_call'
      ? 1100 + s1.value * 750
      : 900 + s1.value * 600;

  let multiplier = 1;
  let dramaticBonus = 0;

  switch (input.personality) {
    case 'agresivo':
      multiplier = 0.78;
      break;
    case 'estratega':
    case 'conservador':
      multiplier = 1.2;
      break;
    case 'impredecible':
      multiplier = 0.72 + s2.value * 0.6;
      break;
    case 'bluffer':
      multiplier = 1.0;
      if (input.decisionKind === 'respond_call' && s2.value < 0.45) {
        dramaticBonus = 250;
      }
      break;
    case 'equilibrado':
      multiplier = 1.0;
      break;
  }

  const thinkingDelayMs = Math.round((baseMs * multiplier + dramaticBonus) * teamFactor);
  const readingPauseMs =
    input.hadRecentCallOrReveal && input.decisionKind === 'play_card'
      ? Math.round((450 + s3.value * 200) * teamFactor)
      : 0;

  return {
    thinkingDelayMs,
    readingPauseMs,
    totalDelayMs: thinkingDelayMs + readingPauseMs,
    nextRngState: s3.nextState,
  };
}
