// Card groups, in card-number order.
// State Chapter: K0001–K0100 and K1201–K1300 (200 cards).
// Kano LGAs: 25 cards each, alphabetically, K0101–K1200.
const STATE = "State Chapter";
const LGAS = [
  "Ajingi", "Albasu", "Bagwai", "Bebeji", "Bichi", "Bunkure", "Dala", "Dambatta", "Dawakin Kudu",
  "Dawakin Tofa", "Doguwa", "Fagge", "Gabasawa", "Garko", "Garun Mallam", "Gaya", "Gezawa", "Gwale",
  "Gwarzo", "Kabo", "Kano Municipal", "Karaye", "Kibiya", "Kiru", "Kumbotso", "Kunchi", "Kura",
  "Madobi", "Makoda", "Minjibir", "Nasarawa", "Rano", "Rimin Gado", "Rogo", "Shanono", "Sumaila",
  "Takai", "Tarauni", "Tofa", "Tsanyawa", "Tudun Wada", "Ungogo", "Warawa", "Wudil",
];
const STATE_FIRST = 100; // K0001–K0100
const PER_LGA = 25;
const LGA_END = STATE_FIRST + LGAS.length * PER_LGA; // K1200
const TOTAL = 1300; // K1201–K1300 are State Chapter too
const STATE_CARDS = STATE_FIRST + (TOTAL - LGA_END); // 200

const code = (n) => "K" + String(n).padStart(4, "0");

// The group each card number is printed for.
function groupFor(n) {
  if (n <= STATE_FIRST || n > LGA_END) return STATE;
  return LGAS[Math.floor((n - STATE_FIRST - 1) / PER_LGA)];
}

// Default limits: one place per printed card.
const GROUPS = [STATE, ...LGAS];
const defaultMax = (g) => (g === STATE ? STATE_CARDS : PER_LGA);

module.exports = { STATE, LGAS, GROUPS, STATE_FIRST, STATE_CARDS, PER_LGA, LGA_END, TOTAL, code, groupFor, defaultMax };
