const { qsys, h, app, auth, aud, E, seal, unseal, getS, setS } = require("../core");
// ---- paying approved rewards: Paystack Transfers or Flutterwave Transfers, or a manual payment reference ----
// Each Command Center funds its own bounties, so each one connects its own Paystack / Flutterwave account (secret key
// kept encrypted). Without one, an operator pays by bank transfer outside the system and records its reference here.
// The platform-wide keys PAYSTACK_SECRET / FLW_SECRET (in .env) are used when a Command Center has not set its own.
const BANKS = [
  ["Access Bank", "044"], ["Citibank", "023"], ["Ecobank", "050"], ["Fidelity Bank", "070"], ["First Bank", "011"], ["FCMB", "214"],
  ["Globus Bank", "00103"], ["GTBank", "058"], ["Heritage Bank", "030"], ["Jaiz Bank", "301"], ["Keystone Bank", "082"], ["Kuda", "50211"],
  ["Moniepoint", "50515"], ["OPay", "999992"], ["PalmPay", "999991"], ["Polaris Bank", "076"], ["Providus Bank", "101"], ["Stanbic IBTC", "221"],
  ["Standard Chartered", "068"], ["Sterling Bank", "232"], ["SunTrust Bank", "100"], ["Taj Bank", "302"], ["Titan Trust", "102"], ["UBA", "033"],
  ["Union Bank", "032"], ["Unity Bank", "215"], ["Wema Bank", "035"], ["Zenith Bank", "057"],
];
async function cfg(tn) {
  let c = {};
  try { c = JSON.parse((await getS("payout:" + tn)) || "{}"); } catch {}
  const key = unseal(c.key_enc) || (c.rail == "flutterwave" ? E.FLW_SECRET : c.rail == "paystack" ? E.PAYSTACK_SECRET : null);
  const rail = c.rail || (E.PAYSTACK_SECRET ? "paystack" : E.FLW_SECRET ? "flutterwave" : "manual");
  return { rail, key: key || (rail == "paystack" ? E.PAYSTACK_SECRET : rail == "flutterwave" ? E.FLW_SECRET : null) };
}
const post = async (url, key, body) => {
  const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status === false || j.status === "error") throw new Error(j.message || "Provider answered " + r.status);
  return j;
};
// pay one approved reward; returns { ok, ref, rail } or { ok:false, error }
async function pay(tn, r, manualRef) {
  if (manualRef) return { ok: true, ref: manualRef, rail: "manual" };
  const c = await cfg(tn);
  if (c.rail == "manual" || !c.key) return { ok: false, error: "No payment provider is connected. Pay by bank transfer and enter its reference, or connect Paystack / Flutterwave in App Settings." };
  const [a] = await qsys("select * from payout_accounts where earner=$1", [r.earner]);
  if (!a || !a.bank_code) return { ok: false, error: "The earner has not added a bank account yet (they add it under Earnings in their app)." };
  const ref = "SS-RW-" + r.id + "-" + Date.now().toString(36);
  try {
    if (c.rail == "paystack") {
      const rc = await post("https://api.paystack.co/transferrecipient", c.key, { type: "nuban", name: a.account_name || r.earner_name, account_number: a.account_no, bank_code: a.bank_code, currency: "NGN" });
      const t = await post("https://api.paystack.co/transfer", c.key, { source: "balance", amount: r.amount * 100, recipient: rc.data.recipient_code, reason: String(r.note || "Reward").slice(0, 100), reference: ref.toLowerCase().replace(/[^a-z0-9-]/g, "") });
      return { ok: true, ref: t.data?.transfer_code || t.data?.reference || ref, rail: "paystack" };
    }
    const t = await post("https://api.flutterwave.com/v3/transfers", c.key, { account_bank: a.bank_code, account_number: a.account_no, amount: r.amount, currency: "NGN", narration: String(r.note || "Reward").slice(0, 100), reference: ref, debit_currency: "NGN" });
    return { ok: true, ref: String(t.data?.id || ref), rail: "flutterwave" };
  } catch (e) {
    return { ok: false, error: "Payment failed: " + e.message };
  }
}
module.exports = { pay, BANKS };

app.get("/api/banks", (req, res) => res.json(BANKS.map(([name, code]) => ({ name, code }))));
app.get(
  "/api/payouts/config",
  auth("cmd"),
  h(async (req, res) => {
    const c = await cfg(req.u.tn);
    let own = {};
    try { own = JSON.parse((await getS("payout:" + req.u.tn)) || "{}"); } catch {}
    res.json({ rail: c.rail, connected: !!c.key, own_key: !!own.key_enc, platform: { paystack: !!E.PAYSTACK_SECRET, flutterwave: !!E.FLW_SECRET } });
  }),
);
app.post(
  "/api/payouts/config",
  auth("cmd"),
  h(async (req, res) => {
    const rail = ["paystack", "flutterwave", "manual"].includes(req.body.rail) ? req.body.rail : "manual";
    let own = {};
    try { own = JSON.parse((await getS("payout:" + req.u.tn)) || "{}"); } catch {}
    const key = String(req.body.key || "").trim();
    if (key && !/^(sk_(live|test)_|FLWSECK)/.test(key)) return res.status(400).json({ error: "That does not look like a Paystack (sk_live_…) or Flutterwave (FLWSECK…) secret key" });
    await setS("payout:" + req.u.tn, JSON.stringify({ rail, key_enc: key ? seal(key) : rail == own.rail ? own.key_enc : null }));
    aud("CMD:" + req.u.name, "Payout provider set to " + rail + (key ? " (new key)" : ""), req.u.tn);
    res.json({ ok: 1 });
  }),
);
