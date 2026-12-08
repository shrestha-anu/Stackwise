// ─────────────────────────────────────────────────────────────
// DATA
// ─────────────────────────────────────────────────────────────
// Loaded from stackwise-data.js (or stackwise-data.json as a fallback) at startup (see INIT).
// LOYALTY_PROGRAMS: fixed cents-per-point values for co-brand currencies (not adjustable by the user's slider).
let CATS, CAT_COLORS, LOYALTY_PROGRAMS, ISSUER_NAMES, CARDS, VALUATION;

// ─────────────────────────────────────────────────────────────
// STATE
// ─────────────────────────────────────────────────────────────
// Every input starts blank: an empty wallet, no spend, no redemption choices. What the user enters is
// saved in the browser and comes back next time (see SAVED INPUTS).
let owned = new Set(); // wallet card names, in the order they were added (a card's dot color follows it)
// Monthly spend keyed by spend line (see buildSpendLines); missing keys count as 0 and show as blank.
// Merch_ keys are store rows the wallet's cards add.
let spend = {};
// Ways to redeem bank points, one valuation table column each. Airline and hotel points have one
// set value each (LOYALTY_PROGRAMS), so there's nothing to choose for them.
const REDEEM_STYLES = { sc:'cash back', portal:'bank travel portal', transfer:'transfer partners' };
// "bank travel portal" → "Bank Travel Portal", for the redemption dropdowns
const titleCase = s => s.replace(/\b\w/g, ch => ch.toUpperCase());

// How the user redeems each points currency (a valuation table column): { program: 'sc' | 'portal' | 'transfer' }.
// Starts with no choices. A currency without one shows "Select One", and the Optimizer waits until
// every currency in the wallet has one.
// The two tabs are independent: Points Optimizer uses the wallet and redeemByProgram; Card utilization
// uses its own cards (cardsUnderReview) and utilRedeemByProgram. Nothing entered on one tab changes
// the other. Functions that value points take a `tab` ('opt' by default, or 'util').
let redeemByProgram = {};
let utilRedeemByProgram = {};
const TAB_CARDS = { opt: () => owned, util: () => cardsUnderReview };
const TAB_CHOICES = { opt: () => redeemByProgram, util: () => utilRedeemByProgram };
// A tab's choice is forgotten once none of that tab's cards uses the currency, so a card added later
// always starts at "Select One". Called on load and whenever a card is removed.
function forgetUnusedChoices() {
  ['opt', 'util'].forEach(tab => {
    const inUse = new Set([...TAB_CARDS[tab]()].map(n => CARDS.find(c => c.name === n)).filter(Boolean).map(c => cardProgram(c, tab).program));
    const choices = TAB_CHOICES[tab]();
    Object.keys(choices).forEach(p => { if (!inUse.has(p)) delete choices[p]; });
  });
}
// Only for valuing cards outside the wallet in "Cards that would earn you more" when their
// currency hasn't been chosen.
const UNCHOSEN_STYLE = 'transfer';

// Cash back cards whose rewards move into a points currency when the same tab has a card that earns
// it (the wallet; never on Find a new card, whose cards are alternatives), e.g. Freedom Unlimited points into a Sapphire's Ultimate
// Rewards balance. Anchors are listed best first; the first one found is named.
const POOLS = [
  { program: 'ur', joiners: ['Chase Freedom Unlimited', 'Chase Freedom Flex'], anchors: ['Chase Sapphire Reserve', 'Chase Sapphire Preferred'] },
  { program: 'thankyou', joiners: ['Citi Double Cash'], anchors: ['Citi Strata Elite', 'Citi Strata Premier'] },
  { program: 'capone', joiners: ['Capital One Quicksilver', 'Capital One QuicksilverOne', 'Capital One Savor', 'Capital One SavorOne'],
    anchors: ['Capital One Venture X', 'Capital One Venture', 'Capital One VentureOne'] }
];

// The currency a card's rewards end up in: its own program, or a pooled one (and the card that allows it).
// On Find a new card the cards are alternatives being compared, not a wallet, so they never pool.
function cardProgram(card, tab = 'opt') {
  if (tab === 'util') return { program: card.program };
  const pool = POOLS.find(p => p.joiners.includes(card.name));
  const anchor = pool && pool.anchors.find(name => TAB_CARDS[tab]().has(name));
  return anchor ? { program: pool.program, via: anchor } : { program: card.program };
}

function styleLabel(row, style) { return REDEEM_STYLES[style]; }

// The valuation row for a points currency. Some currencies have one row per group of cards (e.g.
// Chase Ultimate Rewards transfer at 1.8¢ with a Sapphire Reserve, 1.4¢ with a Sapphire Preferred),
// listed best first. Points in one balance can be redeemed through the best card that holds it, so
// the first row matching the given cards or any of the tab's cards wins. A row without `cards` matches any.
// On Find a new card only the given cards count: compared cards are valued each on its own (a Sapphire
// Preferred isn't valued as if you also had the Reserve you're comparing it with).
function valuationRow(program, names = [], tab = 'opt') {
  const rows = VALUATION.filter(v => v.program === program);
  if (!rows.length) return null;
  const have = new Set([...names, ...(tab === 'util' ? [] : TAB_CARDS[tab]())]);
  return rows.find(v => !v.cards || v.cards.some(n => have.has(n))) || rows[rows.length - 1];
}

// Dollar value of one point earned on a card, for how its currency is redeemed.
//  - Cards whose rewards pool into a points currency (see POOLS): that currency's value.
//  - Cash back cards: fixed 1¢.
//  - Cards whose program has a row in the valuation table: that row's value (see valuationRow) for
//    the style chosen in redeemByProgram. `pending` is true until a style is chosen; the value is
//    then UNCHOSEN_STYLE's, used only for suggesting cards outside the wallet.
//  - Airline, hotel and other co-brand programs: the fixed value in LOYALTY_PROGRAMS.
function cardCpp(card, tab = 'opt') {
  if (!card) return { cpp: 0.01, label: 'cash back, fixed' };
  const { program, via } = card.name ? cardProgram(card, tab) : { program: card.program };
  if (card.currency === 'cash' && program === card.program) return { cpp: 0.01, label: 'cash back, fixed' };
  const row = valuationRow(program, [card.name, via].filter(Boolean), tab);
  if (row) {
    const chosen = TAB_CHOICES[tab]()[program];
    let style = chosen || UNCHOSEN_STYLE;
    if (row[style] == null) {
      style = Object.keys(REDEEM_STYLES).filter(k => row[k] != null).sort((a, b) => row[b] - row[a])[0];
    }
    return { cpp: row[style] / 100, label: `${row.name}, ${styleLabel(row, style)}`, style, program, row, pending: !chosen };
  }
  const prog = LOYALTY_PROGRAMS[card.program];
  if (prog) return { cpp: prog.cpp, label: `${prog.label}, fixed` };
  return { cpp: 0.01, label: 'no valuation, 1¢ assumed' };
}

function fmtCpp(cpp) { return `${+(cpp * 100).toFixed(2)}¢/pt`; }

// Names of the points currencies among these cards that don't have a redemption choice yet.
function pendingCurrencies(cards, tab = 'opt') {
  const programs = new Set(cards.map(c => cardCpp(c, tab)).filter(v => v.pending).map(v => v.program));
  return [...new Set(VALUATION.filter(v => programs.has(v.program)).map(v => v.name))];
}
let tryTotal = 0; // Find a new card: expected annual spend, the same for every card being compared

// ─────────────────────────────────────────────────────────────
// SPEND LINES
// ─────────────────────────────────────────────────────────────
// Both tabs use the same breakdown:
//  - Travel is split into Flights / Hotels / Cars / Transit. How to book (direct or through a bank
//    travel site) isn't an input: the Optimizer works out the better way for each type (see
//    travelOptions). Rideshare & transit can't be booked through a travel site, so it's direct only.
//  - Categories listed in SUB_CATEGORIES (e.g. Grocery, Shopping) are split by type of store.
//  - A card's brand and store rates (card.merchantRates, e.g. Prime Visa at Amazon, Marriott hotels,
//    Lyft) don't add rows by default: a grey line under the parent row says whether that card is the
//    best one there, and "Split out" adds the brand row (see "Brands: grey line and split out").
const TRAVEL_TYPES = ['Flights','Hotels','Cars','Transit'];
const PORTAL_TYPES = ['Flights','Hotels','Cars']; // travel that can be booked through a bank travel site
// What each travel type is called on screen. "Cars" and "Transit" are the keys in the data and saved spend.
const TRAVEL_LABELS = { Flights: 'Flights', Hotels: 'Hotels', Cars: 'Car rentals', Transit: 'Rideshare & transit' };
// A brand's row names the type too: "Delta flights", "Marriott hotels", "Lyft rides"
const TRAVEL_NOUNS = { Flights: 'flights', Hotels: 'hotels', Cars: 'car rentals', Transit: 'rides' };
const CHANNELS = ['direct', 'portal'];
let SUB_CATEGORIES = {}; // { Grocery: [{ name, defaultsTo? }, ...] } from data
let SPEND_LINES = [];    // Optimizer lines, rebuilt whenever the wallet changes
// lines that count in Other unless a wallet card earns more there (see the end of the file)
const MOCK_FOLD = ['Sub_Grocery_Wholesale_clubs', 'TravelTransit', 'Sub_Shopping_Online_shopping', 'Sub_Shopping_In_store___other'];
const mockSplitLines = new Set();

function subKey(cat, label) { return 'Sub_' + cat + '_' + label.replace(/[^a-zA-Z0-9]/g, '_'); }
function merchKey(merchant) { return 'Merch_' + merchant.replace(/[^a-zA-Z0-9]/g, '_'); }

// Merchant rows the given cards add under one line (path is "Category" or "Category/Sub-type").
// Each row copies the parent line's fields, so cards without that merchant earn the parent's rate.
function merchantLines(path, parent, cards) {
  const lines = [];
  cards.forEach(c => (c.merchantRates || []).forEach(m => {
    if (m.line !== path || lines.some(l => l.merchant === m.merchant)) return;
    lines.push({ ...parent, key:merchKey(m.merchant), merchant:m.merchant, label:`${parent.cat} — ${m.merchant}` });
  }));
  return lines;
}

// Lines for one non-travel category, each after the store rows split out of it (e.g. Whole Foods,
// then All other supermarkets).
function categoryLines(cat, cards, splits = splitBrands) {
  const subs = SUB_CATEGORIES[cat];
  const baseLines = subs
    ? subs.map(s => ({ key:subKey(cat, s.name), cat, sub:s.name, label:`${cat} — ${s.name}` }))
    : [{ key:cat, cat, label:cat }];
  return baseLines.flatMap(line => [...merchantLines(brandPath(line), line, cards).filter(l => splits.has(l.merchant)), line]);
}

// Travel lines: Flights / Hotels / Cars / Transit, each after the brand rows split out of it (e.g. Hilton
// hotels, then All other hotels), then brand rows that aren't one travel type (e.g. cruise lines).
// `splits` is the set of brands split out: splitBrands on the Optimizer, one card's set on Card utilization.
function travelLines(cards, splits = splitBrands) {
  const lines = TRAVEL_TYPES.flatMap(t => {
    const line = { key:'Travel' + t, cat:'Travel', label:`Travel — ${TRAVEL_LABELS[t]}`, travelType:t };
    return [...merchantLines(`Travel/${t}`, line, cards).filter(l => splits.has(l.merchant)), line];
  });
  return [...lines, ...merchantLines('Travel', { cat:'Travel' }, cards)];
}

// ── Brands: grey line and split out ──────────────────────────────────────
// Brands and stores with their own card rate (airlines, hotels, Lyft, Whole Foods, Amazon, Costco…)
// don't get a Monthly spend row of their own. Under the parent row's card, a grey line says what the
// brand's card earns there when it beats your other cards ("At Marriott hotels: 6x @ 0.7¢ with … ·
// Split out"), or which card is still best. "Split out" adds the brand row with its own amount box
// (it doesn't change the parent row's amount; Undo split adds it back in). Cruise lines aren't one travel type, so they keep
// their own row.
const splitBrands = new Set(); // Optimizer: merchant names split out of their parent row

// Where a line's brands sit in the data (merchantRates `line`): "Travel/Hotels", "Grocery/Supermarkets", "Dining"
function brandPath(line) {
  return line.travelType ? `Travel/${line.travelType}` : line.sub ? `${line.cat}/${line.sub}` : line.cat;
}
// The spend key of the row a brand is split out of (its "All other …" row)
function parentKey(line) {
  return line.travelType ? 'Travel' + line.travelType : line.sub ? subKey(line.cat, line.sub) : line.cat;
}
// A brand row that can be split out and folded back (not a cruise line, which keeps its own row)
const isSplitBrand = line => !!line.merchant && (!!line.travelType || line.cat !== 'Travel');

// Brands on a row that the given cards have but that aren't split out
function brandNoteLines(line, cards, splits = splitBrands) {
  if (line.merchant || (line.cat === 'Travel' && !line.travelType)) return [];
  return merchantLines(brandPath(line), line, cards).filter(l => !splits.has(l.merchant));
}
// What each card earns per $1 at a brand, best first (a tie goes to the brand's own card)
function brandRanking(brandLine, cards, tab = 'opt') {
  return cards.map(c => {
    const rate = brandLine.travelType ? bestTravelOption(c, brandLine).rate : lineRate(c, brandLine);
    return { card: c, rate, value: rate * cardCpp(c, tab).cpp, brand: !!merchantRate(c, brandLine) };
  }).filter(x => x.rate > 0).sort((a, b) => b.value - a.value || b.brand - a.brand);
}
// The grey line. `self` (Card utilization) is the card under review, named "this card"; there the
// line only looks at that card, not the wallet.
function brandNote(brandLine, cards, attrs = '', self = null) {
  const tab = self ? 'util' : 'opt';
  const rank = brandRanking(brandLine, cards, tab);
  const mine = rank.find(x => x.brand);
  if (!mine) return '';
  const name = c => c === self ? 'this card' : c.name;
  const where = (brandLine.travelType === 'Transit' ? 'On ' : 'At ') + shortLabel(brandLine); // "On Lyft rides", "At Whole Foods"
  if (rank[0] === mine) {
    return `<span class="other-way brand-way">${where}: ${mine.rate}x @ ${+(cardCpp(mine.card, tab).cpp * 100).toFixed(2)}¢ with ${name(mine.card)} · <button type="button" class="brand-split" data-brand="${brandLine.merchant}" ${attrs}>Split out</button></span>`;
  }
  return `<span class="other-way brand-way">${where}: ${name(rank[0].card)} is still best</span>`;
}

// Move a brand's amount back into its parent row (`parent` is that row's spend key)
function foldBack(brand, parent, store) {
  const key = merchKey(brand);
  store[parent] = (store[parent] || 0) + (store[key] || 0);
  delete store[key];
}
// A split-out brand's amount and its "All other" amount are set separately, wherever they're typed
// (Monthly spend, Points earned per category, Card utilization): neither changes the other.

document.addEventListener('click', e => {
  const split = e.target.closest('.brand-split'), undo = e.target.closest('.brand-unsplit');
  if (!split && !undo) return;
  const btn = split || undo, brand = btn.dataset.brand, key = merchKey(brand);
  if (split) { splitBrands.add(brand); spend[key] = 0; }
  else { splitBrands.delete(brand); foldBack(brand, btn.dataset.parent, spend); }
  refreshSpendLines(); recalc();
  const input = split && document.getElementById('opt-split-' + key);
  if (input) { input.focus(); input.select(); }
});
// The amount boxes in Points earned per category (a split-out brand and its "All other" row). Each box
// sets only its own amount: typing in the brand box doesn't change "All other". Monthly spend is
// redrawn to match. The table is redrawn as you type, so focus comes back.
document.addEventListener('input', e => {
  const input = e.target.closest('.split-input');
  if (!input || input.classList.contains('try-input')) return; // Find a new card's boxes keep their own amounts
  const line = SPEND_LINES.find(l => l.key === input.dataset.key);
  spend[line.key] = parseInt(input.value.replace(/[^0-9]/g, '')) || 0;
  buildSpend(); recalc();
  const again = document.getElementById(input.id);
  if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
});
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

// All spend lines for the given cards (the wallet in the Optimizer, one card in Card utilization).
function buildSpendLines(cards = CARDS.filter(c => owned.has(c.name)), splits = splitBrands) {
  return CATS.flatMap(cat => cat === 'Travel' ? travelLines(cards, splits) : categoryLines(cat, cards, splits));
}

function merchantRate(c, line) {
  return line.merchant ? (c.merchantRates || []).find(x => x.merchant === line.merchant) : undefined;
}

// Ways to book a travel line with a card: always direct, plus the card's travel site if it has one.
// On a brand row (e.g. Hilton), the brand's own card earns its brand rate when booking direct.
function travelOptions(c, line) {
  const brand = merchantRate(c, line);
  const t = line.travelType;
  const direct = brand ? brand.rate : (c.travelSplit ? c.travelSplit[t] : (c.rates.Travel ?? 1));
  const opts = [{ channel:'direct', rate:direct, label:brand ? `${line.merchant} direct` : 'Book direct' }];
  if (PORTAL_TYPES.includes(t) && c.portalRate && c.portalLabel && c.portalLabel !== 'Direct only') {
    const p = typeof c.portalRate === 'object' ? c.portalRate[t] : c.portalRate;
    opts.push({ channel:'portal', rate:p !== undefined ? p : (c.travelSplit ? c.travelSplit[t] : direct), label:c.portalLabel });
  }
  return opts;
}

// The better way to book with this card; a tie goes to direct (it keeps airline/hotel loyalty perks).
function bestTravelOption(c, line) {
  return travelOptions(c, line).reduce((a, b) => b.rate > a.rate ? b : a);
}

// Rate a card earns on a spend line. Used by both tabs.
// Travel lines with a `channel` ('direct' | 'portal') use that way of booking only (0 if the card
// has no travel site); without one, the card's better way of booking.
function lineRate(c, line) {
  const base = c.rates[line.cat] ?? 1;
  if (line.travelType) {
    if (!line.channel) return bestTravelOption(c, line).rate;
    const opt = travelOptions(c, line).find(o => o.channel === line.channel);
    return opt ? opt.rate : 0;
  }
  const m = merchantRate(c, line);
  if (m) return m.rate;
  // No home-merchant rate on this card: it earns its normal rate for the parent line.
  // Brand travel that isn't one travel type (e.g. a cruise) earns a card's general direct travel rate,
  // so a bonus on only some types (e.g. Amex Platinum's 5X on flights) doesn't count: use the lowest.
  if (line.cat === 'Travel') return c.travelSplit ? Math.min(...PORTAL_TYPES.map(t => c.travelSplit[t])) : base;
  if (!line.sub) return base;
  const subs = c.subRates && c.subRates[line.cat];
  if (subs && subs[line.sub] !== undefined) return subs[line.sub];
  const def = (SUB_CATEGORIES[line.cat] || []).find(s => s.name === line.sub);
  return def && def.defaultsTo ? (c.rates[def.defaultsTo] ?? 1) : base;
}

// Rebuild the Optimizer's lines and spend panel (merchant rows depend on the wallet).
// Rows a newly added card brings flash briefly; rows that leave with a removed card and still
// have spend get a note in their tile (the amount is kept, and comes back if the card does).
let freshKeys = new Set();
const removedRows = new Map(); // line key → line
function refreshSpendLines() {
  const before = SPEND_LINES;
  SPEND_LINES = buildSpendLines();
  // A split-out brand whose card left the wallet goes back into its parent row
  before.filter(l => isSplitBrand(l) && !SPEND_LINES.some(n => n.key === l.key))
    .forEach(l => { foldBack(l.merchant, parentKey(l), spend); splitBrands.delete(l.merchant); });
  const keys = new Set(SPEND_LINES.map(l => l.key));
  freshKeys = new Set(SPEND_LINES.filter(l => !before.some(b => b.key === l.key)).map(l => l.key));
  before.filter(l => !keys.has(l.key) && spend[l.key]).forEach(l => removedRows.set(l.key, l));
  keys.forEach(k => removedRows.delete(k));
  buildSpend();
  freshKeys = new Set();
}

// ─────────────────────────────────────────────────────────────
// BUILD UI
// ─────────────────────────────────────────────────────────────
function buildWallet() {
  renderWalletChips();
  renderUtilCards();
  renderRedeemList();
  renderNewRowsNote();
}

// Rows a just-added card brought into Monthly spend: [{ card, lines }]. Shown as a notice under the
// add box and a "New" tag on each row, until the user fills the row in or clicks "Got it".
let newRowNotes = [];
const newRowKeys = () => new Set(newRowNotes.flatMap(n => n.lines.map(l => l.key)));

// Where a row sits, e.g. "Travel → Hotels"
function rowParent(line) {
  return [line.cat, line.sub || line.travelType].filter(Boolean).join(' → ');
}

function renderNewRowsNote() {
  const el = document.getElementById('new-rows-note');
  if (!newRowNotes.length) { el.innerHTML = ''; return; }
  const list = items => items.length > 1 ? items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1] : items[0];
  el.innerHTML = `<div class="new-rows-note">
    <p class="new-rows-title">New rows in Monthly spend</p>
    ${newRowNotes.map(n => `<p>${cardDot(n.card)}<strong>${n.card.name}</strong> added ${list(n.lines.map(l =>
      `<b>${l.merchant || shortLabel(l)}</b> under ${rowParent(l)}`))}.</p>`).join('')}
    <div class="new-rows-actions">
      <button type="button" class="new-rows-show">Show me</button>
      <button type="button" class="new-rows-dismiss">Got it</button>
    </div>
  </div>`;
  el.querySelector('.new-rows-show').onclick = () => {
    const first = document.getElementById('opt-split-' + newRowNotes[0].lines[0].key); // the box in Points earned per category
    if (!first) return;
    first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    first.focus({ preventScroll: true });
  };
  el.querySelector('.new-rows-dismiss').onclick = () => { newRowNotes = []; renderNewRowsNote(); buildSpend(); };
}

// "How you redeem points": one dropdown per points currency on the current tab's cards (the wallet
// on the Optimizer, the cards under review on Card utilization), with only the ways that currency
// can be redeemed and their value, starting at "Select One"; then the fixed-value cards as plain text.
// Each tab keeps its own choices: a currency picked on one tab isn't picked on the other.
// An "i" button that opens a small note; closes on a second click, a click elsewhere or Escape.
function initInfoButton(btnId, popId) {
  const btn = document.getElementById(btnId), pop = document.getElementById(popId);
  const set = open => { pop.hidden = !open; btn.setAttribute('aria-expanded', open); };
  btn.addEventListener('click', () => set(pop.hidden));
  document.addEventListener('mousedown', e => { if (!btn.contains(e.target) && !pop.contains(e.target)) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { set(false); btn.focus(); } });
}

// How a fixed-value card's rewards are redeemed, shown under its name: cash back cards (and co-brand
// cards whose rewards can be taken as cash, e.g. Prime Visa) or the loyalty program it earns.
const CASH_LIKE_PROGRAMS = ['amazon', 'costco', 'doordash', 'instacart'];
function redeemKind(c) {
  if (c.currency !== 'cobrand' || CASH_LIKE_PROGRAMS.includes(c.program)) return 'Cash back';
  const p = LOYALTY_PROGRAMS[c.program];
  return 'Loyalty program' + (p ? ' · ' + p.label : '');
}

// each tab has its own list. With no `target` it's Points Optimizer's (#redeem-list, the
// wallet's currencies); Find a new card passes its own list, for the picked card's currency.
function renderRedeemList(target) {
  const el = target || document.getElementById('redeem-list');
  const onUtil = !!target;
  const tab = onUtil ? 'util' : 'opt', choices = TAB_CHOICES[tab]();
  const cards = [...TAB_CARDS[tab]()].map(name => CARDS.find(c => c.name === name)).filter(Boolean);
  const dot = c => onUtil ? '' : cardDot(c); // wallet colors, on the wallet's tab only
  const currencies = new Map(); // program → { cards: [{ card, via }] }
  const fixed = [];
  cards.forEach(c => {
    const { program, via } = cardProgram(c, tab);
    const hasRow = !(c.currency === 'cash' && program === c.program) && VALUATION.some(v => v.program === program);
    if (!hasRow) { fixed.push(c); return; }
    if (!currencies.has(program)) currencies.set(program, { cards: [] });
    currencies.get(program).cards.push({ card: c, via });
  });
  el.innerHTML = [...currencies].map(([program, { cards }]) => {
    // The values for the best card holding this currency (e.g. Sapphire Reserve over Preferred)
    const row = valuationRow(program, cards.flatMap(({ card, via }) => [card.name, via]).filter(Boolean), tab);
    const current = choices[program];
    const keys = Object.keys(REDEEM_STYLES).filter(k => row[k] != null);
    // On Find a new card two compared cards can share a currency at different values (Sapphire Preferred
    // and Reserve): the menu shows the range
    const cardRows = onUtil ? cards.map(({ card }) => valuationRow(program, [card.name], tab)) : [row];
    const cents = k => {
      const vals = [...new Set(cardRows.map(r => r[k]).filter(v => v != null))].sort((a, b) => a - b);
      return vals.length > 1 ? `${vals[0].toFixed(2)}–${vals[vals.length - 1].toFixed(2)}¢` : `${row[k].toFixed(2)}¢`;
    };
    const options = (current ? '' : '<option value="" selected disabled>Select One</option>') + keys.map(k => {
      return `<option value="${k}" ${k === current ? 'selected' : ''}>${titleCase(styleLabel(row, k))} · ${cents(k)}</option>`;
    }).join('');
    const who = cards.map(({ card, via }) => dot(card) + card.name +
      (via ? ` <span class="redeem-via">(moves to ${row.name} with your ${via.replace(/^(Chase|Citi|Capital One) /, '')})</span>` : '')).join('<br>');
    return `<div class="redeem-item">
      <label for="redeem-${program}">${row.name}</label>
      <div class="redeem-cards">${who}</div>
      <select id="redeem-${program}" data-program="${program}" class="${current ? '' : 'unset'}">${options}</select>
    </div>`;
  }).join('') + (fixed.length ? `<div class="redeem-fixed">
      <div class="redeem-fixed-title">Fixed value</div>
      ${fixed.map(c => `<div class="redeem-fixed-row"><span>${dot(c)}${c.name}<span class="redeem-kind">${redeemKind(c)}</span></span><span>${fmtCpp(cardCpp(c, tab).cpp)}</span></div>`).join('')}
    </div>` : '');
  el.querySelectorAll('select').forEach(sel => sel.addEventListener('change', function() {
    choices[this.dataset.program] = this.value; // this tab's choices only
    this.classList.remove('unset');
    recalc();
    renderUtilCards();
    saveInputs();
  }));
}

// Typeable card box (the wallet's "+ Add a card" and Card utilization's "+ Review a card"): type part
// of a card or bank name to filter, or open the full list. ↑/↓ move, Enter picks, Esc closes.
// `exclude(card)` hides cards already picked; `onPick(card)` handles the choice.
function initCardPicker(pickerId, { exclude, onPick }) {
  const picker = document.getElementById(pickerId);
  const input = picker.querySelector('input');
  const list = picker.querySelector('ul');
  let matches = [], active = -1;

  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escHtml = s => s.replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
  const issuerName = c => ISSUER_NAMES[c.issuer] || c.issuer;

  function render() {
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    // Closest matches first when typing (every word starts a word in the name, then shorter names),
    // so "gold" puts Amex Gold ahead of Delta SkyMiles Gold. The list stays grouped by bank, with
    // banks in order of their best match; with nothing typed it's alphabetical.
    const text = c => `${c.name} ${issuerName(c)}`.toLowerCase();
    const score = c => words.every(w => new RegExp(`(^|[^a-z0-9])${escRe(w)}`).test(text(c))) ? 0 : 1;
    // Typing only a bank name (e.g. "chase") just narrows to that bank, so keep it alphabetical
    const bankOnly = c => words.every(w => issuerName(c).toLowerCase().includes(w));
    const ranked = CARDS
      .filter(c => !exclude(c))
      .filter(c => words.every(w => text(c).includes(w)))
      .sort((a, b) => words.length && !(bankOnly(a) && bankOnly(b))
        ? score(a) - score(b) || a.name.length - b.name.length || a.name.localeCompare(b.name)
        : issuerName(a).localeCompare(issuerName(b)) || a.name.localeCompare(b.name));
    const issuers = [...new Set(ranked.map(issuerName))];
    matches = issuers.flatMap(name => ranked.filter(c => issuerName(c) === name));
    const mark = name => words.length ? name.replace(new RegExp(`(${words.map(escRe).join('|')})`, 'gi'), '<mark>$1</mark>') : name;
    let lastIssuer = null;
    list.innerHTML = matches.length ? matches.map((c, i) => {
      const head = issuerName(c) !== lastIssuer ? `<li class="card-picker-group" role="presentation">${issuerName(c)}</li>` : '';
      lastIssuer = issuerName(c);
      return `${head}<li class="card-picker-option" role="option" id="${pickerId}-opt-${i}" data-i="${i}" aria-selected="false">
        <span>${mark(c.name)}</span><span class="fee">$${c.fee}/yr</span></li>`;
    }).join('') : `<li class="card-picker-empty" role="presentation">No cards match “${escHtml(input.value.trim())}”</li>`;
    setActive(matches.length ? 0 : -1);
  }

  function setActive(i) {
    active = i;
    list.querySelectorAll('.card-picker-option').forEach(li => {
      const on = +li.dataset.i === i;
      li.classList.toggle('active', on);
      li.setAttribute('aria-selected', on);
      if (on) li.scrollIntoView({ block: 'nearest' });
    });
    if (i >= 0) input.setAttribute('aria-activedescendant', `${pickerId}-opt-${i}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function open() { render(); list.hidden = false; input.setAttribute('aria-expanded', 'true'); }
  function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); }

  function add(card) {
    input.value = '';
    close();
    onPick(card);
  }

  input.addEventListener('focus', open);
  input.addEventListener('input', open);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) return open();
      if (matches.length) setActive((active + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!list.hidden && matches[active]) add(matches[active]);
    } else if (e.key === 'Escape') {
      close();
    }
  });
  picker.querySelector('.card-picker-toggle').addEventListener('click', () => {
    if (list.hidden) { input.focus(); open(); } else close();
  });
  // mousedown (not click) so the input keeps focus and the list doesn't close first
  list.addEventListener('mousedown', e => {
    const li = e.target.closest('.card-picker-option');
    if (!li) return;
    e.preventDefault();
    add(matches[+li.dataset.i]);
  });
  list.addEventListener('mousemove', e => {
    const li = e.target.closest('.card-picker-option');
    if (li && +li.dataset.i !== active) setActive(+li.dataset.i);
  });
  document.addEventListener('mousedown', e => { if (!picker.contains(e.target)) close(); });
}

// Each wallet card gets a color, in the order it was added, shown as a dot next to its name
// everywhere. Avoids the page's blue (good), orange (warning) and any reds. Repeats after 6 cards;
// the name is always shown, so nothing depends on color alone.
const CARD_COLORS = ['#B8860B', '#0B7A54', '#7A3FD1', '#0E8A9E', '#0B0B0F', '#6B7A99'];
function cardColor(c) { return CARD_COLORS[Math.max(0, [...owned].indexOf(c.name)) % CARD_COLORS.length]; }
function cardDot(c) { return `<span class="card-dot" style="background:${cardColor(c)}" aria-hidden="true"></span>`; }

const X_ICON =`<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2l8 8M10 2l-8 8"></path></svg>`;

function renderWalletChips() {
  const el = document.getElementById('wallet-chips');
  el.innerHTML = '';
  CARDS.filter(c => owned.has(c.name)).forEach(c => {
    const row = document.createElement('div');
    row.className = 'wallet-row';
    row.title = c.note;
    row.innerHTML = `<div class="wallet-row-name"><span>${cardDot(c)}${c.name}</span><span class="wallet-row-fee">$${c.fee}/yr</span></div>
      <button type="button" class="remove-btn" aria-label="Remove ${c.name}">${X_ICON}</button>`;
    row.querySelector('.remove-btn').onclick = () => {
      owned.delete(c.name);
      newRowNotes = newRowNotes.filter(n => n.card !== c);
      forgetUnusedChoices();
      buildWallet();
      refreshSpendLines();
      recalc();
    };
    el.appendChild(row);
  });
  document.getElementById('owned-count').textContent = owned.size + ' card' + (owned.size !== 1 ? 's' : '');
}


// Does this line have brand rows from the wallet's cards next to it (e.g. Hilton next to Hotels)?
// Then it covers the rest of that spend.
function hasBrandRows(line) {
  return !line.merchant && SPEND_LINES.some(l => l.merchant && l.cat === line.cat && l.sub === line.sub && l.travelType === line.travelType);
}

// How far a line is indented under its category: 0 for the category itself, 1 for everything inside
// a category (store and travel types, and merchant or brand rows, which sit level with their type).
function lineLevel(line) {
  if (!line.merchant) return line.sub || line.travelType || hasBrandRows(line) ? 1 : 0;
  return 1;
}
// A brand row on a travel type names the type too ("Delta flights", "Hilton hotels"); store
// merchants (Whole Foods, Amazon) already say what they are.
function shortLabel(line) {
  if (line.merchant) return line.travelType ? `${line.merchant} ${TRAVEL_NOUNS[line.travelType]}` : line.merchant;
  return line.sub || TRAVEL_LABELS[line.travelType] || line.cat;
}
// Label in Monthly spend and the Optimizer table: a line with brand rows next to it covers the
// rest, e.g. "All other gas", "All other hotels", "All other wholesale clubs".
function rowLabel(line) {
  return hasBrandRows(line) ? `All other ${shortLabel(line).toLowerCase()}` : shortLabel(line);
}

// Lines grouped by category, in category order. A category split into types (e.g. Grocery, Travel)
// has no line of its own, so it gets a heading.
function groupLines(lines) {
  return CATS.map(cat => {
    const catLines = lines.filter(l => l.cat === cat);
    return { cat, lines: catLines, heading: !catLines.some(l => lineLevel(l) === 0) };
  }).filter(g => g.lines.length);
}

// Monthly spend as tiles, one per category, in three fixed columns (SPEND_COLUMNS, top to bottom;
// a category not listed goes in the last one). A category with no types or brand rows is a single input in the
// tile's heading; otherwise its rows sit inside the tile with the category total. Brand rows carry
// the dot of the wallet card that adds them.
const SPEND_COLUMNS = [['Dining', 'Grocery', 'Gas'], ['Travel'], ['Streaming', 'Shopping', 'Other']];
function buildSpend() {
  const el = document.getElementById('spend-panel');
  const walletCards = CARDS.filter(c => owned.has(c.name));
  const dots = line => line.merchant ? walletCards.filter(c => merchantRate(c, line)).map(cardDot).join('') : '';
  const field = line => `<input id="spend-${line.key}" type="number" value="${spend[line.key] || ''}" min="0" step="50" data-cat="${line.key}" aria-label="${line.label}">`;
  const isNew = newRowKeys();
  const row = (line, label) => `
    <div class="spend-item lvl-${lineLevel(line)}${freshKeys.has(line.key) ? ' fresh' : ''}${isNew.has(line.key) ? ' is-new' : ''}">
      <label for="spend-${line.key}">${dots(line)}${label}${isNew.has(line.key) ? '<span class="new-tag">New</span>' : ''}</label>${field(line)}
    </div>`;
  const tile = g => {
    const total = g.lines.reduce((sum, l) => sum + (spend[l.key] || 0), 0);
    const removed = [...removedRows.values()].filter(l => l.cat === g.cat).map(l =>
      `<p class="spend-removed">${l.merchant} row removed with its card ($${fmt0(spend[l.key])}/mo not counted)</p>`).join('');
    if (g.lines.length === 1 && !removed) {
      const line = g.lines[0];
      return `<div class="spend-tile single"><label class="spend-tile-head" for="spend-${line.key}"><span>${g.cat}</span>${field(line)}</label></div>`;
    }
    return `<div class="spend-tile" data-tile="${g.cat}">
      <div class="spend-tile-head"><span>${g.cat}</span><span class="spend-tile-total">$${fmt0(total)}</span></div>
      ${g.lines.map(l => row(l, rowLabel(l))).join('')}${removed}
    </div>`;
  };
  const groups = groupLines(SPEND_LINES);
  const columnOf = g => { const i = SPEND_COLUMNS.findIndex(cats => cats.includes(g.cat)); return i < 0 ? SPEND_COLUMNS.length - 1 : i; };
  el.innerHTML = SPEND_COLUMNS.map((_, i) =>
    `<div class="spend-col">${groups.filter(g => columnOf(g) === i).map(tile).join('')}</div>`).join('');
  el.querySelectorAll('input').forEach(input => input.addEventListener('input', function() {
    spend[this.dataset.cat] = Math.max(0, parseInt(this.value)||0); // a brand row doesn't change All other
    // Filling in a new row clears its "New" tag (and the notice, once every new row is filled in)
    if (newRowKeys().has(this.dataset.cat)) {
      newRowNotes = newRowNotes.map(n => ({ ...n, lines: n.lines.filter(l => l.key !== this.dataset.cat) })).filter(n => n.lines.length);
      const item = this.closest('.spend-item');
      item.classList.remove('is-new');
      item.querySelector('.new-tag').remove();
      renderNewRowsNote();
    }
    const tile = this.closest('[data-tile]');
    if (tile) tile.querySelector('.spend-tile-total').textContent = '$' + fmt0([...tile.querySelectorAll('input')].reduce((sum, i) => sum + (spend[i.dataset.cat] || 0), 0));
    recalc();
  }));
}

// ─────────────────────────────────────────────────────────────
// RECALC
// ─────────────────────────────────────────────────────────────
// Best card for a spend line, ranked by value per dollar (points per dollar × value per point).
function getBest(line, ownedOnly) {
  let best = null, bestRate = 0, bestValue = 0;
  CARDS.forEach(c => {
    if (ownedOnly && !owned.has(c.name)) return;
    if (!ownedOnly && c.coBrand) return; // exclude co-brand cards from "best available" — their high rates are brand-restricted, not general category multipliers
    const r = lineRate(c, line);
    const v = r * cardCpp(c).cpp;
    if (v > bestValue) { bestValue = v; bestRate = r; best = c; }
  });
  if (!best) return { card: null, rate: 0, value: 0 }; // empty wallet: nothing earned yet
  return { card: best, rate: bestRate, value: bestValue };
}

// ─────────────────────────────────────────────────────────────
// SPENDING CAPS
// ─────────────────────────────────────────────────────────────
// A card's `caps` limit a bonus rate to a yearly amount of spend (quarterly × 4, monthly × 12,
// assuming spend is even). Spend over a cap earns the cap's `rateAfter` on that card, or moves to the
// next-best card. See stackwise-mapping.md section 3 for the cap format.
const PERIODS_PER_YEAR = { year: 1, quarter: 4, month: 12 };
const PERIOD_LABEL = { year: 'yr', quarter: 'qtr', month: 'mo' };

// Does one entry of a cap's `categories` cover this line, booked this way, on this card?
function capCovers(c, entry, line, channel) {
  if (entry.startsWith('Merchant/')) return line.merchant === entry.slice(9) && channel !== 'portal';
  if (entry.startsWith('Portal/')) return line.travelType === entry.slice(7) && channel === 'portal';
  if (entry.startsWith('Travel/')) return line.travelType === entry.slice(7) && channel !== 'portal' && !merchantRate(c, line);
  const [cat, sub] = entry.split('/');
  if (line.cat !== cat || line.travelType || merchantRate(c, line)) return false;
  if (sub) return line.sub === sub;
  return lineRate(c, line) === c.rates[cat]; // a whole-category cap covers the types earning the category rate
}

// Index of the card's cap that covers this line and way of booking, or -1.
function capIndex(c, line, channel) {
  return (c.caps || []).findIndex(cap => cap.categories.some(entry => capCovers(c, entry, line, channel)));
}

function capText(cap) { return `$${cap.limit.toLocaleString()}/${PERIOD_LABEL[cap.period]}`; }

// Split each line's yearly spend across the given cards. Every dollar goes to the card and way of
// booking worth the most per dollar right now; when a cap fills up, that card drops to its
// rateAfter and the rest of the spend can move to another card. Lines whose best bonus is worth the
// most go first, so a shared cap fills with its highest-rate category. Returns a Map of
// line → [{ card, channel, rate, amount, pts, value }] (amount in dollars a year; a line with no
// spend gets one zero-amount entry, so the table can still show which card to use).
function allocate(cards, lines, monthly = spend, tab = 'opt') {
  const room = new Map(); // "card#capIndex" → yearly dollars left before the cap
  const roomLeft = (c, i) => {
    const k = c.name + '#' + i;
    if (!room.has(k)) room.set(k, c.caps[i].limit * PERIODS_PER_YEAR[c.caps[i].period]);
    return room.get(k);
  };
  const plans = lines.map(line => {
    const options = cards.flatMap(c => (line.travelType ? travelOptions(c, line) : [{ channel: null, rate: lineRate(c, line) }])
      .filter(o => o.rate > 0)
      .map(o => ({ card: c, channel: o.channel, bonus: o.rate, cpp: cardCpp(c, tab).cpp, cap: capIndex(c, line, o.channel) })));
    return { line, ann: (monthly[line.key] || 0) * 12, options, top: Math.max(0, ...options.map(o => o.bonus * o.cpp)) };
  });
  const result = new Map();
  [...plans].sort((a, b) => b.top - a.top).forEach(({ line, ann, options }) => {
    const allocs = [];
    let left = ann;
    do {
      // Rate each option earns on the next dollar (ties keep the first option: direct before travel site)
      let best = null, bestValue = 0;
      options.forEach(o => {
        const capped = o.cap >= 0 && roomLeft(o.card, o.cap) <= 0;
        const rate = capped ? o.card.caps[o.cap].rateAfter : o.bonus;
        if (rate * o.cpp > bestValue) { best = { ...o, rate, capped }; bestValue = rate * o.cpp; }
      });
      if (!best) break;
      const limited = best.cap >= 0 && !best.capped;
      const amount = limited ? Math.min(left, roomLeft(best.card, best.cap)) : left;
      if (limited) room.set(best.card.name + '#' + best.cap, roomLeft(best.card, best.cap) - amount);
      const prev = allocs[allocs.length - 1];
      if (prev && prev.card === best.card && prev.channel === best.channel && prev.rate === best.rate) prev.amount += amount;
      else allocs.push({ card: best.card, channel: best.channel, rate: best.rate, amount, cap: best.cap });
      left -= amount;
    } while (left > 0.005);
    allocs.forEach(a => { a.pts = a.amount * a.rate; a.value = a.pts * cardCpp(a.card, tab).cpp; });
    result.set(line, allocs);
  });
  return result;
}

const allocValue = allocs => [...allocs.values()].flat().reduce((sum, a) => sum + a.value, 0);

function rateClass(r) {
  if (r >= 5) return 'rate-5x';
  if (r >= 4) return 'rate-4x';
  if (r >= 3) return 'rate-3x';
  if (r >= 2) return 'rate-2x';
  return 'rate-1x';
}

function recalc() {
  const walletCards = CARDS.filter(c => owned.has(c.name));
  mockAutoRows(walletCards); // rows for what the wallet's cards earn more on come and go with the cards
  const allocs = allocate(walletCards, SPEND_LINES);
  let totalVal = 0, totalSpend = 0;

  // One row per spend line: where its spend goes (`allocs`), split at caps, plus for travel one entry
  // per way of booking. A way of booking with no spend still shows the best wallet card for it, greyed
  // out, for comparison.
  const rows = SPEND_LINES.map(line => {
    const mo = spend[line.key] || 0;
    const ann = mo * 12;
    const lineAllocs = allocs.get(line) || [];
    const earned = lineAllocs.reduce((sum, a) => sum + a.pts, 0);
    const earnedVal = lineAllocs.reduce((sum, a) => sum + a.value, 0);
    totalVal += earnedVal; totalSpend += ann;
    const row = { line, mo, ann, allocs: lineAllocs, earned, earnedVal };
    if (line.travelType) {
      row.channels = CHANNELS.map(channel => {
        const chAllocs = lineAllocs.filter(a => a.channel === channel);
        if (chAllocs.length) return { channel, allocs: chAllocs, recommended: true };
        const o = getBest({ ...line, channel }, true);
        return { channel, recommended: !lineAllocs.length && channel === 'direct', // empty wallet: spend shows on the direct row
          allocs: o.card && o.rate > 0 ? [{ card: o.card, channel, rate: o.rate, amount: 0, pts: 0 }] : [] };
      });
    }
    return row;
  });


  const badge = rate => rate ? `<span class="rate-badge ${rateClass(rate)}">${rate}x</span>` : '—';
  // Travel spend says how to book next to the card; other spend has no channel
  const HOW_TO_BOOK = { direct: 'book direct', portal: 'via bank travel portal' };
  const cardWithSite = (card, channel) => cardDot(card) + `<span class="card-nm">${card.name}</span>` + (channel ? ` <span class="site">· ${HOW_TO_BOOK[channel]}</span>` : '');
  // Card and rate cells for one or more allocations. Allocations to the same card (its bonus, then
  // its rate after the cap) show as one card with "6x → 1x"; a split between cards lists each card
  // with its share of the monthly spend.
  const splitWord = (i, n) => i === 0 ? 'first' : i === n - 1 ? 'then' : 'next';
  const perMonth = a => `$${fmt0(a.amount / 12)}/mo`;
  const byCard = allocs => allocs.reduce((groups, a) => {
    const g = groups[groups.length - 1];
    if (g && g.card === a.card && g.channel === a.channel) g.parts.push(a);
    else groups.push({ card: a.card, channel: a.channel, parts: [a] });
    return groups;
  }, []);
  const cardCell = (allocs, none, note = '') => {
    if (!allocs.length) return `<td class="card-name none">${none}${note}</td>`;
    const groups = byCard(allocs);
    return `<td class="card-name">${groups.map((g, gi) => {
      const share = g.parts.length > 1 ? g.parts.map((p, i) => `${splitWord(i, g.parts.length)} ${perMonth(p)}`).join(', ')
        : groups.length > 1 ? `${splitWord(gi, groups.length)} ${perMonth(g.parts[0])}` : '';
      return `<span class="split">${cardWithSite(g.card, g.channel)}${share ? `<span class="split-amt">${share}</span>` : ''}</span>`;
    }).join('')}${note}</td>`;
  };
  // Travel: the way of booking that isn't used, as a grey note under the card, for comparison
  // ("Booking direct: Chase Sapphire Reserve, 4x @ 1¢ = $192/yr"): the best wallet card for that way
  // of booking, always named, and what the row's spend would be worth a year with it (caps aside).
  // No note when there's no other way, or it's the same card and rate.
  const otherWayNote = (r, usedAllocs) => {
    const used = usedAllocs[0];
    const alt = r.channels.filter(ch => !ch.recommended && ch.allocs.length).map(ch => ch.allocs[0])[0];
    if (!alt || (used && alt.card === used.card && alt.rate === used.rate)) return '';
    const label = alt.channel === 'direct' ? 'Booking direct' : 'Via bank travel portal';
    const cpp = cardCpp(alt.card).cpp;
    const worth = r.ann > 0 ? ` = $${fmt0(r.ann * alt.rate * cpp)}/yr` : '';
    return `<span class="other-way">${label}: ${alt.card.name}, ${alt.rate}x @ ${+(cpp * 100).toFixed(2)}¢${worth}</span>`;
  };
  const rateCell = allocs => {
    const groups = byCard(allocs);
    if (!groups.length) return `<td>${badge(0)}</td>`;
    return `<td>${groups.map(g => `<span class="split">${g.parts.map(p => badge(p.rate)).join('<span class="rate-arrow">→</span>')}${
      groups.length > 1 ? '<span class="split-amt">&nbsp;</span>' : ''}</span>`).join('')}</td>`; // blank line keeps badges level with their card
  };
  // "Earns" — the card's rate ("3x"), level with each card; a bonus that runs out at a cap
  // shows "6x → 1x"
  const earnCell = allocs => {
    const groups = byCard(allocs);
    if (!groups.length) return '<td class="num">—</td>';
    return `<td class="num earns">${groups.map(g => `<span class="split">${g.parts.map(p => `${p.rate}x`).join('<span class="rate-arrow">→</span>')}${
      groups.length > 1 ? '<span class="split-amt">&nbsp;</span>' : ''}</span>`).join('')}</td>`;
  };
  // Annual points per card, level with each card in the card cell. Points from different cards are
  // different currencies, so a line split between cards isn't totaled.
  const ptsCell = allocs => {
    const groups = byCard(allocs);
    return `<td class="num">${groups.map(g => `<span class="split">${fmt0(g.parts.reduce((sum, p) => sum + p.pts, 0))}${
      groups.length > 1 ? '<span class="split-amt">&nbsp;</span>' : ''}</span>`).join('')}</td>`;
  };
  // What one point from each card is worth with the chosen redemption, level with each card
  const cppCell = allocs => {
    const groups = byCard(allocs);
    if (!groups.length) return '<td class="num">—</td>';
    return `<td class="num">${groups.map(g => `<span class="split">${+(cardCpp(g.card).cpp * 100).toFixed(2)}¢${
      groups.length > 1 ? '<span class="split-amt">&nbsp;</span>' : ''}</span>`).join('')}</td>`;
  };
  // Dollar value of each card's annual points, level with each card
  const valCell = allocs => {
    const groups = byCard(allocs);
    return `<td class="num">${groups.map(g => `<span class="split">$${fmt0(g.parts.reduce((sum, p) => sum + p.value, 0))}${
      groups.length > 1 ? '<span class="split-amt">&nbsp;</span>' : ''}</span>`).join('')}</td>`;
  };
  // `counted` is false for the way of booking travel that isn't used: it shows the rate for
  // comparison, but the spend and points belong to the other row.
  const optRow = (r, label, allocs, none, counted = true, note = '', extraClass = '', idleNote = '') => {
    const mo = allocs.reduce((sum, a) => sum + a.amount, 0) / 12;
    // every counted row has an amount box, since this is where spend is entered now. Rows
    // come and go with the wallet's cards, so there's no "Split out" or "Undo split".
    const b = isSplitBrand(r.line) ? r.line : null;
    const editable = counted;
    const box = line => `<span class="split-box">$<input id="opt-split-${line.key}" class="split-input" type="text" inputmode="numeric" autocomplete="off" data-key="${line.key}" value="${spend[line.key] || ''}" aria-label="Monthly spend on ${shortLabel(line).toLowerCase()}"></span>`;
    const first = `<td class="cat-name lvl-${lineLevel(r.line)}">${label}</td>
      <td class="num">${editable ? box(r.line) : counted ? '$' + fmt0(r.channels && allocs.length ? mo : r.mo) : '—'}</td>`;
    // before an amount is entered, a row still shows the best wallet card and what it earns
    // there; Value stays empty
    if (!(spend[r.line.key] > 0)) {
      const best = getBest(r.line, true);
      if (!best.card) return `<tr class="no-amount${b ? ' brand-row' : ''}${extraClass}">${first}<td colspan="3"></td></tr>`;
      const channel = PORTAL_TYPES.includes(r.line.travelType) ? bestTravelOption(best.card, r.line).channel : null;
      const idle = [{ card: best.card, rate: best.rate, channel, amount: 0, pts: 0, value: 0 }];
      return `<tr class="no-amount${b ? ' brand-row' : ''}${extraClass}">${first}${cardCell(idle, none)}${earnCell(idle)}<td class="num"></td></tr>`;
    }
    // columns are Best card · Earns · Value
    return `<tr class="${counted ? '' : 'alt-way'}${b ? ' brand-row' : ''}${extraClass}">
      ${first}
      ${cardCell(PORTAL_TYPES.includes(r.line.travelType) ? allocs : allocs.map(a => ({ ...a, channel: null })), none, note)}
      ${earnCell(allocs)}
      ${counted && allocs.length ? valCell(allocs) : '<td class="num">—</td>'}
    </tr>`;
  };

  // Summary banner: what the wallet earns a year, plus the benefits the user says they'll redeem,
  // after its annual fees (the same amount as the total under "Net value per card"). With an empty
  // wallet nothing is earned yet, so no totals.
  const nCards = owned.size;
  const moSpend = totalSpend / 12;
  // Hold the results until every points currency in the wallet has a redemption choice: without
  // one, points can't be valued, so cards can't be compared.
  const pending = pendingCurrencies(walletCards);
  const hasResults = nCards > 0 && totalSpend > 0 && !pending.length;
  summaryState = { nCards, hasSpend: totalSpend > 0, needsRedeem: pending.length > 0, hasResults, totalVal };
  renderSummaryTitle(true);
  document.getElementById('spend-total').textContent = '$' + fmt0(moSpend);

  document.getElementById('tab-optimizer').classList.toggle('held', pending.length > 0);

  // eight default rows — Dining, Supermarkets, Flights, Hotels, Car rentals, Gas, Streaming,
  // Other. A wallet card that earns more than its base rate somewhere adds a row for it on its own,
  // indented under the row it belongs to: brands under their row (Instacart under Supermarkets, Delta
  // under Flights, Costco gas under Gas); Wholesale clubs, Rideshare & transit, Online shopping,
  // In-store & other, their brands (Costco, Lyft, Amazon) and cruise lines under Other.
  const shown = l => !MOCK_FOLD.includes(l.key) || mockSplitLines.has(l.key);
  const brandsOf = key => SPEND_LINES.filter(l => l.merchant && !mockIsCruise(l) && parentKey(l) === key);
  const tableRows = one => [
    ...SPEND_LINES.filter(l => !l.merchant && !MOCK_FOLD.includes(l.key) && l.key !== 'Other')
      .flatMap(p => [[p, ''], ...brandsOf(p.key).map(l => [l, ' in-group'])]),
    ...SPEND_LINES.filter(l => l.key === 'Other').map(l => [l, '']),
    ...MOCK_FOLD.flatMap(k => [...SPEND_LINES.filter(l => l.key === k && shown(l)), ...brandsOf(k)].map(l => [l, ' in-group'])),
    ...SPEND_LINES.filter(mockIsCruise).map(l => [l, ' in-group'])
  ].map(([line, cls]) => one(rows.find(r => r.line === line), shortLabel(line), cls)).join('');
  const table = document.querySelector('#points-earned table');
  table.classList.remove('no-spend'); // best card and Earns show before any spend is entered

  // while results wait for a redemption choice, the table still shows, with only the
  // categories and their spend boxes, so spend can be entered at any point
  const heldRow = (r, label, cls) => `<tr class="no-amount${cls}">
      <td class="cat-name lvl-${lineLevel(r.line)}">${label}</td>
      <td class="num"><span class="split-box">$<input id="opt-split-${r.line.key}" class="split-input" type="text" inputmode="numeric" autocomplete="off" data-key="${r.line.key}" value="${spend[r.line.key] || ''}" aria-label="Monthly spend on ${rowLabel(r.line).toLowerCase()}"></span></td>
      <td colspan="3"></td>
    </tr>`;
  if (pending.length) {
    const list = pending.length > 1 ? pending.slice(0, -1).join(', ') + ' and ' + pending[pending.length - 1] : pending[0];
    document.getElementById('hold-note').innerHTML = `<p>Your results will appear once you choose how you redeem ${list}.</p>`;
    table.classList.add('no-spend'); // no results to show yet
    document.getElementById('opt-tbody').innerHTML = tableRows(heldRow) +
      `<tr class="total-row"><td>Total</td><td class="num">$${fmt0(moSpend)}</td><td colspan="3"></td></tr>`;
    return;
  }

  const rowsFor = (r, label, cls) => {
    // no grey brand lines; brands that earn more have their own rows
    if (!r.channels) return optRow(r, label, r.allocs, 'None owned', true, '', cls);
    // Travel: one row with the way of booking that gets the spend (shown next to the card), and the
    // other way as a grey note for comparison
    const used = r.channels.filter(ch => ch.recommended).flatMap(ch => ch.allocs);
    return optRow(r, label, used, 'None owned', true, otherWayNote(r, used), cls);
  };
  document.getElementById('opt-tbody').innerHTML = tableRows(rowsFor) +
  // Total row: monthly spend and dollar value only. Points from different cards don't add up.
  `<tr class="total-row">
    <td>Total</td>
    <td class="num">$${fmt0(moSpend)}</td>
    <td></td><td></td>
    <td class="num">$${fmt0(totalVal)}</td>
  </tr>`;
  // a card name that's the same as the row above is grey, so the rows where a different card
  // wins stand out
  let prevCard = null;
  document.querySelectorAll('#opt-tbody tr').forEach(tr => {
    if (!tr.querySelector('td.card-name .card-nm')) return;
    const key = [...tr.querySelectorAll('td.card-name .card-nm')].map(n => n.textContent).join('|');
    tr.classList.toggle('same-card', key === prevCard);
    prevCard = key;
  });

  // Fee coverage and the per-card summary
  renderFeeCoverage(rows);
  renderTryCards(); // redraws Find a new card too, which uses none of this tab's inputs
  // Card to use for each spend category is deleted, so it isn't drawn

  // Gap analysis: what adding each card would earn on top of the wallet (caps included) after its
  // annual fee, and the lines it would take over
  const scored = !nCards ? [] : CARDS.filter(c => !owned.has(c.name)).map(c => {
    const withCard = allocate([...walletCards, c], SPEND_LINES);
    const winCats = SPEND_LINES.filter(line => (withCard.get(line) || []).some(a => a.card === c && a.amount > 0)).map(line => line.label);
    return { card: c, uplift: allocValue(withCard) - totalVal - c.fee, winCats };
  }).filter(x => x.uplift > 1).sort((a,b) => b.uplift - a.uplift).slice(0,4);

  const gapEl = document.getElementById('gap-container');
  const hasSpend = SPEND_LINES.some(line => (spend[line.key] || 0) > 0);
  if (!nCards) {
    gapEl.innerHTML = `<div class="empty-gap"><p>Add cards to your wallet to see which cards would earn you more.</p></div>`;
  } else if (!hasSpend) {
    gapEl.innerHTML = `<div class="empty-gap"><p>Enter your monthly spend to see which cards would earn you more.</p></div>`;
  } else if (scored.length === 0) {
    gapEl.innerHTML = `<div class="empty-gap"><p>You already own the top cards for your current spend profile. Try adjusting your spend or removing a card.</p></div>`;
  } else {
    gapEl.innerHTML = `<div class="gap-grid">${scored.map((s,i) => `
      <div class="gap-card ${i===0?'top':''}">
        <div class="gap-rank">${i===0?'Top pick':'#'+(i+1)}</div>
        <div class="gap-name">${s.card.name}</div>
        <div class="gap-note">${s.card.note}</div>
        <div class="gap-uplift">+$${fmt0(s.uplift)}</div>
        <div class="gap-uplift-label">est. annual uplift, ${s.card.fee ? `after its $${s.card.fee} fee` : 'no annual fee'}</div>
        <div class="gap-cats">${s.winCats.map(c=>`<span class="gap-cat-pill">${c}</span>`).join('')}</div>
      </div>`).join('')}</div>`;
  }
}

// What a wallet card is used for in the Optimizer's split: each line it gets spend on, with the
// travel site when booked through one and the monthly share when a cap splits the line.
function cardUses(rows, c) {
  const uses = rows.flatMap(r => {
    const mine = r.allocs.filter(a => a.card === c && a.amount > 0);
    if (!mine.length) return [];
    const amount = mine.reduce((sum, a) => sum + a.amount, 0);
    return [{
      label: r.line.label,
      site: mine.some(a => a.channel === 'portal') ? c.portalLabel : null,
      partial: amount < r.ann - 0.5 ? amount / 12 : null,
      pts: mine.reduce((sum, a) => sum + a.pts, 0)
    }];
  });
  return { uses, pts: uses.reduce((sum, u) => sum + u.pts, 0) };
}

// ─────────────────────────────────────────────────────────────
// CARD BENEFITS (statement credits)
// ─────────────────────────────────────────────────────────────
// A card's dollar benefits, from its `credits` list in the data: { name, yearly } each, with
// yearly the most it's worth a year (Global Entry every 4 years = $30). `text` is the key for
// what the user says they'll redeem (creditUse). `perks` stays the full descriptive list.
function cardCredits(card) {
  // `text` is the key for saved amounts (the name as in the data); `name` is shown, with a capital first letter
  return (card.credits || []).filter(cr => cr.yearly > 0).map(cr => ({ text: cr.name, name: cr.name.charAt(0).toUpperCase() + cr.name.slice(1), amount: cr.yearly }));
}
// Before 2026-11-06 credits were read from the perks text, and redeemed amounts were saved under
// the perk's full text ("$300 annual travel credit"). This gives the name it has now
// ("annual travel credit"), so those saved amounts carry over.
function creditName(text) {
  return text.replace(/^(?:Up to )?\$[\d,]+(?:\/yr)?\s+/, '').replace(/\+ \$[\d,]+\s+/g, '+ ');
}

// What the user expects to use of each credit a year: { cardName: { creditText: dollars } }
let creditUse = {};
// Find a new card keeps its own benefit amounts, so a card picked there starts empty even if the
// same card has amounts on Points Optimizer
let tryCreditUse = {};
const benefitStore = cardEl => cardEl.closest('#util-cards-container') ? tryCreditUse : creditUse;
const openBenefits = new Set(); // cards whose benefits list is open in "Net value per card"

// ── Sign-up bonus ──────────────────────────────────────
// What the user types for each card's sign-up bonus: { cardName: { pts, dollars } }. Points are
// valued at the card's own ¢/pt (the redemption choice); dollars cover cash bonuses, statement
// credits, gift cards, and the user's own value for free nights or companion fares.
// It's a one-time amount, so it isn't in the yearly net value. Once any card has one, every strip
// (and the total bar) shows two more columns: "+ Sign-up bonus" and "= First year".
let signupBonus = {};
const openBonus = new Set(); // cards whose bonus box is open
function bonusValue(c, tab = 'opt') {
  const b = signupBonus[c.name] || {};
  return (b.pts || 0) * cardCpp(c, tab).cpp + (b.dollars || 0);
}
const anyBonus = () => CARDS.some(c => owned.has(c.name) && bonusValue(c) > 0);
const isCashCard = c => c.currency === 'cash' && cardProgram(c).program === c.program;

// The card's current public offer (`welcomeOffer` in the card data), at the top of the bonus box.
// "Use this" fills in its points (`pts`) and cash (`dollars`). There's no "Use this" when the offer
// varies by person (`upTo`) or has no points or cash to fill in (e.g. free night awards). Free nights,
// companion fares and other extras are in the text for the user to value. A card with no offer in the
// data shows none. Where the offer came from and when it was checked are in the page footer, not here.
function offerHTML(c) {
  const o = c.welcomeOffer;
  if (!o) return '';
  // an offer that varies by person gets "Use this" too: it fills in the highest amount
  const canUse = o.upTo ? (findUpToPts(c) || findOfferCash(c)) > 0 : (o.pts || o.dollars);
  const note = o.upTo ? 'The amount varies by person. Use this fills in the highest; change it if your offer is lower.'
    : !canUse ? 'Enter what it\'s worth to you below.' : '';
  // no "Current offer" label; the bonus itself is the heading ("75,000 points") and what you
  // have to do for it is the line under it ("After you spend $5,000 in the first 3 months.")
  // (no-spend offers have no "after": "$50 Amazon gift card" / "On approval. No spend needed.")
  let cut = o.text.search(/ after /i);
  if (cut < 0) cut = o.text.search(/ (on approval|for signing up)/i);
  const bonus = cut > 0 ? o.text.slice(0, cut).replace(/[,.]$/, '') : o.text;
  const terms = cut > 0 ? o.text.slice(cut + 1).replace(/^[a-z]/, ch => ch.toUpperCase()) : '';
  return `<div class="fee-offer">
    <div class="fee-offer-bonus">${bonus}</div>
    ${terms ? `<p class="fee-offer-text">${terms}</p>` : ''}
    ${note ? `<p class="fee-offer-note">${note}</p>` : ''}
    ${canUse ? '<div class="fee-offer-actions"><button type="button" class="fee-offer-use">Use this</button></div>' : ''}
  </div>`;
}

// The wallet's net value a year: points value of all spend + benefits the user will redeem − annual
// fees. Shown in the summary banner and the total bar under "Net value per card", so they always match.
let summaryState = { nCards: 0, hasSpend: false, needsRedeem: false, hasResults: false, totalVal: 0 };
// walletTotals() also gives each part, for the total bar's columns.
function walletTotals() {
  const walletCards = CARDS.filter(c => owned.has(c.name));
  const points = summaryState.totalVal; // same as the Value total in Points earned per category
  const benefits = walletCards.reduce((sum, c) => sum + Object.values(creditUse[c.name] || {}).reduce((a, v) => a + v, 0), 0);
  const worth = walletCards.reduce((sum, c) => sum + cardCredits(c).reduce((a, cr) => a + cr.amount, 0), 0);
  const fees = walletCards.reduce((sum, c) => sum + c.fee, 0);
  const bonus = walletCards.reduce((sum, c) => sum + bonusValue(c), 0); // one-time, so not in net
  return { points, benefits, worth, fees, bonus, net: points + benefits - fees };
}
function walletNet() { return walletTotals().net; }
// Banner headline. Dollars, not points: points from different cards are worth different amounts, so
// they don't add up. (The amount is after annual fees; the banner doesn't say so.) Until there's
// something to show, it names every input still missing: monthly spend, cards and/or how points
// are redeemed, e.g. "Add your monthly spend and choose how you redeem your points to see what you
// can earn." (How you redeem only comes up once there are cards with points.)
function renderSummaryTitle(force = false) {
  renderSteps(); // the banner is gone; each step's status takes its place
  if (!force && document.getElementById('tab-optimizer').classList.contains('held')) return;
  const { nCards, hasSpend, needsRedeem, hasResults } = summaryState;
  const el = document.getElementById('summary-title');
  const note = document.getElementById('summary-note');
  if (!hasResults) {
    const add = [!hasSpend && 'monthly spend', !nCards && 'cards'].filter(Boolean);
    const parts = [add.length && `add your ${add.join(' and ')}`, needsRedeem && 'choose how you redeem your points'].filter(Boolean);
    const sentence = parts.join(' and ');
    el.textContent = sentence.charAt(0).toUpperCase() + sentence.slice(1) + ' to see what you can earn.';
    note.hidden = true;
    return;
  }
  const net = walletNet();
  el.innerHTML = net >= 0 ? `You can earn <em>$${fmt0(net)} a year</em> with your cards.`
    : `Your cards cost <em class="loss">$${fmt0(-net)} a year</em> more in annual fees than they earn.`;
  // Second line while a wallet card's benefits haven't been entered, so the amount above leaves them out
  const missing = cardsMissingBenefits();
  const withBenefits = CARDS.filter(c => owned.has(c.name) && cardCredits(c).length);
  note.hidden = !missing.length;
  document.getElementById('summary-note-text').textContent = missing.length === withBenefits.length
    ? 'Doesn\'t include your card benefits yet.' : 'Some card benefits aren\'t included yet.';
}

// Wallet cards that have benefits, with nothing entered yet for any of them
function cardsMissingBenefits() {
  return CARDS.filter(c => owned.has(c.name) && cardCredits(c).length && !Object.values(creditUse[c.name] || {}).some(v => v > 0));
}
// "Enter benefits ↓": open Net $ value per card and the first card's benefits list that needs filling
// in, scroll so the section's heading sits just below the sticky banner (its note and the two hint
// lines stay in view), and put the cursor in the card's first box
document.getElementById('summary-note-link').addEventListener('click', () => {
  const card = cardsMissingBenefits()[0];
  if (!card) return;
  const grid = document.getElementById('fee-grid');
  const section = grid.closest('details');
  section.open = true;
  const cardEl = [...grid.querySelectorAll('.fee-card')].find(el => el.dataset.card === card.name);
  if (!cardEl) return;
  if (!cardEl.classList.contains('open')) cardEl.querySelector('.fee-ben-toggle')?.click();
  // Cursor first: focusing during a smooth scroll can cancel it
  cardEl.querySelector('.fee-credit-use input')?.focus({ preventScroll: true });
  const bannerHeight = document.querySelector('.summary-wrap').offsetHeight; // stuck at the top once scrolled
  window.scrollTo({ top: window.scrollY + section.getBoundingClientRect().top - bannerHeight - 12, behavior: 'smooth' });
});

// Fee coverage when the wallet is used the way the Optimizer recommends: each card earns only on
// the spend the Optimizer sends to it (travel booked the recommended way, splits at caps), plus the
// card's credits the user says they'll use.
// also draws the Find a new card tab's strips: `opts` gives the container, the cards, each card's
// points a year, and whether to show the total bar, the hints and a Remove link.
function renderFeeCoverage(rows, opts = {}) {
  const el = opts.el || document.getElementById('fee-grid');
  const ownedCards = opts.cards || CARDS.filter(c => owned.has(c.name));
  const ptsOf = opts.ptsOf || (c => cardUses(rows, c).pts);
  const showTotal = !opts.cards;
  // the sign-up bonus is only on Find a new card; Points Optimizer is for cards you already have
  const withBonus = !!opts.cards;
  const tab = opts.cards ? 'util' : 'opt'; // Find a new card values points with its own redemption choice
  const syncBonus = () => el.classList.toggle('has-bonus', withBonus && ownedCards.some(c => bonusValue(c, tab) > 0));

  if (ownedCards.length === 0) {
    el.innerHTML = opts.empty || `<div class="empty-gap"><p>Add cards to your wallet to see the net value of your cards.</p></div>`;
    return;
  }

  const hint = (opts.hint || '') + (ownedCards.some(c => cardCredits(c).length)
    ? `<p class="fee-hint">Click <b>Enter benefits</b> on each card and type what you'll redeem a year, so its net value counts them.</p>` : '');
  el.innerHTML = hint + ownedCards.map(c => {
    const annualPts = ptsOf(c);
    const pointValue = cardCpp(c, tab).cpp;
    const earnedVal = annualPts * pointValue;
    const credits = cardCredits(c);
    const use = (opts.cards ? tryCreditUse : creditUse)[c.name] || {};
    const id = 'fee-' + c.name.replace(/[^a-zA-Z0-9]/g, '-');

    const worth = credits.reduce((sum, cr) => sum + cr.amount, 0);
    const open = openBenefits.has(c.name);
    // One strip per card, read left to right as a sum: points + benefits − fee = net value.
    // The benefits list opens under the strip.
    const b = signupBonus[c.name] || {};
    const num = v => v ? fmt0(v) : '';
    return `<div class="fee-card${open ? ' open' : ''}${openBonus.has(c.name) ? ' bonus-open' : ''}" data-card="${c.name}" data-earned="${earnedVal}">
      <div class="fee-strip">
        <div>
          <div class="fee-name">${cardDot(c)}${c.name}</div>
          ${withBonus ? `<button type="button" class="fee-bonus-link" aria-expanded="${openBonus.has(c.name)}" aria-controls="${id}-bonus"></button>` : ''}${
          opts.cards ? `<button type="button" class="fee-try-remove" data-card="${c.name}">Remove</button>` : ''}
        </div>
        <div class="fee-stat"><div class="fee-label">${fmt0(annualPts)} pts/yr @ ${fmtCpp(pointValue).replace('/pt', '')}</div><div class="fee-v">$${fmt0(earnedVal)}</div></div>
        <div class="fee-stat"><div class="fee-label">+ Benefits</div>${credits.length
          ? `<button class="fee-ben-toggle" type="button" aria-expanded="${open}" aria-controls="${id}-list"><span class="fee-ben-fill">Enter benefits</span><span class="fee-ben-sum"><b class="fee-ben-used"></b> of $${fmt0(worth)}</span><span class="chev" aria-hidden="true">▶</span></button>
             <div class="fee-ben-cap">Worth up to $${fmt0(worth)}</div>`
          : '<div class="fee-ben-none">None to track</div>'}</div>
        <div class="fee-stat"><div class="fee-label">− Annual fee</div><div class="fee-v">$${fmt0(c.fee)}</div></div>
        <div class="fee-net"><div class="fee-label">= Net value</div><span class="fee-net-pill"><span class="fee-net-val"></span></span></div>
        <div class="fee-stat fee-bonus-col"><div class="fee-label">+ Sign-up bonus</div><div class="fee-v fee-bonus-v"></div></div>
        <div class="fee-first fee-bonus-col"><div class="fee-label">= First year</div><span class="fee-first-pill"><span class="fee-first-val"></span></span></div>
      </div>
      <div class="fee-panels"><!-- the sign-up bonus box (left) and the benefits list (right), side by side when both are open -->
      ${!withBonus ? '' : `<div class="fee-bonus" id="${id}-bonus">
        <div class="fee-bonus-title">Sign-up bonus <span>One-time, so it's only added to your first year</span></div>
        ${offerHTML(c)}
        ${isCashCard(c) ? '' : `
        <div class="fee-bonus-row">
          <label for="${id}-bpts">Points or miles</label>
          <span class="fee-bonus-in"><input id="${id}-bpts" type="text" inputmode="numeric" autocomplete="off" data-field="pts" value="${num(b.pts)}"> pts</span>
          <span class="fee-bonus-worth" data-worth="pts"></span>
        </div>`}
        <div class="fee-bonus-row">
          <label for="${id}-bdol">Cash, credits or other value<small>A cash bonus, statement credit or gift card, or what a free night or companion fare is worth to you</small></label>
          <span class="fee-bonus-in">$<input id="${id}-bdol" type="text" inputmode="numeric" autocomplete="off" data-field="dollars" value="${num(b.dollars)}"></span>
          <span class="fee-bonus-worth"></span>
        </div>
        <div class="fee-bonus-row total"><span>Bonus value</span><span></span><b class="fee-bonus-total"></b></div>
      </div>`}
      ${credits.length ? `
      <div class="fee-credits" id="${id}-list">
        <div class="fee-credit head"><span>Benefit</span><span>Worth</span><span>Redeemed</span></div>
        ${credits.map((cr, i) => `
        <div class="fee-credit">
          <label for="${id}-cr${i}">${cr.name}</label>
          <span class="fee-credit-max">$${fmt0(cr.amount)}</span>
          <span class="fee-credit-use">$<input id="${id}-cr${i}" type="text" inputmode="decimal" autocomplete="off" value="${use[cr.text] ? fmt0(use[cr.text]) : ''}" data-max="${cr.amount}" data-credit="${cr.text}" aria-label="Dollars a year you'll redeem of ${cr.text}"></span>
        </div>`).join('')}
        <div class="fee-credit total"><span>Benefits value</span><span class="fee-credit-max">$${fmt0(worth)}</span><b class="fee-ben-total"></b></div>
      </div>` : ''}
      </div>
    </div>`;
  }).join('') + (!showTotal ? '' : `
    <div class="fee-total">
      <div class="fee-strip">
        <div class="fee-name">Total net value</div>
        <div class="fee-stat"><div class="fee-label">Points value</div><div class="fee-v fee-total-points"></div></div>
        <div class="fee-stat"><div class="fee-label">+ Benefits</div><div class="fee-v fee-total-ben"></div></div>
        <div class="fee-stat"><div class="fee-label">− Annual fees</div><div class="fee-v fee-total-fees"></div></div>
        <div class="fee-net"><div class="fee-label">= Net value</div><span class="fee-net-pill"><span class="fee-net-val"></span></span></div>
        <div class="fee-stat fee-bonus-col"><div class="fee-label">+ Sign-up bonuses</div><div class="fee-v fee-total-bonus"></div></div>
        <div class="fee-first fee-bonus-col"><div class="fee-label">= First year</div><span class="fee-first-pill"><span class="fee-first-val"></span></span></div>
      </div>
    </div>`);
  updateFeeTotal();
  syncBonus();
  el.querySelectorAll('.fee-try-remove').forEach(btn => btn.addEventListener('click', () => {
    cardsUnderReview.delete(btn.dataset.card);
    forgetUnusedChoices();
    renderUtilCards();
    saveInputs();
  }));

  el.querySelectorAll('.fee-card').forEach(cardEl => {
    const name = cardEl.dataset.card;
    // Open or close the benefits list; remembered while the page is open, since the strips are
    // redrawn whenever spend changes
    cardEl.querySelector('.fee-ben-toggle')?.addEventListener('click', function() {
      const open = cardEl.classList.toggle('open');
      this.setAttribute('aria-expanded', open);
      open ? openBenefits.add(name) : openBenefits.delete(name);
    });
    // Typed dollar amounts ("$1,200" or "60" both work), capped at what the benefit is worth
    cardEl.querySelectorAll('.fee-credit-use input').forEach(input => {
      input.addEventListener('input', function() {
        const dollars = parseFloat(this.value.replace(/[$,\s]/g, '')) || 0;
        const store = benefitStore(cardEl);
        (store[name] = store[name] || {})[this.dataset.credit] = Math.min(+this.dataset.max, Math.max(0, dollars));
        if (store === tryCreditUse) saveInputs();
        updateFeeCard(cardEl);
        updateFeeTotal();
        renderSummaryTitle();
      });
      input.addEventListener('blur', function() { const v = benefitStore(cardEl)[name]?.[this.dataset.credit]; this.value = v ? fmt0(v) : ''; });
    });
    // Open or close the sign-up bonus box; typed points and dollars update the strip in place
    cardEl.querySelector('.fee-bonus-link')?.addEventListener('click', function() {
      const isOpen = cardEl.classList.toggle('bonus-open');
      this.setAttribute('aria-expanded', isOpen);
      this.textContent = (isOpen ? '− ' : '+ ') + 'Sign-up bonus';
      isOpen ? openBonus.add(name) : openBonus.delete(name);
      if (isOpen) cardEl.querySelector('.fee-bonus input').focus();
    });
    // "Use this" fills in the current offer; the boxes can still be changed
    cardEl.querySelector('.fee-offer-use')?.addEventListener('click', () => {
      signupBonus[name] = findOfferSplit(CARDS.find(x => x.name === name)); // also fills "as high as" offers
      findSumDollars(name);
      cardEl.querySelectorAll('.fee-bonus input').forEach(i => { const v = signupBonus[name][i.dataset.field]; i.value = v ? fmt0(v) : ''; });
      updateFeeCard(cardEl);
      updateFeeTotal();
      syncBonus();
    });
    cardEl.querySelectorAll('.fee-bonus input').forEach(input => {
      input.addEventListener('input', function() {
        (signupBonus[name] = signupBonus[name] || {})[this.dataset.field] = parseInt(this.value.replace(/[^0-9]/g, '')) || 0;
        updateFeeCard(cardEl);
        updateFeeTotal();
        syncBonus();
      });
      input.addEventListener('blur', function() { const v = signupBonus[name]?.[this.dataset.field]; this.value = v ? fmt0(v) : ''; });
    });
    updateFeeCard(cardEl);
  });
}

// The total bar under the strips: each column summed over the wallet, and the wallet's net value
// (the same amount as the summary banner)
function updateFeeTotal() {
  const el = document.querySelector('#fee-grid .fee-total');
  if (!el) return;
  const t = walletTotals();
  el.querySelector('.fee-total-points').textContent = `$${fmt0(t.points)}`;
  el.querySelector('.fee-total-ben').innerHTML = `$${fmt0(t.benefits)}${t.worth ? ` <span class="fee-total-of">of $${fmt0(t.worth)}</span>` : ''}`;
  el.querySelector('.fee-total-fees').textContent = `$${fmt0(t.fees)}`;
  el.querySelector('.fee-net-val').textContent = `${t.net >= 0 ? '+' : '−'}$${fmt0(Math.abs(t.net))}`;
  el.classList.toggle('short', t.net < 0);
  // The bonus columns appear on every strip once any card has a bonus
  const first = t.net + t.bonus;
  el.querySelector('.fee-total-bonus').textContent = `$${fmt0(t.bonus)}`;
  el.querySelector('.fee-first-val').textContent = `${first >= 0 ? '+' : '−'}$${fmt0(Math.abs(first))}`;
  el.classList.toggle('first-short', first < 0);
  document.getElementById('fee-grid').classList.remove('has-bonus'); // no sign-up bonus on Points Optimizer
}

// Totals for one fee coverage card (points value + benefits used − fee), updated in place as the
// user types, so the inputs keep focus.
function updateFeeCard(cardEl) {
  const c = CARDS.find(x => x.name === cardEl.dataset.card);
  const benefits = Object.values(benefitStore(cardEl)[c.name] || {}).reduce((sum, v) => sum + v, 0);
  const net = +cardEl.dataset.earned + benefits - c.fee;
  const usedEl = cardEl.querySelector('.fee-ben-used');
  if (usedEl) usedEl.textContent = `$${fmt0(benefits)}`;
  const benTotal = cardEl.querySelector('.fee-ben-total'); // the "Benefits value" row: what you'll redeem a year
  if (benTotal) benTotal.textContent = `$${fmt0(benefits)}`;
  // Until something is entered, the benefits button asks to be filled in
  cardEl.classList.toggle('ben-empty', !!usedEl && benefits === 0);
  // The style says whether the fee is covered. A card with no fee looks like one whose fee is covered.
  const cls = net >= 0 ? 'covered' : 'short';
  cardEl.classList.remove('covered', 'short');
  cardEl.classList.add(cls);
  cardEl.querySelector('.fee-net-val').textContent = `${net >= 0 ? '+' : '−'}$${fmt0(Math.abs(net))}`;
  // Sign-up bonus columns, link and box
  const tab = cardEl.closest('#util-cards-container') ? 'util' : 'opt';
  const bonus = bonusValue(c, tab), first = net + bonus, b = signupBonus[c.name] || {};
  cardEl.querySelector('.fee-bonus-v').textContent = bonus ? `$${fmt0(bonus)}` : '—';
  cardEl.querySelector('.fee-first-val').textContent = `${first >= 0 ? '+' : '−'}$${fmt0(Math.abs(first))}`;
  cardEl.classList.toggle('first-short', first < 0);
  const bonusLink = cardEl.querySelector('.fee-bonus-link');
  if (bonusLink) bonusLink.textContent = (cardEl.classList.contains('bonus-open') ? '− ' : '+ ') + 'Sign-up bonus'; // − while its box is open
  const ptsWorth = cardEl.querySelector('[data-worth="pts"]');
  if (ptsWorth) ptsWorth.textContent = `× ${+(cardCpp(c, tab).cpp * 100).toFixed(2)}¢ = $${fmt0((b.pts || 0) * cardCpp(c, tab).cpp)}`;
  const bonusTotal = cardEl.querySelector('.fee-bonus-total');
  if (bonusTotal) bonusTotal.textContent = `$${fmt0(bonus)}`;
}

// Closing the "Net value per card" section closes every card's sign-up bonus box and benefits list,
// so they're closed when it's opened again
document.getElementById('fee-grid').closest('details')?.addEventListener('toggle', function() { // not collapsible now
  if (this.open) return;
  openBenefits.clear(); openBonus.clear();
  this.querySelectorAll('.fee-card').forEach(card => {
    card.classList.remove('open', 'bonus-open');
    card.querySelector('.fee-ben-toggle')?.setAttribute('aria-expanded', 'false');
    const link = card.querySelector('.fee-bonus-link');
    if (link) { link.setAttribute('aria-expanded', 'false'); link.textContent = '+ Sign-up bonus'; }
  });
});

// "Which card to use": one line per wallet card listing the spend it should get (travel says which
// way to book), in the order the cards were added.
function renderCardGuide(rows) {
  const el = document.getElementById('card-guide');
  const ownedCards = [...owned].map(name => CARDS.find(c => c.name === name)).filter(Boolean);
  if (!ownedCards.length) {
    el.innerHTML = `<div class="empty-gap"><p>Add cards to your wallet to see what to use each one for.</p></div>`;
    return;
  }
  el.innerHTML = ownedCards.map(c => {
    const { uses: used, pts } = cardUses(rows, c);
    const uses = used.map(u => `<span class="guide-use">${u.label.replace(/ — /, ': ')}${u.site ? ` <em>via ${u.site}</em>` : ''}${u.partial ? ` <span class="guide-part">$${fmt0(u.partial)}/mo</span>` : ''}</span>`);
    return `<div class="guide-row${used.length ? '' : ' unused'}">
      <div class="guide-card">${cardDot(c)}<span>${c.name}</span></div>
      <div class="guide-uses">${uses.length ? uses.join('') : '<span class="guide-none">Not needed for your current spend</span>'}</div>
    </div>`; // no pts/yr column
  }).join('');
}

function fmt0(n) { return Math.round(n).toLocaleString(); }

// How you redeem points: the menus always open below (see stackwise.css). If there isn't room for the
// whole list under a menu, scroll the page up just enough first, so the list never opens squeezed.
document.addEventListener('pointerdown', e => {
  const sel = e.target.closest('.redeem-item select');
  if (!sel) return;
  const needed = sel.options.length * 36 + 30; // list height plus its gap and padding
  const room = innerHeight - sel.getBoundingClientRect().bottom;
  if (room < needed) window.scrollBy({ top: needed - room + 12, behavior: 'instant' });
}, true);

// ─────────────────────────────────────────────────────────────
// TABS
// ─────────────────────────────────────────────────────────────
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => { b.classList.remove('active'); b.removeAttribute('aria-current'); });
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    btn.setAttribute('aria-current', 'page');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
    // The wallet and monthly spend panels only feed the Optimizer, so hide them on other tabs
    document.querySelector('.main').classList.toggle('tab-utilization', btn.dataset.tab === 'utilization');
    document.querySelector('.summary-wrap').hidden = btn.dataset.tab === 'utilization'; // its totals are the Optimizer's
    document.getElementById('guide-optimizer').hidden = btn.dataset.tab === 'utilization'; // its steps are the Optimizer's
    document.getElementById('guide-find').hidden = btn.dataset.tab !== 'utilization';      // Find a new card's own banner
    if (btn.dataset.tab === 'utilization') document.querySelector('.main').style.paddingTop = '24px';
    else document.querySelector('.main').style.paddingTop = '';
    if (btn.dataset.tab === 'utilization') renderUtilCards();
    else renderRedeemList(); // each tab lists its own cards' currencies
  });
});

// ─────────────────────────────────────────────────────────────
// CARD UTILIZATION TAB
// ─────────────────────────────────────────────────────────────
let cardsUnderReview = new Set(); // card names picked on Find a new card, in the order picked
const TRY_MAX = 3; // cards that can be compared at once

// "Find a new card" — up to three cards the user doesn't have yet, compared on the same spend. They enter
// what they expect to spend a year (tryTotal); it's split by category (see tryMix) and each card earns
// its own rates on it (caps included), valued with Find a new card's own redemption choices. Below: one
// strip per card like Net $ value per card (points + benefits − annual fee = net value, then sign-up
// bonus and first year), with the highest net value marked once two or more cards are compared.
function renderUtilCards() {
  renderTryCards();
}
// The rows of "See how this was split", in the same order and nesting as Points Optimizer: the eight
// categories, plus a row wherever any compared card earns more than its base rate (e.g. Delta
// flights, Rideshare & transit). Every compared card is valued on the same rows and amounts.
function tryLines(cards) {
  const OTHER = { key: 'Other', cat: 'Other' };
  const brands = new Set();
  buildSpendLines(cards, new Set()).filter(l => !l.merchant).forEach(line =>
    merchantLines(brandPath(line), line, cards).forEach(ml => { if (cards.some(c => lineRate(c, ml) > lineRate(c, line))) brands.add(ml.merchant); }));
  const all = buildSpendLines(cards, brands);
  const shownFold = l => cards.some(c => lineRate(c, l) > lineRate(c, OTHER));
  const brandsOf = key => all.filter(l => l.merchant && !mockIsCruise(l) && parentKey(l) === key);
  return [
    ...all.filter(l => !l.merchant && !MOCK_FOLD.includes(l.key) && l.key !== 'Other')
      .flatMap(p => [{ line: p }, ...brandsOf(p.key).map(line => ({ line, sub: true }))]),
    ...all.filter(l => l.key === 'Other').map(line => ({ line })),
    ...MOCK_FOLD.flatMap(k => [...all.filter(l => l.key === k && shownFold(l)), ...brandsOf(k)].map(line => ({ line, sub: true }))),
    ...all.filter(mockIsCruise).map(line => ({ line, sub: true }))
  ];
}
// the user enters one number, their expected annual spend (tryTotal), the same for every card.
// It's split across categories by a spending mix, then each part earns the card's rate (caps included).
// The mix is the user's own amounts once they set them in "See it split by category"; until then a
// typical U.S. household's (never Points Optimizer's spend: the two tabs are independent): BLS Consumer Expenditure Survey 2025 (released Oct 29, 2026),
//   average yearly spend per household on what's usually paid by card: food away from home $4,142,
//   food at home $6,491, gasoline and other fuels $2,503, public and other transportation $1,199
//   (mostly airfare), other lodging $1,366, and the rest ($15,210: apparel, furnishings, personal care,
//   housekeeping supplies, utilities, entertainment). Car rentals and streaming aren't broken out
//   by BLS, so they sit in Other.
const TYPICAL_MIX = { Dining: 4142, Sub_Grocery_Supermarkets: 6491, Gas: 2503, TravelFlights: 1199, TravelHotels: 1366, Other: 15210 };
let trySplitOpen = false; // "See how this was split" is open
// The user's own amounts a year per row, once they type one in "See how this was split":
// { key: dollars }. null means the spend is split by a mix (see tryMix). Typing a new annual total
// scales these amounts; "Reset" goes back to the mix.
let tryCatSpend = null;
let tryLast = null; // the last results drawn, so a typed category amount can start from the split shown
// Any spend line by its key, including brand rows no wallet or compared card has right now
let allLinesCache = null;
function lineByKey(key) {
  if (!allLinesCache) allLinesCache = buildSpendLines(CARDS, new Set(CARDS.flatMap(c => (c.merchantRates || []).map(m => m.merchant))));
  return SPEND_LINES.find(l => l.key === key) || allLinesCache.find(l => l.key === key);
}
// Dollars a year for each row: { key: dollars }, and where the split came from ('custom'
// or 'typical'; `fallback` is what Reset goes back to)
function tryMix(rows) {
  const keys = new Set(rows.map(r => r.line.key));
  // An amount for a row the compared cards don't have counts in the row it belongs to: a brand in
  // its category (Instacart → Supermarkets), anything left over in Other
  const home = key => {
    for (let k = key, guard = 0; k && guard < 5; guard++) {
      if (keys.has(k)) return k;
      const line = lineByKey(k);
      k = line && line.merchant && !mockIsCruise(line) ? parentKey(line) : null;
    }
    return 'Other';
  };
  const gather = (store, ok = () => true) => {
    const out = {};
    Object.entries(store).forEach(([k, v]) => { if (v > 0 && ok(k)) out[home(k)] = (out[home(k)] || 0) + v; });
    return out;
  };
  // Find a new card never uses Points Optimizer's spend: the split is a typical household's until the
  // user sets their own amounts in "See it split by category"
  const fallback = 'typical';
  if (tryCatSpend) return { source: 'custom', fallback, amounts: tryTotal ? gather(tryCatSpend) : {} };
  const base = gather(TYPICAL_MIX);
  const sum = Object.values(base).reduce((a, v) => a + v, 0);
  return { source: fallback, fallback, amounts: Object.fromEntries(Object.entries(base).map(([k, v]) => [k, tryTotal * v / sum])) };
}
// Each row's amount and share, and for each card its rate, points and value per row and in total,
// through the same allocation as the Optimizer (caps included)
function tryResults(cards) {
  const rows = tryLines(cards);
  const mix = tryMix(rows);
  rows.forEach(r => { r.annual = mix.amounts[r.line.key] || 0; r.by = {}; });
  const total = rows.reduce((sum, r) => sum + r.annual, 0);
  rows.forEach(r => { r.share = total ? r.annual / total : 0; });
  const monthly = Object.fromEntries(rows.map(r => [r.line.key, r.annual / 12]));
  const lines = rows.map(r => r.line);
  const byCard = new Map(cards.map(card => {
    const allocs = allocate([card], lines, monthly, 'util');
    let pts = 0, value = 0;
    rows.forEach(r => {
      const a = allocs.get(r.line) || [];
      const x = { rates: a.length ? a.map(y => y.rate) : [lineRate(card, r.line)], pts: a.reduce((s, y) => s + y.pts, 0), value: a.reduce((s, y) => s + y.value, 0) };
      r.by[card.name] = x; pts += x.pts; value += x.value;
    });
    return [card.name, { pts, value }];
  }));
  return { rows, total, source: mix.source, fallback: mix.fallback, byCard };
}
// The picker reads "+ Add a card"; it's hidden once TRY_MAX cards are picked. It sits in the results table's "Cards to compare" row; each picked
// card's column head has a Remove button.
function showTryPicks(cards) {
  const picker = document.getElementById('util-picker');
  if (!picker) return;
  picker.hidden = cards.length >= TRY_MAX;
  picker.querySelector('input').placeholder = '+ Add a card'; // the table's label column is narrow
}
// The picker is built once (its typing and list are wired to it), so redrawing the table moves the
// same element into the new "Cards to compare" cell rather than making a new one.
function placeTryPicker(el) {
  const picker = document.getElementById('util-picker'), slot = el.querySelector('.try-picker-slot');
  if (picker && slot) slot.appendChild(picker);
}
function parkTryPicker() {
  const picker = document.getElementById('util-picker'), home = document.getElementById('try-picker-home');
  if (picker && home && picker.parentElement !== home) home.appendChild(picker);
}
// ── Results: one column per card ──────────────────────────────────────────────
// Rows (under Cards to compare): Annual fee · Sign-up bonus · Benefits redeemed · How you redeem points ·
// Points earned per year, the earn rate by category, then Annual value · First year value. Benefits and the sign-up bonus
// start open, so their boxes can be filled in for every card side by side.
// Net value a year = points value + benefits you'll use − annual fee; the sign-up bonus is one-time,
// so it isn't added into net value; First year value = net value + sign-up bonus. Typing updates the numbers in place (the cursor stays).
// A card whose points can't be valued yet (no way to redeem chosen) shows its points and "—".
// Which sign-up bonus boxes apply to a card: { pts, dollars }. A box someone already filled in is
// always shown, so a typed amount is never hidden.
//  - Cash back cards (and co-brand cards whose rewards are cash, e.g. Prime Visa) have no points box.
//  - With a known offer: points if it gives points (pts); cash / other value if it gives cash or
//    credits (dollars), or mentions something with a dollar value of its own: a free night,
//    companion fare, certificate, or a $ amount that isn't the spend needed (e.g. Delta Gold's
//    "$250 statement credit", Hilton's "Free Night Reward"). Amounts in brackets just restate the
//    points ("30,000 points ($300 in onboard credit)"), so they don't count.
//  - An offer that varies by person ("As high as…") or no offer: points unless it's a cash back
//    card; cash / other value for cash back cards and anything the offer text mentions as above
//    (with no offer, both for points cards).
function bonusFields(c) {
  const cashBack = c.currency === 'cash' || (c.currency === 'cobrand' && CASH_LIKE_PROGRAMS.includes(c.program));
  const o = c.welcomeOffer;
  if (!o) return { pts: !cashBack, dollars: true };
  const text = (o.text || '').replace(/\([^)]*\)/g, '').replace(/(spend|after|on up to|up to)\s+\$[\d,]+/gi, '');
  const extras = /\$\d|free night|companion|certificate/i.test(text);
  if (o.upTo) return { pts: !cashBack, dollars: cashBack || extras };
  return { pts: !cashBack && o.pts > 0, dollars: o.dollars > 0 || extras };
}
// the sign-up bonus split by kind of reward, so each gets its own box in Find a new card:
// pts (points or miles), cash (cash bonus or statement credit), nights (free nights), companion
// (companion fare), other (gift cards, travel credits, flight certificates). `dollars`, which the
// totals use, is the sum of the four dollar kinds.
const BONUS_DOLLAR_KINDS = ['cash', 'nights', 'companion', 'other'];
// Which kinds are in the card's offer (a card with no offer: points, and cash)
function findBonusKinds(c) {
  const fits = bonusFields(c), o = c.welcomeOffer;
  const cashCard = c.currency === 'cash' || (c.currency === 'cobrand' && CASH_LIKE_PROGRAMS.includes(c.program));
  if (!o) return { pts: fits.pts, cash: true };
  const t = o.text || '';
  const cashAmt = findOfferCash(c), otherReward = BONUS_OTHER_RX.test(t);
  return {
    pts: fits.pts,
    cash: /cash back|statement credit/i.test(t) || (cashCard && !otherReward),
    nights: /free night/i.test(t),
    companion: /companion/i.test(t),
    other: otherReward || (o.dollars || 0) > cashAmt,
  };
}
// rewards that aren't cash, free nights or companion fares: gift cards, store credit, a free
// membership, travel credits, flight certificates
const BONUS_OTHER_RX = /gift card|certificate|dashpass|instacart credit|for hotels/i;
// The offer's cash bonus or statement credit in dollars ("$200 statement credit", "$250 cash back";
// a cash back card's whole dollar bonus, e.g. "60,000 points ($600)")
function findOfferCash(c) {
  const o = c.welcomeOffer || {}, t = o.text || '';
  const cashCard = c.currency === 'cash' || (c.currency === 'cobrand' && CASH_LIKE_PROGRAMS.includes(c.program));
  const found = [...t.matchAll(/\$([\d,]+) (?:cash back|statement credit)/gi)].reduce((a, m) => a + parseInt(m[1].replace(/,/g, '')), 0);
  return cashCard && !found && !BONUS_OTHER_RX.test(t) ? (o.dollars || 0) : found;
}
// "Use this": the offer's amounts, by kind (free nights and companion fares have no amount to fill in)
function findOfferSplit(c) {
  const o = c.welcomeOffer, cash = findOfferCash(c);
  return { pts: o.pts || findUpToPts(c), cash, other: Math.max(0, (o.dollars || 0) - cash) };
}
// An offer that varies by person ("As high as 100,000 points", "As high as 80,000 Delta miles and a
// $250 statement credit"): the highest points it names, which "Use this" fills in
function findUpToPts(c) {
  const o = c.welcomeOffer || {};
  if (!o.upTo) return 0;
  const m = (o.text || '').match(/as high as ([\d,]+)\s+(?:[A-Z][\w&-]*\s+)*(?:points|miles)/i);
  return m ? parseInt(m[1].replace(/,/g, '')) : 0;
}
// The card's bonus by kind; an amount saved before the split (one `dollars` box) goes in its first dollar box
function findBonusSplit(c) {
  const b = signupBonus[c.name] || {};
  if (b.dollars && !BONUS_DOLLAR_KINDS.some(k => b[k])) {
    const kinds = findBonusKinds(c), first = BONUS_DOLLAR_KINDS.find(k => kinds[k]) || 'cash';
    b[first] = b.dollars;
    signupBonus[c.name] = b;
  }
  return b;
}
function findSumDollars(name) {
  const b = signupBonus[name];
  if (b) b.dollars = BONUS_DOLLAR_KINDS.reduce((a, k) => a + (b[k] || 0), 0);
}
let tryResultsState = null; // { cards, ptsOf, pendingOf } of the table on screen
const tryCollapsed = new Set(); // closed rows of the results: 'bonus', 'ben' (both open to start)
// `earnsOf(card)` gives the card's earn rate per category, as in the split table's Earns column:
// [{ label, sub, text }] ("Dining", "3X @ 4.2%"), listed under its points.
// `spend` is { box, split }: the Expected annual spend box (with "See how this was split") for the
// Points earned label, and the split (a section of its own, under the results table; empty when closed).
// the card's name without its bank in front ("Chase Sapphire Preferred" → "Sapphire Preferred"),
// since the bank is shown above it
const findShortName = c => {
  for (const p of [ISSUER_NAMES[c.issuer], c.issuer]) if (p && c.name.startsWith(p + ' ')) return c.name.slice(p.length + 1);
  return c.name;
};
// the results table's columns are as wide as the comparison table's, so each value sits under its card
function findSyncVerdictCols() {
  const box = document.getElementById('util-cards-container');
  const main = box && box.querySelector('.try-results'), vt = box && box.querySelector('.try-verdict-table');
  if (!main || !vt) return;
  const ths = main.querySelectorAll('thead th'), cols = vt.querySelectorAll('col');
  ths.forEach((th, i) => { if (cols[i]) cols[i].style.width = th.getBoundingClientRect().width + 'px'; });
  vt.style.width = main.getBoundingClientRect().width + 'px';
}
window.addEventListener('resize', findSyncVerdictCols);
// the sign-up offers in every column made as tall as the tallest, so the first box under
// them (Points or miles, or Cash bonus) starts at the same height everywhere
function findEqualizeOffers() {
  const offers = [...document.querySelectorAll('#util-cards-container tr.try-row-bonus .fee-offer')];
  offers.forEach(o => { o.style.minHeight = ''; });
  const tallest = Math.max(0, ...offers.map(o => o.getBoundingClientRect().height));
  offers.forEach(o => { o.style.minHeight = `${tallest}px`; });
}
window.addEventListener('resize', findEqualizeOffers);
// one white rounded shape with a soft shadow behind the table body (from
// Sign-up bonus down), kept the same size as the body as rows open, close or wrap
const findPanelObserver = new ResizeObserver(() => findSizePanelBg());
function findSizePanelBg() {
  const main = document.querySelector('#util-cards-container .try-results');
  const panel = main && main.closest('.try-results-panel');
  if (!panel || !main.tBodies[0]) return;
  let bg = panel.querySelector(':scope > .soft-bg');
  if (!bg) { bg = document.createElement('div'); bg.className = 'soft-bg'; panel.prepend(bg); }
  const tb = main.tBodies[0].getBoundingClientRect(), p = panel.getBoundingClientRect();
  Object.assign(bg.style, { top: `${tb.top - p.top}px`, left: `${tb.left - p.left}px`, width: `${tb.width}px`, height: `${tb.height}px` });
}
// a compact bar of the compared cards that slides in at the top once the
// full-size cards have scrolled off, lined up with the table's columns
function findBuildMiniBar() {
  let bar = document.getElementById('find-mini');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'find-mini'; bar.className = 'find-mini';
    bar.innerHTML = '<div class="find-mini-grid"></div>';
    document.body.appendChild(bar);
  }
  const main = document.querySelector('#util-cards-container .try-results');
  const grid = bar.firstChild;
  findPickerHome(); // the picker may be in the bar: put it back before the bar is redrawn
  if (!main || !main.tHead) { grid.innerHTML = ''; findPlaceMiniBar(); return; }
  grid.innerHTML = [...main.tHead.querySelectorAll('th')].map(th => {
    if (th.classList.contains('try-pick-head')) return '<div class="mini-slot"><span class="mini-label">Cards to compare</span></div>';
    if (th.classList.contains('try-add-head')) return '<div class="mini-slot mini-add"></div>'; // the "+ Add a card" picker moves here while the bar shows
    const cc = th.querySelector('.find-cc');
    if (!cc) return '<div class="mini-slot"></div>';
    const color = [...cc.classList].find(k => /^find-cc-\d$/.test(k)) || '';
    const text = sel => (th.querySelector(sel) || {}).textContent || '';
    const value = text('.try-res-mini').replace(' to you', '');
    return `<div class="mini-slot"><div class="find-cc ${color}">
      <div class="mini-top"><span class="mini-bank">${text('.try-res-bank')}</span>${th.classList.contains('try-best') ? '<span class="mini-best">Best for you</span>' : ''}</div>
      <div class="mini-name">${text('.try-res-name')}</div>
      <div class="mini-bottom"><span class="mini-sub">${text('.try-res-fee b')} fee${value ? ` · ${value}` : ''}</span><button type="button" class="mini-remove" data-card="${th.dataset.card}">Remove</button></div>
    </div></div>`;
  }).join('');
  findPlaceMiniBar();
}
function findPlaceMiniBar() {
  const bar = document.getElementById('find-mini');
  const main = document.querySelector('#util-cards-container .try-results');
  if (!bar) return;
  if (!main || !main.tHead || !main.offsetParent) { bar.classList.remove('show'); findPickerHome(); return; }
  const ths = [...main.tHead.querySelectorAll('th')];
  const head = main.tHead.getBoundingClientRect(), table = main.getBoundingClientRect();
  // shown as soon as the full-size cards' bank names scroll off the top (or the row itself, with no cards)
  const bank = main.tHead.querySelector('.try-res-bank');
  const show = (bank ? bank.getBoundingClientRect().bottom : head.bottom) < 0 && table.bottom > 140;
  bar.classList.toggle('show', show);
  Object.assign(bar.firstChild.style, { marginLeft: `${ths[0].getBoundingClientRect().left}px`, gridTemplateColumns: ths.map(t => `${t.getBoundingClientRect().width}px`).join(' ') });
  // "+ Add a card": in the bar while it shows, back in the table when it doesn't
  const picker = document.getElementById('util-picker'), add = bar.querySelector('.mini-add');
  if (show && picker && add && !picker.hidden) { if (picker.parentElement !== add) add.appendChild(picker); }
  else findPickerHome();
}
// Puts the "+ Add a card" picker back in its slot in the table, if it's in the compact bar
function findPickerHome() {
  const picker = document.getElementById('util-picker'), bar = document.getElementById('find-mini');
  if (!picker || !bar || !bar.contains(picker)) return;
  const slot = document.querySelector('#util-cards-container .try-picker-slot') || document.getElementById('try-picker-home');
  if (slot) slot.appendChild(picker);
}
window.addEventListener('scroll', findPlaceMiniBar, { passive: true });
window.addEventListener('resize', findPlaceMiniBar);
document.addEventListener('click', e => {
  if (e.target.closest('.tab-btn')) setTimeout(findPlaceMiniBar);
  // Remove on a compact card does what the full-size card's Remove does
  const mini = e.target.closest('.mini-remove');
  if (mini) document.querySelector(`#util-cards-container .fee-try-remove[data-card="${CSS.escape(mini.dataset.card)}"]`)?.click();
});
// in each earn-rate row, mark the card(s) with the highest rate, so only
// those show in black
function findMarkTopRates() {
  document.querySelectorAll('#util-cards-container tr.try-earn-row').forEach(tr => {
    const tds = [...tr.querySelectorAll('td[data-card]')];
    const rateOf = td => parseFloat((td.querySelector('.try-rate') || {}).textContent) || 0;
    const max = Math.max(...tds.map(rateOf));
    tds.forEach(td => td.classList.toggle('mono-top', max > 0 && rateOf(td) === max));
  });
}
// the Expected annual spend box is just wide enough for its number, and widens as it's typed
function findSizeSpend() {
  const input = document.getElementById('try-total');
  if (input) input.style.width = `calc(${Math.max(input.value.length, 3)}ch + 14px)`;
}
['input', 'focusout', 'change'].forEach(t => document.addEventListener(t, e => { if (e.target.id === 'try-total') setTimeout(findSizeSpend); }));
function renderTryResults(el, cards, ptsOf, pendingOf, earnsOf, spend) {
  tryResultsState = { cards, ptsOf, pendingOf };
  el.classList.remove('fee-grid', 'has-bonus');
  const id = c => 'try-' + c.name.replace(/[^a-zA-Z0-9]/g, '-');
  const num = v => v ? fmt0(v) : '';
  const cells = fn => cards.map(c => `<td data-card="${c.name}">${fn(c)}</td>`).join('');
  // Under the points row, an "Earn rate by category" heading, then one row per category: the category on the left, each card's earn rate in
  // its column, in alternating shades. Every card has the same categories, in the same order.
  const earns = new Map(cards.map(c => [c.name, earnsOf(c)]));
  const earnRows = (cards.length && earns.get(cards[0].name) || []).map((e, i) => `
      <tr class="try-earn-row${e.sub ? ' sub' : ''}"><th scope="row">${e.label}</th>${cards.map(c => `<td data-card="${c.name}">${earns.get(c.name)[i].text}</td>`).join('')}</tr>`).join('');
  const points = c => {
    const cpp = cardCpp(c, 'util');
    return pendingOf(c)
      ? `<div class="try-res-v">—</div><div class="try-res-sub">${fmt0(ptsOf(c))} pts · choose how you redeem ${cpp.row ? cpp.row.name : 'them'} above</div>`
      : `<div class="try-res-v">$${fmt0(ptsOf(c) * cpp.cpp)}</div><div class="try-res-sub">${fmt0(ptsOf(c))} pts @ ${fmtCpp(cpp.cpp).replace('/pt', '')}</div>`;
  };
  const benefits = c => {
    const credits = cardCredits(c);
    // the list of benefits, then their total at the bottom (lined up across the cards)
    const total = (v, of) => `<div class="try-total-line try-ben-total"><span class="tv-label">Total value</span><span class="try-res-v try-ben-used">${v}</span><span class="tv-of">${of}</span></div>`;
    if (!credits.length) return `<div class="try-total-cell">${total('$0', 'None to track')}</div>`;
    const use = tryCreditUse[c.name] || {};
    const worth = credits.reduce((sum, cr) => sum + cr.amount, 0);
    return `<div class="try-total-cell">
      <div class="try-res-list">
        <div class="fee-credit head"><span>Benefit</span><span>Worth</span><span>You'll use</span></div>
        ${credits.map((cr, i) => `
        <div class="fee-credit">
          <label for="${id(c)}-cr${i}">${cr.name}</label>
          <span class="fee-credit-max">$${fmt0(cr.amount)}</span>
          <span class="fee-credit-use">$<input id="${id(c)}-cr${i}" class="try-credit-in" type="text" inputmode="decimal" autocomplete="off" value="${use[cr.text] ? fmt0(use[cr.text]) : ''}" data-card="${c.name}" data-max="${cr.amount}" data-credit="${cr.text}" aria-label="Dollars a year you'll use of the ${c.name}'s ${cr.text}"></span>
        </div>`).join('')}
      </div>
      ${total('', `of $${fmt0(worth)} you could use`)}</div>`;
  };
  const bonus = c => {
    const b = findBonusSplit(c);
    const kinds = findBonusKinds(c);
    // the offer first, then a box for each kind of reward in it, then the bonus's total value
    const dollarRow = (field, label) => !kinds[field] && !b[field] ? '' : `<div class="try-bonus-row">
          <label for="${id(c)}-b${field}">${label}</label>
          <span class="fee-bonus-in">$<input id="${id(c)}-b${field}" class="try-bonus-in" type="text" inputmode="numeric" autocomplete="off" data-card="${c.name}" data-field="${field}" value="${num(b[field])}"></span>
          <span></span>
        </div>`;
    return `<div class="try-total-cell try-bonus-cell">${offerHTML(c)}
      <div class="try-res-list">
        ${!kinds.pts && !b.pts ? '' : `<div class="try-bonus-row">
          <label for="${id(c)}-bpts">Points or miles</label>
          <span class="fee-bonus-in"><input id="${id(c)}-bpts" class="try-bonus-in" type="text" inputmode="numeric" autocomplete="off" data-card="${c.name}" data-field="pts" value="${num(b.pts)}"> pts</span>
          <span class="fee-bonus-worth" data-worth="pts"></span>
        </div>`}
        ${dollarRow('cash', 'Cash bonus or statement credit')}
        ${dollarRow('nights', '$ value to you of free nights')}
        ${dollarRow('companion', '$ value to you of companion fare')}
        ${dollarRow('other', '$ value to you of other rewards<small>Gift cards, travel credits, flight certificates</small>')}
      </div>
      <div class="try-total-line try-bonus-total"><span class="tv-label">Total value</span><span class="try-res-v try-bonus-v"></span></div></div>`;
  };
  // the label column, then the cards' columns at equal widths
  const cols = `<colgroup><col class="try-res-label-col">${'<col>'.repeat(cards.length)}</colgroup>`;
  // Sign-up bonus and Benefits redeemed open and close from their label: closed, a
  // row shows only its total (the offer and boxes, or the benefit list, are hidden)
  // The label with a blue − (open) or + (closed) before it (the whole label toggles), then its note.
  const toggle = (sec, label, note) => {
    const open = !tryCollapsed.has(sec);
    return `<button type="button" class="try-collapse" data-sec="${sec}" aria-expanded="${open}"><span class="chev" aria-hidden="true"></span>${label}</button>
      <small>${note}</small>`;
  };
  const shut = sec => tryCollapsed.has(sec) ? ' collapsed' : '';
  // Row 2, How you redeem points: a points card's currency with a menu of its ways to redeem (this
  // tab's own choices, one per currency, so two cards on the same currency share it); a fixed-value
  // card shows its value and kind (Cash back, Loyalty program).
  const choices = TAB_CHOICES.util();
  const redeem = c => {
    const { program, via } = cardProgram(c, 'util');
    const hasRow = !(c.currency === 'cash' && program === c.program) && VALUATION.some(v => v.program === program);
    // A fixed-value card in the same layout as a menu: its program where a currency's name goes
    // ("Delta SkyMiles · fixed value"), and a box where the menu goes ("Loyalty program · 1.20¢/pt")
    if (!hasRow) {
      const loyal = LOYALTY_PROGRAMS[c.program], kind = redeemKind(c).split(' · ')[0];
      const name = loyal ? loyal.label : 'Cash back';
      return `<div class="redeem-item try-redeem-item">
      <label>${name} · fixed value</label>
      <div class="try-fixed-val">${kind} · ${(cardCpp(c, 'util').cpp * 100).toFixed(2)}¢/pt</div>
    </div>`;
    }
    const row = valuationRow(program, [c.name, via].filter(Boolean), 'util');
    const current = choices[program];
    const keys = Object.keys(REDEEM_STYLES).filter(k => row[k] != null);
    const options = (current ? '' : '<option value="" selected disabled>Select One</option>')
      + keys.map(k => `<option value="${k}"${k === current ? ' selected' : ''}>${titleCase(styleLabel(row, k))} · ${row[k].toFixed(2)}¢/pt</option>`).join('');
    return `<div class="redeem-item try-redeem-item">
      <label for="${id(c)}-redeem">${row.name}</label>
      <select id="${id(c)}-redeem" data-program="${program}" class="try-redeem-sel${current ? '' : ' unset'}">${options}</select>
    </div>`;
  };
  // Row 1, Cards to compare: the label, then the picker (hidden at TRY_MAX); each card's column head
  // has its name and a Remove button
  const pickHead = `<th scope="row" class="try-pick-head">Cards to compare<small>Pick up to ${TRY_MAX} cards</small></th>`;
  // an empty "+ Add a card" column while there's room for another card
  const addHead = cards.length < TRY_MAX ? `<th scope="col" class="try-add-head"><div class="try-add-box"><div class="try-picker-slot"></div><small>${cards.length ? 'Add another to compare' : 'Pick a card to see what it would be worth to you'}</small></div></th>` : '';
  const spare = addHead ? TRY_MAX - cards.length : 0; // card columns not yet used (the add slot, then empty ones), so there are always TRY_MAX
  parkTryPicker(); // keep the picker out of the old table while it's replaced
  if (!cards.length) {
    el.innerHTML = `<div class="table-panel try-results-panel"><table class="try-results try-results-empty">
      <colgroup><col class="try-res-label-col">${'<col>'.repeat(TRY_MAX)}</colgroup>
      <thead><tr>${pickHead}${addHead}${'<th scope="col" class="try-empty-head"></th>'.repeat(TRY_MAX - 1)}</tr></thead>
    </table></div>`;
    placeTryPicker(el);
    findBuildMiniBar(); // clear the compact bar when no cards are left
    return;
  }
  el.innerHTML = `<div class="table-panel try-results-panel"><table class="try-results">
    ${cols}
    <thead><tr>${pickHead}${cards.map((c, i) => `<th scope="col" data-card="${c.name}" class="try-card-head"><div class="find-cc find-cc-${i + 1}"><div class="find-cc-top"><span class="try-res-bank">${ISSUER_NAMES[c.issuer] || c.issuer}</span><span class="try-res-best">Best for you</span></div><span class="try-res-name">${findShortName(c)}</span><div class="find-cc-bottom"><div><span class="try-res-fee"><b>$${fmt0(c.fee)}</b> annual fee</span><span class="try-res-mini"></span></div><button type="button" class="fee-try-remove" data-card="${c.name}">Remove</button></div></div></th>`).join('')}${addHead}${'<th scope="col" class="try-empty-head"></th>'.repeat(Math.max(0, spare - 1))}</tr></thead>
    <tbody>
      <tr class="try-res-open try-row-bonus${shut('bonus')}"><th scope="row">${toggle('bonus', 'Sign-up bonus', 'One-time, so it isn\'t in the annual value')}</th>${cells(bonus)}</tr>
      <tr class="try-row-redeem"><th scope="row">How you redeem points<small>Sets what each card's points are worth, sign-up bonus included</small></th>${cells(redeem)}</tr>
      <tr class="try-res-open try-row-ben${shut('ben')}"><th scope="row">${toggle('ben', 'Benefits', 'Enter what you\'ll use each year')}</th>${cells(benefits)}</tr>
      <tr class="try-row-pts"><th scope="row">Points earned per year${spend.box}</th>${cells(points)}</tr>
      ${earnRows ? `<tr class="try-earn-head"><th scope="colgroup" colspan="${cards.length + 1}">Earn rate by category</th></tr>${earnRows}` : ''}
    </tbody>
  </table></div>
  <section class="try-verdict" aria-label="Your results">
    <div class="try-verdict-head">
      <span class="try-verdict-kicker">Your results</span>
      <h3>What each card is worth to <em>you</em></h3>
      <p class="try-verdict-basis"></p>
    </div>
    <table class="try-verdict-table">
      <colgroup><col>${'<col>'.repeat(cards.length)}${'<col>'.repeat(spare)}</colgroup>
      <tbody>
        <tr class="vt-annual"><th scope="row">Annual value<small>Points + benefits you'll use − annual fee</small></th>${cards.map(c => `
          <td data-card="${c.name}"><div class="try-tile"><span class="try-tile-best">Best for you</span><div class="try-tile-v"></div><div class="try-tile-empty"></div></div></td>`).join('')}${'<td></td>'.repeat(spare)}</tr>
        <tr class="vt-first"><th scope="row">First year value<small>Annual value + sign-up bonus</small></th>${cards.map(c => `
          <td data-card="${c.name}"><div class="try-tile"><div class="try-tile-v"></div></div></td>`).join('')}${'<td></td>'.repeat(spare)}</tr>
      </tbody>
    </table>
  </section>
  ${spend.split}`;
  // every body row gets an empty cell under the "+ Add a card" column
  if (addHead) el.querySelectorAll('.try-results tbody tr').forEach(tr => {
    const span = tr.querySelector('[colspan]');
    if (span) span.colSpan += spare; else tr.insertAdjacentHTML('beforeend', '<td class="try-add-col"></td>'.repeat(spare));
  });
  if (addHead) el.querySelector('.try-results colgroup').insertAdjacentHTML('beforeend', '<col class="try-add-colw">'.repeat(spare));
  placeTryPicker(el);
  updateTryResults();
  if (el.dataset.wired) return;
  // Wired once: the table is redrawn into the same container
  el.dataset.wired = '1';
  el.addEventListener('change', e => {
    // a way to redeem a currency: this tab's choice, for every card on that currency
    const sel = e.target.closest('.try-redeem-sel');
    if (!sel) return;
    TAB_CHOICES.util()[sel.dataset.program] = sel.value;
    recalc();
    renderUtilCards();
    saveInputs();
  });
  el.addEventListener('input', e => {
    const input = e.target;
    const name = input.dataset.card;
    if (input.classList.contains('try-credit-in')) {
      // dollars a year ("$1,200" or "60"), capped at what the benefit is worth
      const dollars = parseFloat(input.value.replace(/[$,\s]/g, '')) || 0;
      (tryCreditUse[name] = tryCreditUse[name] || {})[input.dataset.credit] = Math.min(+input.dataset.max, Math.max(0, dollars));
    } else if (input.classList.contains('try-bonus-in')) {
      (signupBonus[name] = signupBonus[name] || {})[input.dataset.field] = parseInt(input.value.replace(/[^0-9]/g, '')) || 0;
      findSumDollars(name); // the total of the dollar boxes
    } else return;
    updateTryResults();
    saveInputs();
  });
  el.addEventListener('focusout', e => {
    const input = e.target, name = input.dataset.card;
    if (input.classList.contains('try-credit-in')) { const v = tryCreditUse[name]?.[input.dataset.credit]; input.value = v ? fmt0(v) : ''; }
    if (input.classList.contains('try-bonus-in')) { const v = signupBonus[name]?.[input.dataset.field]; input.value = v ? fmt0(v) : ''; }
  });
  el.addEventListener('click', e => {
    const fold = e.target.closest('.try-collapse');
    if (fold) {
      // open or close a row in place; remembered while the page is open
      const sec = fold.dataset.sec, open = tryCollapsed.has(sec);
      open ? tryCollapsed.delete(sec) : tryCollapsed.add(sec);
      fold.setAttribute('aria-expanded', open);
      fold.closest('tr').classList.toggle('collapsed', !open);
      return;
    }
    const use = e.target.closest('.fee-offer-use'), remove = e.target.closest('.fee-try-remove');
    if (use) {
      // "Use this": fill in the card's current offer; the boxes can still be changed
      const name = use.closest('td').dataset.card;
      signupBonus[name] = findOfferSplit(CARDS.find(x => x.name === name)); // by kind
      findSumDollars(name);
      el.querySelectorAll(`.try-bonus-in[data-card="${name}"]`).forEach(i => { const v = signupBonus[name][i.dataset.field]; i.value = v ? fmt0(v) : ''; });
      updateTryResults();
      saveInputs();
    }
    if (remove) {
      cardsUnderReview.delete(remove.dataset.card);
      forgetUnusedChoices();
      renderUtilCards();
      saveInputs();
    }
  });
}
// The numbers that change as benefits and bonuses are typed: benefits used, net value, bonus value,
// and which card has the highest net value (needs two or more cards that can be valued; a tie marks none)
function updateTryResults() {
  const table = document.querySelector('#util-cards-container .try-results');
  if (!table || !tryResultsState) return;
  const { cards, ptsOf, pendingOf } = tryResultsState;
  const nets = cards.map(c => {
    const cpp = cardCpp(c, 'util').cpp, pending = pendingOf(c);
    const used = Object.values(tryCreditUse[c.name] || {}).reduce((a, v) => a + v, 0);
    const net = ptsOf(c) * cpp + used - c.fee;
    const cellsOf = sel => table.querySelector(`${sel} td[data-card="${CSS.escape(c.name)}"]`);
    const ben = cellsOf('tr.try-row-ben').querySelector('.try-ben-used');
    if (ben) ben.textContent = `$${fmt0(used)}`;
    const first = net + bonusValue(c, 'util');
    const money = v => `${v >= 0 ? '+' : '−'}$${fmt0(Math.abs(v))}`;
    const vt = table.closest('#util-cards-container').querySelector('.try-verdict-table');
    const tile = vt.querySelector(`tr.vt-annual td[data-card="${CSS.escape(c.name)}"]`), firstTile = vt.querySelector(`tr.vt-first td[data-card="${CSS.escape(c.name)}"]`);
    [tile, firstTile].forEach(t => t.classList.toggle('pending', pending));
    tile.classList.toggle('short', !pending && net < 0);
    firstTile.classList.toggle('short', !pending && first < 0);
    tile.querySelector('.try-tile-v').textContent = pending ? '' : money(net);
    firstTile.querySelector('.try-tile-v').textContent = pending ? '—' : money(first);
    const prog = cardProgram(c, 'util').program, progRow = VALUATION.find(v => v.program === prog);
    tile.querySelector('.try-tile-empty').textContent = pending
      ? `Choose how you redeem ${progRow ? progRow.name : 'its points'} above to see this.`
      : !tryTotal ? 'Add your expected annual spend above to count points.' : '';
    table.querySelector(`thead th[data-card="${CSS.escape(c.name)}"] .try-res-mini`).textContent = pending ? '' : `${money(net)}/yr to you`;
    const bonusCell = cellsOf('tr.try-row-bonus'), b = signupBonus[c.name] || {};
    bonusCell.querySelector('.try-bonus-v').textContent = pending && b.pts ? '—' : `$${fmt0(bonusValue(c, 'util'))}`;
    const worth = bonusCell.querySelector('[data-worth="pts"]');
    if (worth) worth.textContent = pending ? '' : `× ${+(cpp * 100).toFixed(2)}¢ = $${fmt0((b.pts || 0) * cpp)}`;
    return pending ? null : Math.round(net); // whole dollars, as shown: amounts that look tied are tied
  });
  const valued = nets.filter(n => n !== null), max = Math.max(...valued);
  const best = valued.length >= 2 && valued.filter(n => n === max).length === 1 ? nets.indexOf(max) : -1;
  const box = table.closest('#util-cards-container');
  box.querySelectorAll('thead th[data-card], .try-verdict-table td[data-card]').forEach(x => x.classList.toggle('try-best', best >= 0 && x.dataset.card === cards[best].name));
  const basis = box.querySelector('.try-verdict-basis');
  if (basis) basis.textContent = `Based on $${fmt0(tryTotal)} a year in spend, the benefits you said you'll use, and how you redeem points.`;
  findEqualizeOffers();
  findSyncVerdictCols();
  findSizeSpend();
  findMarkTopRates();
  const softTable = document.querySelector('#util-cards-container .try-results');
  if (softTable) { findPanelObserver.disconnect(); findPanelObserver.observe(softTable); findSizePanelBg(); }
  findBuildMiniBar();
}
function renderTryCards() {
  const el = document.getElementById('util-cards-container');
  if (!el) return;
  const cards = [...cardsUnderReview].map(n => CARDS.find(c => c.name === n)).filter(Boolean).slice(0, TRY_MAX);
  showTryPicks(cards);
  if (!cards.length) {
    renderTryResults(el, [], () => 0, () => false, () => []); // just the Cards to compare row
    return;
  }
  const many = cards.length > 1;
  // How you redeem points is the results table's second row (Find a new card's own choices, separate from Points Optimizer)
  const cpps = new Map(cards.map(c => [c.name, cardCpp(c, 'util')]));
  const pendingOf = c => !!cpps.get(c.name).pending;
  const res = tryLast = tryResults(cards);
  const total = tryTotal;
  // Earns, for every card: the multiplier and what it's worth back at the card's point value
  // ("3X @ 4.2%" for 3X at 1.4¢; cash back "1.5X @ 1.5%" at 1¢). Until a way to redeem is chosen,
  // points cards show only the multiplier.
  const backPct = (c, r) => +(r * cpps.get(c.name).cpp * 100).toFixed(1);
  const rateFmt = (c, r) => pendingOf(c) ? `${+r.toFixed(1)}X` : `${+r.toFixed(1)}X<span class="try-at"> @ </span>${backPct(c, r)}%`;
  // A color tier per multiplier, for the earn rate rows: 1X, 2X, 3X, 4X, 5X and up (1.5X counts as 2X)
  const rateTier = r => r < 1.5 ? 1 : r < 2.5 ? 2 : r < 3.5 ? 3 : r < 4.5 ? 4 : 5;
  const rateText = (c, rs) => [...new Set(rs)].map(r => `<span class="try-rate tier-${rateTier(r)}">${rateFmt(c, r)}</span>`).join(' → ');
  // the Total row: average rate over all the spend, and its % back
  const totalRate = c => `≈${rateFmt(c, avgOf(c))}`;
  const avgOf = c => res.total ? res.byCard.get(c.name).pts / res.total : 0;
  const pct = s => !s ? '0%' : s >= 0.095 ? Math.round(s * 100) + '%' : (Math.round(s * 1000) / 10) + '%';
  // Until a way to redeem is chosen, points can't be valued: no dollar amounts yet
  const money = (c, v) => pendingOf(c) ? '—' : '$' + fmt0(v);
  const sourceText = {
    custom: 'Split the way you set it in the table below. <button type="button" class="try-split-reset">Reset to a typical household\'s split</button>',
    typical: 'Split like a typical U.S. household\'s card spending (BLS Consumer Expenditure Survey, 2025). Change any category below.'
  }[res.source];
  // "See how this was split": one table for every card, each row's annual spend in a box the user can
  // change. One card: Earns and Annual value columns; several: Earns and Annual value groups.
  const box = r => `<span class="split-box">$<input id="try-cat-${r.line.key}" class="split-input try-input" type="text" inputmode="numeric" autocomplete="off" data-key="${r.line.key}" value="${r.annual ? fmt0(r.annual) : ''}" placeholder="0" aria-label="Annual spend on ${shortLabel(r.line).toLowerCase()}"></span>`;
  // Comparing cards: Earns for every card side by side, then Annual value for every card side by side.
  // The highest value in a row is bold (none on a tie or while a card's points can't be valued yet).
  const groupStart = i => i === 0 ? ' try-group-start' : '';
  const topOf = vals => {
    if (cards.some(pendingOf)) return -1;
    const max = Math.max(...vals);
    return max > 0 && vals.filter(v => v === max).length === 1 ? vals.indexOf(max) : -1;
  };
  const sideBySide = (rates, values) => {
    const top = topOf(values);
    return cards.map((c, i) => `<td class="num earns${groupStart(i)}">${rates[i]}</td>`).join('')
      + cards.map((c, i) => `<td class="num${groupStart(i)}${i === top ? ' try-win' : ''}">${money(c, values[i])}</td>`).join('');
  };
  const cardCells = r => many
    ? sideBySide(cards.map(c => rateText(c, r.by[c.name].rates)), cards.map(c => r.by[c.name].value))
    : `<td class="num earns">${rateText(cards[0], r.by[cards[0].name].rates)}</td><td class="num">${money(cards[0], r.by[cards[0].name].value)}</td>`;
  const totalCells = many
    ? sideBySide(cards.map(totalRate), cards.map(c => res.byCard.get(c.name).value))
    : `<td class="num earns">${totalRate(cards[0])}</td><td class="num">${money(cards[0], res.byCard.get(cards[0].name).value)}</td>`;
  // Column heads name the card without its bank ("Sapphire Preferred"); the full name is in the tooltip
  const shortName = c => c.name.replace(/^(Chase|Citi|Capital One|Amex|American Express|Bank of America|Discover|Wells Fargo|U\.S\. Bank) /, '');
  const cardHeads = cards.map((c, i) => `<th class="try-card-col${groupStart(i)}" title="${c.name}">${shortName(c)}</th>`).join('');
  // Column widths (%): Category just wide enough for its names; Share and Annual spend fixed; the
  // Earns columns ("2X @ 2.4%") get more room than the Annual value columns
  const [catPct, sharePct, spendPct] = many ? [14, 7, 12] : [20, 14, 18];
  const rest = 100 - catPct - sharePct - spendPct, n = cards.length;
  const earnsPct = rest * 0.58 / n, valuePct = rest * 0.42 / n;
  const col = w => `<col style="width:${w.toFixed(3)}%">`;
  const cols = `<colgroup>${col(catPct)}${col(sharePct)}${col(spendPct)}${col(earnsPct).repeat(n)}${col(valuePct).repeat(n)}</colgroup>`;
  const head = many
    ? `<tr><th rowspan="2">Category</th><th rowspan="2">Share</th><th rowspan="2">Annual spend</th><th colspan="${cards.length}" class="try-group-head try-group-start">Earns</th><th colspan="${cards.length}" class="try-group-head try-group-start">Annual value</th></tr><tr>${cardHeads}${cardHeads}</tr>`
    : '<tr><th>Category</th><th>Share</th><th>Annual spend</th><th>Earns</th><th>Annual value</th></tr>';
  const splitTable = () => `
    <div class="table-panel try-table${many ? ' try-compare' : ''}"><table>
      ${cols}
      <thead>${head}</thead>
      <tbody>${res.rows.map(r => `
        <tr class="${r.sub ? 'in-group' : ''}">
          <td class="cat-name">${shortLabel(r.line)}</td>
          <td class="num">${pct(r.share)}</td>
          <td class="num">${box(r)}</td>
          ${cardCells(r)}
        </tr>`).join('')}
        <tr class="total-row"><td>Total</td><td class="num">100%</td><td class="num">$${fmt0(res.total)}</td>${totalCells}</tr>
      </tbody>
    </table></div>`;
  // Expected annual spend sits in the Points earned per year label (one amount for every card): the box,
  // then "See how this was split", which opens the split as its own section under the results table
  // (where it comes from, and the table) and scrolls down to it; the section has a Hide button.
  const hasSpend = total || tryCatSpend;
  const spendBox = `
    <div class="try-spend-in">
      <label for="try-total">Enter expected annual spend on the card</label>
      <span class="try-total-box">$<input id="try-total" class="split-input try-input" type="text" inputmode="numeric" autocomplete="off" value="${total ? fmt0(total) : ''}" placeholder="0"><span class="try-total-unit">a year</span></span>
      ${hasSpend ? `<button type="button" class="try-split-toggle" aria-controls="try-split">See it split by category</button>` : ''}
    </div>`;
  const spendSplit = hasSpend && trySplitOpen ? `
    <section class="try-split-section" id="try-split">
      <div class="try-split-head">
        <div class="section-head"><h2>How your expected annual spend was split</h2></div>
        <button type="button" class="try-split-hide">Hide</button>
      </div>
      <p class="fee-hint">${sourceText}</p>
      ${splitTable()}
    </section>` : '';
  // The results: one column per card
  renderTryResults(el, cards, c => res.byCard.get(c.name).pts, pendingOf,
    c => res.rows.map(r => ({ label: shortLabel(r.line), sub: r.sub, text: rateText(c, r.by[c.name].rates) })),
    { box: spendBox, split: spendSplit });
}
// Typing an amount: keep it, redraw, and put the cursor back.
//  - A category's box (data-key): the split becomes the user's own, starting from the amounts shown,
//    and the annual total becomes the sum of the categories.
//  - The annual total: with the user's own split, every category scales to the new total (the
//    rounding goes to the biggest one); 0 keeps the split for the next total typed.
document.addEventListener('input', e => {
  const input = e.target.closest('.try-input');
  if (!input) return;
  const amount = parseInt(input.value.replace(/[^0-9]/g, '')) || 0;
  const sum = () => Object.values(tryCatSpend).reduce((a, v) => a + v, 0);
  if (input.dataset.key) {
    // Always start from the amounts on screen (all 0 while the total is 0). A row can show more than
    // one saved amount: one for a row that's gone (e.g. Delta flights, after removing the Delta card)
    // counts in the row it belongs to (Flights). Starting from what's shown means the box sets the
    // whole amount you see, so clearing Flights really clears it.
    const wasMix = !tryCatSpend;
    tryCatSpend = Object.fromEntries((tryLast ? tryLast.rows : []).filter(r => r.annual > 0).map(r => [r.line.key, Math.round(r.annual)]));
    const keys = Object.keys(tryCatSpend); // a mix's shares in whole dollars that still add up to the total
    if (wasMix && keys.length) tryCatSpend[keys.reduce((a, k) => tryCatSpend[k] > tryCatSpend[a] ? k : a)] += tryTotal - sum();
    tryCatSpend[input.dataset.key] = amount;
    tryTotal = sum();
  } else {
    // A total of 0 (e.g. the box emptied to type a new number) keeps the user's split for the next one
    if (tryCatSpend && amount > 0 && sum() > 0) {
      const old = sum();
      Object.keys(tryCatSpend).forEach(k => { tryCatSpend[k] = Math.round(tryCatSpend[k] * amount / old); });
      const biggest = Object.keys(tryCatSpend).reduce((a, k) => tryCatSpend[k] > tryCatSpend[a] ? k : a);
      tryCatSpend[biggest] += amount - sum();
    } else if (amount > 0) tryCatSpend = null;
    tryTotal = amount; // one amount for every card
  }
  renderTryCards();
  saveInputs();
  const again = document.getElementById(input.id);
  if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
});

// "See how this was split" opens the split under the results table and scrolls to it; Hide closes it
document.addEventListener('click', e => {
  if (e.target.closest('.try-split-hide')) { trySplitOpen = false; renderTryCards(); return; }
  if (!e.target.closest('.try-split-toggle')) return;
  trySplitOpen = true;
  renderTryCards();
  document.getElementById('try-split')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
// Reset: back to a typical household's mix, keeping the annual total
document.addEventListener('click', e => {
  if (!e.target.closest('.try-split-reset')) return;
  tryCatSpend = null;
  renderTryCards();
  saveInputs();
});


// ─────────────────────────────────────────────────────────────
// SAVED INPUTS
// ─────────────────────────────────────────────────────────────
// Everything the user enters is kept in this browser (localStorage), so it's there next time they
// open Stackwise: wallet, monthly spend, split-out brands, redemption choices, benefits they'll use,
// and Find a new card's cards, annual spend (and own split by category), redemption choices, benefits and
// sign-up bonuses. Nothing leaves the browser.
const SAVE_KEY = 'stackwise-inputs-v1';
let inputsLoaded = false; // don't save until saved inputs are read, or a blank page could overwrite them
function saveInputs() {
  if (!inputsLoaded) return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      owned: [...owned], spend, splitBrands: [...splitBrands], redeemByProgram, creditUse, tryCreditUse, signupBonus,
      cardsUnderReview: [...cardsUnderReview], tryTotal, tryCatSpend, utilRedeemByProgram
    }));
  } catch (e) { /* storage full or turned off: inputs just aren't kept */ }
}
// Read saved inputs once the card data is in. Cards no longer in the data are dropped.
function loadInputs() {
  inputsLoaded = true;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { return; }
  if (!saved) return;
  const known = name => CARDS.some(c => c.name === name);
  owned = new Set((saved.owned || []).filter(known));
  spend = saved.spend || {};
  (saved.splitBrands || []).forEach(b => splitBrands.add(b));
  redeemByProgram = saved.redeemByProgram || {};
  // Find a new card's own choices; saved inputs from before the tabs were separated start with a copy of
  // the shared ones (then each tab keeps only its own cards' currencies)
  utilRedeemByProgram = saved.utilRedeemByProgram || { ...redeemByProgram };
  creditUse = saved.creditUse || {};
  tryCreditUse = saved.tryCreditUse || {};
  // Redeemed amounts saved under a perk's full text (before 2026-11-06) move to the credit's name
  Object.values(creditUse).forEach(use => Object.keys(use).forEach(k => {
    const name = creditName(k);
    if (name !== k) { if (!(name in use)) use[name] = use[k]; delete use[k]; }
  }));
  signupBonus = saved.signupBonus || {};
  cardsUnderReview = new Set((saved.cardsUnderReview || []).filter(known).slice(0, TRY_MAX));
  // Find a new card keeps one annual amount for every card it compares. Inputs saved before cards could be
  // compared (2026-12-07) had one per card ({ cardName: { total } }): the picked card's carries over.
  tryTotal = saved.tryTotal || [...cardsUnderReview].map(n => saved.cardSpend?.[n]?.total).find(v => v > 0) || 0;
  tryCatSpend = saved.tryCatSpend || null; // the user's own split by category, if they set one
  // Online grocery used to be a row of its own: its saved amount moves into Supermarkets.
  const OLD_ONLINE = 'Sub_Grocery_Online_grocery', SUPERMARKETS = 'Sub_Grocery_Supermarkets';
  if (spend[OLD_ONLINE]) spend[SUPERMARKETS] = (spend[SUPERMARKETS] || 0) + spend[OLD_ONLINE];
  delete spend[OLD_ONLINE];
  // Store rows (Whole Foods, Amazon…) used to be rows of their own. Amounts saved in them stay
  // split out, so nothing typed before is lost.
  const brandOf = key => CARDS.flatMap(c => c.merchantRates || []).find(m => m.line !== 'Travel' && merchKey(m.merchant) === key);
  const keepSplit = (store, set) => Object.keys(store).forEach(k => { const m = k.startsWith('Merch_') && store[k] > 0 && brandOf(k); if (m) set.add(m.merchant); });
  keepSplit(spend, splitBrands);
  forgetUnusedChoices(); // choices saved before 2026-11-06 could outlive their cards
}
// "Clear all": after a confirm, empty the inputs of the tab you're on, and save that.
//  - Points Optimizer: wallet, monthly spend, split-out brands, benefits.
//  - Find a new card: the picked cards, the annual spend, benefits and sign-up bonuses.
// Each tab's redemption choices go with it; the other tab is left alone.
function clearAllInputs() {
  const onUtil = document.querySelector('.main').classList.contains('tab-utilization');
  if (!confirm(onUtil
    ? 'Clear all your inputs on Find a new card? This removes the cards you picked, the annual spend, benefits and sign-up bonuses.'
    : 'Clear all your inputs on Points Optimizer? This removes your cards, spend, redemption choices and benefits.')) return;
  if (onUtil) {
    cardsUnderReview = new Set(); tryTotal = 0; tryCatSpend = null; utilRedeemByProgram = {}; tryCreditUse = {}; signupBonus = {};
  } else {
    owned = new Set(); spend = {}; creditUse = {}; redeemByProgram = {};
    splitBrands.clear(); newRowNotes = []; removedRows.clear(); openBenefits.clear(); openBonus.clear();
  }
  buildWallet(); refreshSpendLines(); recalc();
  saveInputs();
}
document.getElementById('clear-all-btn').addEventListener('click', clearAllInputs);

// Save after anything the user does (each handler runs first, then this)
['input', 'change', 'click', 'keydown'].forEach(type => document.addEventListener(type, () => setTimeout(saveInputs)));

// ─────────────────────────────────────────────────────────────
// INIT
// ─────────────────────────────────────────────────────────────
const dataReady = window.STACKWISE_DATA
  ? Promise.resolve(window.STACKWISE_DATA)
  : fetch('stackwise-data.json').then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });

dataReady
  .catch(err => {
    document.querySelector('.main').insertAdjacentHTML('afterbegin',
      `<p style="flex:1 1 100%;color:var(--warn-text);font-size:14px">Couldn't load card data (${err.message}). Keep stackwise-data.js next to stackwise.html, or serve the page from a web server so stackwise-data.json can load.</p>`);
    throw err;
  })
  .then(data => {
    ({ categories: CATS, categoryColors: CAT_COLORS, loyaltyPrograms: LOYALTY_PROGRAMS,
       issuerNames: ISSUER_NAMES, cards: CARDS, valuations: VALUATION } = data);
    SUB_CATEGORIES = data.subCategories || {};
    loadInputs(); // what the user entered last time, if anything; otherwise everything starts blank
    SPEND_LINES = buildSpendLines();
    // Adding a card: note any Monthly spend rows it brings in (see renderNewRowsNote)
    const addToWallet = c => {
      const before = new Set(SPEND_LINES.map(l => l.key));
      owned.add(c.name);
      const lines = buildSpendLines().filter(l => !before.has(l.key));
      if (lines.length) newRowNotes.push({ card: c, lines });
      buildWallet(); refreshSpendLines(); recalc();
    };
    initCardPicker('card-picker', {
      exclude: c => owned.has(c.name),
      onPick: addToWallet
    });
    initCardPicker('util-picker', {
      exclude: c => cardsUnderReview.has(c.name),
      onPick: c => { if (cardsUnderReview.size < TRY_MAX) cardsUnderReview.add(c.name); renderUtilCards(); saveInputs(); } // up to TRY_MAX to compare
    });
    buildWallet();
    buildSpend();
    recalc();
    initInfoButton('val-source-btn', 'val-source');
    document.querySelector('.tab-btn[data-tab="utilization"]').click(); // Find a new card is the first tab and opens first
  });

// ─────────────────────────────────────────────────────────────
// four sections, each with a status
// ─────────────────────────────────────────────────────────────
// Each section's status, shown on its heading. The next thing to do is "current" (blue); finished
// sections are "done" (green). Net $ value per card's status says what the wallet earns a year, in
// place of the deleted summary banner.
function renderSteps() {
  if (!CARDS || !SPEND_LINES) return; // the card data loads after the page
  const walletCards = CARDS.filter(c => owned.has(c.name));
  const n = walletCards.length;
  const pending = n ? pendingCurrencies(walletCards) : [];
  const moSpend = SPEND_LINES.reduce((sum, l) => sum + (spend[l.key] || 0), 0);
  const st = {
    1: { done: n > 0, text: n ? `${n} card${n > 1 ? 's' : ''} added` : 'No cards yet', need: 'your cards' },
    2: { done: n > 0 && !pending.length, need: 'how you redeem',
         text: !n ? 'Add a card first' : pending.length === 1 ? `Choose for ${pending[0]}` : pending.length ? `Choose for ${pending.length} types of points` : 'All chosen' },
    3: { done: moSpend > 0, text: moSpend ? `$${fmt0(moSpend)}/mo entered` : 'No spend yet', need: 'your spend' },
  };
  const missing = [1, 2, 3].filter(i => !st[i].done).map(i => st[i].need);
  const net = missing.length ? 0 : walletNet();
  st[4] = { done: !missing.length,
            text: missing.length ? 'Needs ' + (missing.length > 1 ? missing.slice(0, -1).join(', ') + ' and ' + missing[missing.length - 1] : missing[0])
              : net >= 0 ? `You earn $${fmt0(net)} a year` : `You lose $${fmt0(-net)} a year` };
  const current = [1, 2, 3, 4].find(i => !st[i].done);
  for (let i = 1; i <= 4; i++) {
    const section = document.getElementById('step-' + i);
    section.classList.toggle('done', st[i].done);
    section.classList.toggle('current', i === current);
    section.querySelector('.step-status').textContent = (st[i].done && i < 4 ? '✓ ' : '') + st[i].text;
  }
}

// rows that come and go with the wallet. The eight default rows are always there. A row is
// added on its own, with no "Split out", when a wallet card earns more than its base rate there:
// - a brand (Instacart, Whole Foods, Delta, Lyft, Costco, Costco gas…) when its card earns more there
//   than on the row the brand belongs to
// - Wholesale clubs, Rideshare & transit, Online shopping or In-store & other when a card earns more
//   there than on Other (otherwise that spend just counts in Other)
// When the card leaves the wallet, the row goes and its amount moves back into the row above it.
const mockIsCruise = l => !!l.merchant && l.cat === 'Travel' && !l.travelType;
const MOCK_OTHER_LINE = { key: 'Other', cat: 'Other', label: 'Other' };
// Move a folded line's amount into Other
function mockFold(key) {
  spend.Other = (spend.Other || 0) + (spend[key] || 0);
  spend[key] = 0;
  mockSplitLines.delete(key);
}
function mockAutoRows(cards) {
  // Brands
  const baseLines = buildSpendLines(cards, new Set()).filter(l => !l.merchant);
  const want = new Set();
  baseLines.forEach(line => merchantLines(brandPath(line), line, cards).forEach(ml => {
    if (cards.some(c => merchantRate(c, ml) && lineRate(c, ml) > lineRate(c, line))) want.add(ml.merchant);
  }));
  const changed = [...splitBrands].some(b => !want.has(b)) || [...want].some(b => !splitBrands.has(b));
  [...splitBrands].filter(b => !want.has(b)).forEach(b => {
    const line = SPEND_LINES.find(l => l.merchant === b);
    if (line) foldBack(b, parentKey(line), spend);
    splitBrands.delete(b);
  });
  want.forEach(b => splitBrands.add(b));
  if (changed) refreshSpendLines();
  // Wholesale clubs, Rideshare & transit, Online shopping, In-store & other
  MOCK_FOLD.forEach(key => {
    const line = SPEND_LINES.find(l => l.key === key);
    if (line && cards.some(c => lineRate(c, line) > lineRate(c, MOCK_OTHER_LINE))) mockSplitLines.add(key);
    else if (mockSplitLines.has(key) || spend[key] > 0) mockFold(key);
  });
}
