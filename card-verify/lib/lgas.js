// Card groups, in card-number order.
// K0001–K0100 belong to the State Chapter; then 25 cards per Kano LGA, alphabetically (to K1200);
// K1201–K1300 are a reserve.
const STATE = "State Chapter";
const RESERVE = "Reserve"; // K1201–K1300: spare cards, limit 0 until the super admin moves them or raises it
const LGAS = [
  "Ajingi", "Albasu", "Bagwai", "Bebeji", "Bichi", "Bunkure", "Dala", "Dambatta", "Dawakin Kudu",
  "Dawakin Tofa", "Doguwa", "Fagge", "Gabasawa", "Garko", "Garun Mallam", "Gaya", "Gezawa", "Gwale",
  "Gwarzo", "Kabo", "Kano Municipal", "Karaye", "Kibiya", "Kiru", "Kumbotso", "Kunchi", "Kura",
  "Madobi", "Makoda", "Minjibir", "Nasarawa", "Rano", "Rimin Gado", "Rogo", "Shanono", "Sumaila",
  "Takai", "Tarauni", "Tofa", "Tsanyawa", "Tudun Wada", "Ungogo", "Warawa", "Wudil",
];
const STATE_CARDS = 100;
const PER_LGA = 25;
const RESERVE_CARDS = 100;
const LGA_END = STATE_CARDS + LGAS.length * PER_LGA; // 1,200
const TOTAL = LGA_END + RESERVE_CARDS; // 1,300

const code = (n) => "K" + String(n).padStart(4, "0");

// The group each card number is printed for.
function groupFor(n) {
  if (n <= STATE_CARDS) return STATE;
  if (n > LGA_END) return RESERVE;
  return LGAS[Math.floor((n - STATE_CARDS - 1) / PER_LGA)];
}

// Default limits: one place per printed card.
const GROUPS = [STATE, ...LGAS, RESERVE];
const defaultMax = (g) => (g === STATE ? STATE_CARDS : g === RESERVE ? 0 : PER_LGA);

module.exports = { STATE, RESERVE, LGA_END, LGAS, GROUPS, STATE_CARDS, PER_LGA, TOTAL, code, groupFor, defaultMax };
