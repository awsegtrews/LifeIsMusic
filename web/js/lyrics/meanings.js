// Words that act out what they mean. "~" stands for any ending.
const MEANINGS = {
  fall: 'fall~|fell|down|drop~|low|under|впа~|пада~|вниз',
  float: 'up|high~|rise|fly~|flew|sky|air|вгору|лет~|літа~|неб~',
  far: 'away|far|leav~|left|gone|goodbye|bye|далек~|геть|піш~',
  big: 'big~|huge|loud~|all|every~|world|велик~|весь|світ~',
  small: 'small|little|tiny|less|мал~|трох~',
  spread: 'across|over|wide|long|alone|apart|empty|through|самот~|через|крізь',
  circle: 'turn~|around|round|back|roll~|crazy|chang~|назад|навкол~|круг~',
  shake: 'shak~|afraid|fear~|scream~|cold|nervous|hate~|curse~|mad|страх~|крич~|холод~',
  crack: 'break~|broke~|fragile|tear~|crash~|cut|hurt~|pain~|розби~|злам~|бол~',
  ripple: 'sea|ocean|water|rain~|river|swim~|cry~|drink~|мор~|вод~|дощ~|сльоз~',
  fire: 'fire|burn~|hot|sun~|shin~|bright|star|stars|light~|вог~|сонц~|гор~|зір~',
  heart: 'love~|heart~|beat~|feel~|alive|live~|люб~|серц~|кохан~',
  type: 'letter~|writ~|wrote|word|words|paper|stationery|read|note~|name|лист~|пис~|слов~',
  squeeze: 'touch~|hold~|together|close|kiss~|hand|hands|разом|торк~|обі~|рук~',
  sway: 'why|wonder~|maybe|if|dream~|sleep~|чому|мабуть|сон|сни|мрі~',
  strike: "no|not|never|don't|can't|won't|wrong|stop|nothing|ні|не|ніколи|стоп",
  equalizer: 'song|songs|sing~|music|radio|hear~|listen~|sound~|play~|пісн~|музик~|чу~|гра~',
  hop: 'jump~|danc~|happy|fun|birthday|стриб~|танц~',
  clock: 'time~|clock|year~|old~|wait~|day|days|час~|рік|рок~|чека~|день|дні',
};

const PATTERNS = Object.entries(MEANINGS).map(([effect, words]) => [
  effect,
  new RegExp(`^(${words.replace(/~/g, '\\p{L}*')})$`, 'u'),
]);

export function effectFor(word) {
  const key = word.toLowerCase().replace(/[’`]/g, "'");
  return PATTERNS.find(([, pattern]) => pattern.test(key))?.[0];
}

// Effects for words without a meaning of their own.
export const IDLE_EFFECTS = ['sway', 'wave', 'beat', 'equalizer', 'echo', 'paint', 'circle', 'spread', 'hop'];
