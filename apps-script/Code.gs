/**
 * NAY ART – orders backend (Google Apps Script)
 *
 * - Receives every website order and saves it to the "Orders" sheet
 * - Saves customer photos (custom canvases) to a Google Drive folder
 * - Sends the owner a WhatsApp message + an email for every new order
 * - Powers the owner dashboard at https://nayarts.com/admin/ (password protected)
 * - Keeps a "Monthly" sheet with orders, revenue and top products
 *
 * Setup guide: docs/DASHBOARD-SETUP-AR.md
 */

// ====== SETTINGS ======
// Change these in Apps Script: Project Settings (gear icon) → Script properties.
// Changes there work right away, no redeploy needed. The values below are only defaults.
//   DASHBOARD_PASSWORD  password for nayarts.com/admin
//   NOTIFY_EMAIL        where new-order emails go (empty = the account that owns this script)
//   WHATSAPP_PHONE      owner's WhatsApp with country code, no + or spaces (e.g. 201033668842)
//   TEXTMEBOT_KEY       TextMeBot API key (textmebot.com, about $1/month)
//   CALLMEBOT_KEY       or a free CallMeBot API key (callmebot.com)
//   KASHIER_MERCHANT_ID Kashier merchant ID (MID-xxx-xxx)            – online card / wallet payments
//   KASHIER_SECRET_KEY  Kashier secret key (dashboard → Integrations)
//   KASHIER_API_KEY     Kashier Payment API key (dashboard → Integrations)
//   KASHIER_MODE        test or live (default test)
//   MIMI_TOKEN          Mimi Panda API token (mimi-panda.com → My profile → API Token) – automatic print files for custom canvases
//   MIMI_COLORS         number of paint colors for custom canvases (7–100, default 24)
//   MIMI_COMPLEXITY     none, level1, level2, level3 or simplest (default none = most detail)
//   MIMI_AUTO           yes = start the print design automatically (default yes): when the owner confirms payment, or when the
//                       transfer screenshot passes every check (amount, our number, today's date, receipt, never used before)
//   MIMI_PREVIEW        on = allow real Mimi Panda previews before payment (costs credits). Default off: the website
//                       shows a free preview and Mimi Panda is only used after the payment is confirmed.
//   MIMI_PREVIEW_DAILY  max real previews (Mimi Panda conversions) the website may create per day, all customers (default 60)
//   MIMI_PREVIEW_PER_DEVICE max previews per customer device per 6 hours (default 4)
//   MIMI_STYLE          detail (default: keeps faces), standard (Mimi defaults, smoother) or painting (adds a painterly filter)
//   MIMI_MIN_AREA       smallest paint area, % of the canvas short side (default 0.5)
//   MIMI_FILTER         painting filter for MIMI_STYLE=painting (default painting-general)
//   GITHUB_TOKEN        lets the dashboard change products on the website (sold out, hide, prices, new paintings).
//                       Fine-grained GitHub token for nayart99/nayart99.github.io only: Contents read/write + Actions read.
//   PAY_ALIASES         optional, comma separated: how our account appears on InstaPay receipts (IPA address, account name)
//   CUSTOMER_WHATSAPP   off = don't send the customer the WhatsApp message with confirm / change address / cancel links (default on, needs TEXTMEBOT_KEY)
//   COURIERS            shipping companies shown in the dashboard (JSON list, edited from the dashboard; default Run, Bosta, Taslem Mobasher)
const DEFAULTS = {
  SHEET_ID: '1w8IP62nrk7jwDoGb30MAtT_0u2LG1TyIHg50WYt0GDk', // the NAY ART Orders spreadsheet
  DASHBOARD_PASSWORD: '',
  NOTIFY_EMAIL: '',
  WHATSAPP_PHONE: '201033668842',
  TEXTMEBOT_KEY: '',
  CALLMEBOT_KEY: '',
  KASHIER_MODE: 'test',
  SITE_URL: 'https://nayarts.com',
  MIMI_COLORS: '24',
  MIMI_COMPLEXITY: 'none',
  MIMI_AUTO: 'yes',
};
const DASHBOARD_URL = 'https://nayarts.com/admin/';
const PHOTOS_FOLDER_NAME = 'NAY ART – Customer photos';
function book() { return SpreadsheetApp.openById(cfg('SHEET_ID')); }
function cfg(k) { return PropertiesService.getScriptProperties().getProperty(k) || DEFAULTS[k] || ''; }
// ======================

const STATUSES = ['جديد', 'تم التأكيد', 'بانتظار موافقة التصميم', 'قيد التجهيز', 'تم الشحن', 'تم التسليم', 'ملغي'];
const CANCELLED = 'ملغي';

const ORDERS_HEADERS = ['Date', 'Order ID', 'Status', 'Name', 'Phone', 'Governorate', 'Address', 'Payment', 'Items', 'Units', 'Subtotal (EGP)', 'Delivery (EGP)', 'Total (EGP)', 'Custom photos', 'Customer notes', 'Internal notes', 'Last update', 'Language', 'Source', 'Medium', 'Campaign', 'Landing page', 'Referrer', 'Items JSON', 'Photo IDs', 'Thumbs', 'Additional phone', 'Delivery latitude', 'Delivery longitude', 'Delivery map', 'Payment status', 'Payment ref', 'Kashier session', 'Transfer proof', 'Transfer ref', 'Transfer hash', 'Proof check', 'Design jobs', 'Shipping company', 'Customer reply'];
const C = {}; ORDERS_HEADERS.forEach(function (h, i) { C[h] = i; });
const ITEMS_HEADERS = ['Date', 'Order ID', 'Month', 'Product', 'Option', 'Qty', 'Unit price (EGP)', 'Line total (EGP)', 'Designer notes'];
const SUBS_HEADERS = ['Date', 'Email', 'Language', 'Source'];
const PREVIEW_HEADERS = ['Date', 'Mimi key', 'Device', 'Canvas (in)', 'Colors', 'Framing', 'Status', 'Order ID'];

/* ---------------- web endpoints ---------------- */

function doPost(e) {
  try {
    if (e && e.parameter && e.parameter.wh) return json(waInbound(e));
    const data = JSON.parse(e.postData.contents);
    if (data && data.data && data.event && !data.type) return json(kashierWebhook(data));
    if (data.type === 'order') return json(safeSaveOrder(data));
    if (data.type === 'order_backup') return json(orderBackup(data));
    if (data.type === 'pay_verify') return json(payVerify(data));
    if (data.type === 'pay_retry') return json(payRetry(data));
    if (data.type === 'subscribe') return json(saveSubscriber(data));
    if (data.type === 'preview_start') return json(previewStart(data));
    if (data.type === 'preview_status') return json(previewStatus(data));
    if (data.type === 'admin') return json(admin(data));
    if (data.type === 'visit') return json(saveVisit(data));
    if (data.type === 'order_view') return json(orderView(data));
    if (data.type === 'order_action') return json(orderAction(data));
    return json({ ok: false, error: 'unknown type' });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function doGet() {
  return json({ ok: true, service: 'NAY ART orders' });
}

/* ---------------- orders ---------------- */

function deliveryMap(c) {
  const p = c.location;
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
    ? 'https://www.google.com/maps?q=' + p.lat + ',' + p.lng : '';
}

function validateOrder(o) {
  const c = o.customer || {};
  if (String(c.name || '').trim().length < 3 || String(c.address || '').trim().length < 8 || !c.city) return 'customer_required';
  if (!/^01[0125]\d{8}$/.test(c.phone || '') || (c.phone_extra && !/^01[0125]\d{8}$/.test(c.phone_extra))) return 'invalid_phone';
  if (!deliveryMap(c)) return 'location_required';
  if (!Array.isArray(o.items) || !o.items.length) return 'items_required';
  if (['cod', 'instapay', 'vodafone', 'kashier'].indexOf(o.payment) < 0) return 'invalid_payment';
  if (o.payment === 'kashier' && !kashierReady()) return 'online_payment_unavailable';
  if ((o.payment === 'instapay' || o.payment === 'vodafone') && !/^data:image\/(jpeg|png|webp);base64,/.test(String((o.transfer || {}).data || ''))) return 'transfer_proof_required';
  if (o.items.some(function(i) { return i.custom || i.slug === 'custom'; }) && o.payment === 'cod') return 'custom_prepayment_required';
  return '';
}

function saveOrder(o) {
  const res = saveOrderRow(o);
  if (res.ok && res.startDesign) {
    // custom canvas + a transfer screenshot that passed every check → start the print design now (printing still needs the owner)
    try { autoDesign(sheet(book(), 'Orders', ORDERS_HEADERS), o.id, 'screenshot'); } catch (err) {}
  }
  delete res.startDesign;
  return res;
}

function saveOrderRow(o, opt) {
  opt = opt || {};
  const invalid = opt.force ? '' : validateOrder(o);
  if (invalid) return { ok: false, error: invalid };
  // Automatic check of the transfer screenshot (OCR + duplicate detection). Clear junk is refused at checkout.
  let proofCheck = null;
  if (o.transfer && o.transfer.data && !findRow(sheet(book(), 'Orders', ORDERS_HEADERS), o.id)) {
    proofCheck = checkProof(o);
    if (proofCheck.level === 'reject') return { ok: false, error: 'proof_rejected' };
  }
  const lock = LockService.getScriptLock();
  const locked = lock.tryLock(30000); // if the dashboard holds the lock for long, save anyway (appendRow is atomic)
  try {
    const ss = book();
    const orders = sheet(ss, 'Orders', ORDERS_HEADERS);
    const items = sheet(ss, 'Order items', ITEMS_HEADERS);
    if (findRow(orders, o.id)) return { ok: true, id: o.id, duplicate: true };
    // Same customer sending the same order again within 30 minutes (e.g. the page looked stuck and they tapped again):
    // keep one order and give them its number instead of creating a double.
    if (!opt.force) { const twin = findTwin(orders, o); if (twin) {
      try { const tr = findRow(orders, twin), nt = orders.getRange(tr, C['Internal notes'] + 1); nt.setValue((String(nt.getValue() || '') + '\n🔁 ' + Utilities.formatDate(new Date(), 'Africa/Cairo', 'dd/MM HH:mm') + ': العميل بعت نفس الطلب تاني (' + o.id + ') — اتحسب أوردر واحد بس').trim()); } catch (e) {}
      return { ok: true, id: twin, duplicate_of: twin };
    } }

    const when = new Date(o.created || Date.now());
    const month = Utilities.formatDate(when, 'Africa/Cairo', 'yyyy-MM');
    const thumbs = {};
    (o.items || []).forEach(function (i) { if (i.thumb) thumbs[i.key] = i.thumb; });

    // customer photos → Drive (private to the owner)
    const links = [], ids = [], thumbList = [];
    (o.photos || []).forEach(function (p, n) {
      try {
        const m = String(p.data).match(/^data:(.+?);base64,(.*)$/);
        if (!m) return;
        const ext = (m[1].split('/')[1] || 'jpg').replace('jpeg', 'jpg');
        const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], o.id + '-' + (n + 1) + '.' + ext);
        const file = folder().createFile(blob);
        file.setDescription('NAY ART order ' + o.id + ' – ' + ((o.customer || {}).name || ''));
        links.push(file.getUrl()); ids.push(file.getId()); thumbList.push(thumbs[p.key] || '');
      } catch (err) {
        links.push('Photo failed: ' + err);
      }
    });

    // transfer screenshot (InstaPay / Vodafone Cash) → Drive
    let proofId = '', proofLink = '';
    if (o.transfer && o.transfer.data) {
      try {
        const pm = String(o.transfer.data).match(/^data:(image\/(?:jpeg|png|webp));base64,(.*)$/);
        if (pm && pm[2].length < 8000000) {
          const pf = folder().createFile(Utilities.newBlob(Utilities.base64Decode(pm[2]), pm[1], o.id + '-transfer.' + (pm[1].split('/')[1] === 'jpeg' ? 'jpg' : pm[1].split('/')[1])));
          pf.setDescription('NAY ART transfer proof ' + o.id);
          proofId = pf.getId(); proofLink = pf.getUrl();
        }
      } catch (err) { proofLink = 'Proof failed: ' + err; }
    }

    const c = o.customer || {};
    const s = o.source || {};
    const units = (o.items || []).reduce(function (n, i) { return n + Number(i.qty || 0); }, 0);
    const itemText = (o.items || []).map(function (i) { return i.name + ' (' + (i.display || i.option) + ') × ' + i.qty; }).join('\n');
    const hasCustom = (o.items || []).some(function (i) { return i.custom || i.slug === 'custom'; });
    const cleanItems = (o.items || []).map(function (i) { const c = { name: i.name, option: i.display || i.option, qty: i.qty, price: i.price, line: i.line, custom: !!i.custom || i.slug === 'custom', note: i.note || '' }; const cr = cleanCrop(i.crop); if (cr) c.crop = cr; const mk = cleanMimiKey(i.mimi_key); if (mk) c.mimi_key = mk; return c; });

    const row = new Array(ORDERS_HEADERS.length).fill('');
    row[C['Date']] = when; row[C['Order ID']] = o.id; row[C['Status']] = STATUSES[0];
    row[C['Name']] = c.name || ''; row[C['Phone']] = "'" + (c.phone || ''); row[C['Governorate']] = c.city || ''; row[C['Address']] = c.address || '';
    row[C['Payment']] = o.payment_label || o.payment || ''; row[C['Items']] = itemText; row[C['Units']] = units;
    row[C['Subtotal (EGP)']] = Number(o.subtotal || 0); row[C['Delivery (EGP)']] = Number(o.delivery || 0); row[C['Total (EGP)']] = Number(o.total || 0);
    row[C['Custom photos']] = links.join('\n'); row[C['Customer notes']] = c.notes || ''; row[C['Last update']] = new Date();
    row[C['Language']] = o.lang || ''; row[C['Source']] = s.utm_source || (s.fbclid ? 'facebook' : s.gclid ? 'google' : s.via && s.via !== 'direct' ? String(s.via).slice(0, 60) : '');
    row[C['Medium']] = s.utm_medium || ''; row[C['Campaign']] = s.utm_campaign || ''; row[C['Landing page']] = s.landing || ''; row[C['Referrer']] = s.referrer || '';
    row[C['Items JSON']] = JSON.stringify(cleanItems); row[C['Photo IDs']] = ids.join(','); row[C['Thumbs']] = JSON.stringify(thumbList).slice(0, 49000);
    row[C['Additional phone']] = c.phone_extra ? "'" + c.phone_extra : '';
    row[C['Delivery latitude']] = c.location ? c.location.lat : ''; row[C['Delivery longitude']] = c.location ? c.location.lng : '';
    row[C['Delivery map']] = deliveryMap(c);
    if (o.wheel && o.wheel.slug) row[C['Internal notes']] = '🎡 خصم عجلة الحظ: ' + String(o.wheel.slug).slice(0, 60) + ' بـ' + Number(o.wheel.price || 0) + ' بدل ' + Number(o.wheel.was || 0);
    else if (o.wheel && (o.wheel.type === 'bogo50' || o.wheel.type === 'b2g1')) row[C['Internal notes']] = '🎡 عجلة الحظ: ' + (o.wheel.type === 'bogo50' ? 'التانية بخصم 50%' : 'اشتري 2 والتالتة هدية') + ' — خصم ' + Number(o.wheel.discount || 0) + ' ج (الإجمالي بعد الخصم)';
    row[C['Payment status']] = o.payment === 'kashier' ? 'Awaiting online payment' : proofId ? 'Transfer submitted' : hasCustom ? 'Awaiting full payment' : 'Unconfirmed';
    row[C['Transfer proof']] = proofId; row[C['Transfer ref']] = String((o.transfer || {}).ref || '').slice(0, 60);
    if (proofCheck) { row[C['Transfer hash']] = proofCheck.hash; row[C['Proof check']] = proofCheck.level + (proofCheck.reasons.length ? ': ' + proofCheck.reasons.join(' · ') : proofCheck.hold ? ': ' + proofCheck.hold : ''); }
    orders.appendRow(row);
    // the order is saved now: nothing after this line may turn it into an error for the customer
    try {
      (o.items || []).forEach(function (i) {
        items.appendRow([when, o.id, month, i.name, i.display || i.option, i.qty, i.price, i.line, i.note || '']);
      });
      updateMonthly(ss);
    } catch (err) { console.error('order items ' + o.id + ': ' + err); }

    let startDesign = false;
    try { startDesign = hasCustom && !!proofCheck && proofCheck.auto === true && mimiReady() && cfg('MIMI_AUTO') !== 'no'; } catch (err) {}
    if (!opt.force) { try { messageCustomer(o, hasCustom); } catch (err) { console.error('customer msg ' + o.id + ': ' + err); waLog(o.id, (o.customer || {}).phone, false, 'error: ' + err); } }
    try { notifyOwner(o, itemText, hasCustom, links, proofLink, proofCheck, startDesign); } catch (err) { console.error('notify ' + o.id + ': ' + err); }
    if (o.payment === 'kashier' && !opt.force) {
      const pay = kashierSession(o.id, o.id, Number(o.total || 0), o.lang, (o.customer || {}).phone);
      if (pay.url) setOrderField(orders, o.id, { 'Kashier session': pay.sessionId });
      return { ok: true, id: o.id, payUrl: pay.url || '', payError: pay.error || '' };
    }
    return { ok: true, id: o.id, startDesign: startDesign };
  } finally {
    if (locked) lock.releaseLock();
  }
}

/** An order from the same phone with the same paintings, placed in the last 30 minutes and still new → its id. */
function findTwin(sh, o) {
  const last = sh.getLastRow(); if (last < 2) return '';
  const n = Math.min(60, last - 1), rows = sh.getRange(last - n + 1, 1, n, ORDERS_HEADERS.length).getValues();
  const phone = String((o.customer || {}).phone || '').replace(/[^\d]/g, '').slice(-10);
  const sig = function (list) { return (list || []).map(function (i) { return [String(i.name || '').trim().toLowerCase(), String(i.display || i.option || '').trim().toLowerCase(), Number(i.qty || 0)].join('|'); }).sort().join('#'); };
  const mine = sig(o.items), now = Date.now();
  for (let i = rows.length - 1; i >= 0; i--) {
    const v = rows[i], when = v[C['Date']] instanceof Date ? v[C['Date']].getTime() : Date.parse(v[C['Date']]);
    if (!when || now - when > 30 * 60e3) continue;
    if (String(v[C['Phone']]).replace(/[^\d]/g, '').slice(-10) !== phone || v[C['Status']] !== STATUSES[0]) continue;
    let items = []; try { items = JSON.parse(v[C['Items JSON']] || '[]'); } catch (e) {}
    if (sig(items) === mine && Number(v[C['Total (EGP)']]) === Number(o.total || 0)) return String(v[C['Order ID']]);
  }
  return '';
}

/* ---------------- WhatsApp to the customer: confirm / cancel / change the address ---------------- */
// Right after an order is saved, the customer gets a WhatsApp message (TextMeBot, from the number connected to it)
// with 3 links to nayarts.com/o/ — confirm the order, change the address, or cancel. The link carries a signed key,
// so nobody can open or change someone else's order. Script property CUSTOMER_WHATSAPP = off stops these messages.
function orderKey(id) {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('ORDER_LINK_SECRET');
  if (!secret) { secret = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('ORDER_LINK_SECRET', secret); }
  const sig = Utilities.computeHmacSha256Signature(String(id), secret);
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '').slice(0, 22);
}
function orderLink(o, action) {
  const base = String(cfg('SITE_URL') || 'https://nayarts.com').replace(/\/$/, '') + (o.lang === 'ar' ? '/ar' : '') + '/o/';
  return base + '?id=' + encodeURIComponent(o.id) + '&k=' + orderKey(o.id) + (action ? '&a=' + action : '');
}
const WA_LOG_HEADERS = ['Time', 'Order', 'To', 'Sent', 'TextMeBot reply'];
/** Arabic/Persian digits → 0-9, then Egyptian mobile in 2010xxxxxxxx form ('' if it is not one). */
function egMobile(phone) {
  const p = String(phone || '').replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); }).replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
    .replace(/[^\d]/g, '').replace(/^00/, '').replace(/^0/, '20').replace(/^(?!20)/, '20');
  return /^201[0125]\d{8}$/.test(p) ? p : '';
}
function waLog(tag, to, ok, reply) {
  try { const sh = sheet(book(), 'WhatsApp log', WA_LOG_HEADERS); sh.appendRow([new Date(), tag || '', "'" + to, ok ? 'yes' : 'NO', String(reply || '').slice(0, 300)]); } catch (e) {}
}
/** Sends through TextMeBot; waits and retries when it asks to slow down (two messages per order go out back to back). */
function sendWhatsAppTo(phone, text, tag) {
  const key = cfg('TEXTMEBOT_KEY'); if (!key) return false;
  const lid = /^\d{6,20}@lid$/.test(String(phone || '')) ? String(phone) : ''; // WhatsApp hidden-number id (reply into that chat)
  const p = lid || egMobile(phone);
  if (!p) { waLog(tag, phone, false, 'not an Egyptian mobile number'); return false; }
  let body = '', code = 0;
  for (let n = 0; n < 3; n++) {
    if (n) Utilities.sleep(7000);
    try {
      const r = UrlFetchApp.fetch('https://api.textmebot.com/send.php?recipient=' + (lid ? encodeURIComponent(lid) : '%2B' + p) + '&apikey=' + encodeURIComponent(key) + '&text=' + encodeURIComponent(text), { muteHttpExceptions: true });
      code = r.getResponseCode(); body = String(r.getContentText() || '').split(key).join('').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    } catch (err) { code = 0; body = String(err); }
    console.log('TextMeBot to +' + p + ': HTTP ' + code + ' ' + body);
    const ok = code > 0 && code < 300 && /success/i.test(body) && !/error|invalid|not (allowed|registered|connected)|disconnected|expired|trial period is over/i.test(body);
    if (ok) { waLog(tag, p, true, body); return true; }
    if (!/wait|too many|try again|seconds|busy|queue|limit/i.test(body) && code !== 429 && code !== 0) break; // a real failure: retrying will not help
  }
  waLog(tag, p, false, 'HTTP ' + code + ' ' + body);
  return false;
}
/** Run from the editor: sends a test WhatsApp (to TEST_PHONE, else the owner's WHATSAPP_PHONE) and logs TextMeBot's answer. */
function testCustomerWhatsApp() {
  const phone = String(cfg('TEST_PHONE') || cfg('WHATSAPP_PHONE') || '');
  console.log('Test to ' + phone + ' – TEXTMEBOT_KEY set: ' + !!cfg('TEXTMEBOT_KEY'));
  const ok = sendWhatsAppTo(phone, '✅ تجربة من NAY ART: رسايل الواتساب للعملاء شغالة.\n' + DASHBOARD_URL);
  console.log('sent ok: ' + ok);
}
/** TextMeBot connection page (status + QR to link the WhatsApp number), fetched on the server so the key never reaches the browser. */
function whatsappStatus() {
  const key = cfg('TEXTMEBOT_KEY'); if (!key) return { ok: false, error: 'no_key' };
  const r = UrlFetchApp.fetch('https://api.textmebot.com/status.php?apikey=' + encodeURIComponent(key), { muteHttpExceptions: true, followRedirects: true });
  const html = String(r.getContentText() || '').split(key).join('');
  const imgs = (html.match(/<img[^>]+src=["']([^"']+)["']/gi) || []).map(function (t) { return t.replace(/^.*src=["']/i, '').replace(/["']$/, ''); });
  const full = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const connected = /DB Status:\s*Connected/i.test(full) && /subscription is active/i.test(full);
  const text = full.slice(0, 400);
  return { ok: true, code: r.getResponseCode(), text: text, images: imgs.slice(0, 3).map(function (u) { return u.indexOf('data:') === 0 ? u : (u.indexOf('http') === 0 ? u : 'https://api.textmebot.com/' + u.replace(/^\//, '')); }), connected: connected };
}
/** Run from the editor: shows what the TextMeBot connection page says (no key is logged). */
function testWhatsAppStatus() { const s = whatsappStatus(); console.log('HTTP ' + s.code + ' | connected: ' + s.connected + ' | ' + s.text); console.log('images: ' + (s.images || []).map(function (u) { return u.slice(0, 60) + '… (' + u.length + ' chars)'; }).join(' , ')); }
function messageCustomer(o, hasCustom, forceChat) {
  if (String(cfg('CUSTOMER_WHATSAPP') || 'on').toLowerCase() === 'off') return;
  const c = o.customer || {}, ar = o.lang === 'ar', first = String(c.name || '').trim().split(/\s+/)[0] || '';
  const chat = forceChat || (!!cfg('WA_INBOUND_OK') && String(cfg('WA_REPLY_MODE') || 'chat') !== 'links'); // replies come back through the TextMeBot webhook
  const money = function (n) { return ar ? Number(n || 0).toLocaleString('en-US') + ' ج.م' : 'EGP ' + Number(n || 0).toLocaleString('en-US'); };
  const lines = (o.items || []).map(function (i) { return '• ' + i.name + ' (' + (i.display || i.option || '') + ') × ' + i.qty; }).join('\n');
  const text = ar
    ? 'أهلًا ' + first + ' 🤍\nوصلنا طلبك من NAY ART 🎨\nرقم الأوردر: ' + o.id + '\n\n' + lines + '\nالتوصيل: ' + money(o.delivery) + '\nالإجمالي: ' + money(o.total) + '\nالدفع: ' + (o.payment_label || o.payment) +
      '\nالعنوان: ' + (c.city || '') + ' – ' + (c.address || '') + (hasCustom ? '\n\n🎨 هنبعتلك تصميم لوحتك هنا خلال 48 ساعة من تأكيد الدفع، واللوحة بتاخد 10 أيام تنفيذ بعد اعتمادك للتصميم.' : '') +
      (chat ? '\n\nرُد على الرسالة دي برقم واحد بس 👇\n1️⃣  تأكيد الأوردر\n2️⃣  تعديل العنوان\n3️⃣  إلغاء الأوردر' : '\n\nمن فضلك أكّد الأوردر بضغطة واحدة:\n✅ تأكيد الأوردر:\n' + orderLink(o, 'confirm') + '\n\n✏️ تعديل العنوان:\n' + orderLink(o, 'edit') + '\n\n❌ إلغاء الأوردر:\n' + orderLink(o, 'cancel')) + '\n\nشكرًا لاختيارك NAY ART ✨'
    : 'Hi ' + first + ' 🤍\nWe received your NAY ART order 🎨\nOrder number: ' + o.id + '\n\n' + lines + '\nDelivery: ' + money(o.delivery) + '\nTotal: ' + money(o.total) + '\nPayment: ' + (o.payment_label || o.payment) +
      '\nAddress: ' + (c.city || '') + ' – ' + (c.address || '') + (hasCustom ? '\n\n🎨 We will send your canvas design here within 48 hours of payment confirmation; production takes 10 days after you approve the design.' : '') +
      (chat ? '\n\nReply to this message with one number 👇\n1️⃣  Confirm the order\n2️⃣  Change the address\n3️⃣  Cancel the order' : '\n\nPlease confirm your order with one tap:\n✅ Confirm the order:\n' + orderLink(o, 'confirm') + '\n\n✏️ Change the address:\n' + orderLink(o, 'edit') + '\n\n❌ Cancel the order:\n' + orderLink(o, 'cancel')) + '\n\nThank you for choosing NAY ART ✨';
  return sendWhatsAppTo(c.phone, text, o.id);
}
/* ---------- customer replies inside the WhatsApp chat (TextMeBot webhook) ---------- */
const EXEC_URL = 'https://script.google.com/macros/s/AKfycbxR7_09rc82jUX4oQgKoIFSWtoYr6ms234x_rBclJmon0jzfWTj2Lg2nFrKDFO0mmIO/exec';
function waHookSecret() {
  let k = cfg('WA_HOOK_SECRET');
  if (!k) { k = Utilities.getUuid().replace(/-/g, ''); PropertiesService.getScriptProperties().setProperty('WA_HOOK_SECRET', k); }
  return k;
}
function waHookUrl() { return EXEC_URL + '?wh=' + waHookSecret(); }
/** Arabic digits → 0-9, lower case, emoji/punctuation dropped. */
function waNorm(t) {
  return String(t || '').replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); }).replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase().replace(/[^\w\u0600-\u06FF\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function waIntent(t) {
  const n = waNorm(t);
  if (/^1$|^1 |تاكيد|^اكد|اكدت|confirm|^yes$|^ok$|^تمام$|^موافق/.test(n)) return 'confirm';
  if (/^2$|^2 |تعديل|غير العنوان|change|edit|address/.test(n)) return 'edit';
  if (/^3$|^3 |الغاء|الغي|cancel/.test(n)) return 'cancel';
  if (/^(نعم|ايوه|اه|yes|y)$/.test(n)) return 'yes';
  if (/^(لا|no|n|لأ)$/.test(n)) return 'no';
  return '';
}
/** The customer's newest order (by phone), with its row and values. */
function waFindOrder(phone) {
  const sh = sheet(book(), 'Orders', ORDERS_HEADERS), last = sh.getLastRow(); if (last < 2) return null;
  const n = Math.min(400, last - 1), first = last - n + 1;
  const vals = sh.getRange(first, 1, n, ORDERS_HEADERS.length).getValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    if (egMobile(String(vals[i][C['Phone']]).replace(/^'/, '')) === phone) {
      if (Date.now() - new Date(vals[i][0]).getTime() > 30 * 86400e3) return null;
      return { sh: sh, r: first + i, v: vals[i], id: String(vals[i][C['Order ID']]) };
    }
  }
  return null;
}
function waInbound(e) {
  if (String(e.parameter.wh) !== cfg('WA_HOOK_SECRET')) return { ok: false };
  const raw = String((e.postData && e.postData.contents) || '').slice(0, 400);
  let d = {}; try { d = JSON.parse(raw); } catch (err) { d = e.parameter || {}; }
  if (d && d.data && typeof d.data === 'object') d = d.data; // some senders wrap the message
  if (cfg('WA_HOOK_DEBUG') !== 'off') waLog('hook raw', String(d.from || ''), 'in', (e.postData ? e.postData.type + ' ' : '') + raw);
  const btn = d.button || d.buttonReply || {};
  const chat = String(d.from || '').trim(), msg = String(d.message || d.text || d.button_text || d.selectedButtonText || btn.text || btn.title || d.selectedButtonId || btn.id || '').slice(0, 500);
  const from = /@lid$/.test(chat) ? (egMobile(d.from_pn || d.phone || d.from_number || '') || chat) : egMobile(chat);
  if (!from || !msg || from === egMobile(d.to) || String(d.from_me || d.fromMe || '') === 'true') return { ok: true }; // ignore our own messages / pings
  if (!cfg('WA_INBOUND_OK')) PropertiesService.getScriptProperties().setProperty('WA_INBOUND_OK', new Date().toISOString()); // a real customer message came through
  return { ok: true, handled: waHandle(from, msg, String(d.from_name || '')) };
}
const WA_CONTACT_HEADERS = ['WhatsApp id', 'Phone', 'WhatsApp name', 'Linked', 'How'];
function waContactPhone(id) {
  const sh = book().getSheetByName('WhatsApp contacts'); if (!sh || sh.getLastRow() < 2) return '';
  const hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
  return hit ? String(sh.getRange(hit.getRow(), 2).getValue()).replace(/^'/, '') : '';
}
function waLink(id, phone, name, how) { sheet(book(), 'WhatsApp contacts', WA_CONTACT_HEADERS).appendRow([id, "'" + phone, name || '', new Date(), how]); }
/** A recent open order whose customer first name matches the WhatsApp name (only when exactly one does). */
function waMatchByName(name) {
  const first = waNorm(name).split(' ')[0]; if (!first || first.length < 2) return '';
  const sh = sheet(book(), 'Orders', ORDERS_HEADERS), last = sh.getLastRow(); if (last < 2) return '';
  const n = Math.min(150, last - 1), vals = sh.getRange(last - n + 1, 1, n, ORDERS_HEADERS.length).getValues(), hits = {};
  vals.forEach(function (v) {
    if (Date.now() - new Date(v[0]).getTime() > 4 * 86400e3 || LOCKED_FOR_CUSTOMER.indexOf(v[C['Status']]) >= 0) return;
    if (waNorm(v[C['Name']]).split(' ')[0] === first) hits[egMobile(String(v[C['Phone']]).replace(/^'/, ''))] = 1;
  });
  const phones = Object.keys(hits).filter(Boolean);
  return phones.length === 1 ? phones[0] : '';
}
function waHandle(chat, msg, name) {
  const cache = CacheService.getScriptCache(), ck = 'wa:' + chat, pending = cache.get(ck) || '';
  const intent = waIntent(msg);
  if (/^(test|تجربه)$/i.test(waNorm(msg))) { waLog('in', chat, 'in', msg); sendWhatsAppTo(chat, '✅ ردود العملاء على الواتساب متوصلة بالداشبورد.', 'hook test'); return 'test'; }
  // WhatsApp may hide the number (…@lid): link that id to a customer once (saved link → name match → ask for the number)
  let from = /@lid$/.test(chat) ? waContactPhone(chat) : chat, how = '';
  if (!from) { const typed = egMobile((waNorm(msg).match(/(?:\+?20|0)?1[0125]\d{8}/) || [''])[0]); if (typed && waFindOrder(typed)) { from = typed; how = 'typed'; } }
  if (!from && intent) { const byName = waMatchByName(name); if (byName) { from = byName; how = 'name'; } }
  if (from && how) { waLink(chat, from, name, how); if (how === 'typed') cache.remove(ck); }
  if (!from) {
    waLog('in', chat, 'in', msg);
    if (intent || pending === 'phone') { cache.put(ck, 'phone', 3600); sendWhatsAppTo(chat, 'عشان نوصل لأوردرك 🙏 ابعت رقم الموبايل اللي طلبت بيه.\nTo find your order, please send the mobile number you ordered with.', 'ask phone'); return 'ask_phone'; }
    return 'unknown';
  }
  if (how === 'typed') {
    const fo = waFindOrder(from), arT = String(fo.v[C['Language']] || 'ar') !== 'en';
    sendWhatsAppTo(chat, arT ? 'تمام 🤍 لقينا أوردرك ' + fo.id + '.\nابعت 1 للتأكيد، 2 لتعديل العنوان، 3 للإلغاء.' : 'Found it 🤍 order ' + fo.id + '.\nSend 1 to confirm, 2 to change the address, 3 to cancel.', fo.id + ' reply');
    return 'linked';
  }
  const f = waFindOrder(from);
  if (!f) { waLog('in', chat, 'in', msg); return 'no_order'; }
  const ar = String(f.v[C['Language']] || 'ar') !== 'en', id = f.id, status = f.v[C['Status']];
  const say = function (a, en) { sendWhatsAppTo(chat, ar ? a : en, id + ' reply'); };
  const act = function (action, extra) { const x = { id: id, k: orderKey(id), action: action }; Object.keys(extra || {}).forEach(function (k) { x[k] = extra[k]; }); return orderAction(x); };
  waLog('in ' + id, chat, 'in', msg);
  // the reason for a cancellation (first message after cancelling)
  if (pending.indexOf('reason:') === 0 && !intent) {
    cache.remove(ck);
    const rid = pending.slice(7), rr = findRow(f.sh, rid) || f.r, nc = f.sh.getRange(rr, C['Internal notes'] + 1);
    nc.setValue((String(nc.getValue() || '') + '\n💬 سبب الإلغاء: ' + msg.slice(0, 300)).trim().slice(0, 4000));
    sendWhatsApp('💬 سبب إلغاء الأوردر ' + rid + ' (' + (f.v[C['Name']] || '') + '):\n' + msg.slice(0, 300) + '\n' + DASHBOARD_URL);
    say('شكرًا إنك قولتلنا 🤍 لو حبيت تطلب تاني في أي وقت: nayarts.com', 'Thanks for letting us know 🤍 You can order again anytime at nayarts.com');
    return 'reason';
  }
  // waiting for the new address
  if (pending === 'address' && waNorm(msg).length >= 8) {
    cache.remove(ck);
    const res = act('address', { address: msg, city: String(f.v[C['Governorate']] || '') });
    if (res.ok) say('✏️ تم تعديل العنوان لـ:\n' + msg.replace(/\s+/g, ' ').trim() + '\n\nلو محتاج تغيّر حاجة تانية ابعت 2.', '✏️ Address updated to:\n' + msg.replace(/\s+/g, ' ').trim() + '\n\nSend 2 to change it again.');
    else say('معلش، مقدرناش نعدّل العنوان دلوقتي (الأوردر بقى ' + status + '). هنكلمك هنا.', 'Sorry, the address can no longer be changed (order is ' + status + '). We will message you here.');
    return 'address';
  }
  if (pending === 'cancel' && (intent === 'yes' || intent === 'cancel')) {
    cache.remove(ck);
    const res = act('cancel', { reason: 'من شات الواتساب' });
    if (res.ok) say('❌ تم إلغاء الأوردر ' + id + '.\nلو غيّرت رأيك اطلب تاني من nayarts.com 🤍', '❌ Order ' + id + ' is cancelled.\nIf you change your mind, order again at nayarts.com 🤍');
    else say('الأوردر مينفعش يتلغي دلوقتي (حالته: ' + status + '). هنكلمك هنا.', 'This order can no longer be cancelled (status: ' + status + '). We will message you here.');
    return 'cancel';
  }
  if (pending === 'cancel' && intent === 'no') { cache.remove(ck); say('تمام 🤍 الأوردر لسه شغال.', 'Great 🤍 your order stays active.'); return 'keep'; }
  if (LOCKED_FOR_CUSTOMER.indexOf(status) >= 0 && intent && intent !== 'yes' && intent !== 'no') {
    say(status === 'ملغي' ? 'الأوردر ' + id + ' ملغي. لو عايز تطلب تاني: nayarts.com' : 'الأوردر ' + id + ' بقى «' + status + '»، فمينفعش يتعدّل من هنا. هنرد عليك هنا حالًا.', status === 'ملغي' ? 'Order ' + id + ' is cancelled. To order again: nayarts.com' : 'Order ' + id + ' is already in progress, so it can no longer be changed here. We will reply to you shortly.');
    return 'locked';
  }
  if (intent === 'confirm') {
    const res = act('confirm');
    if (res.ok) { say('✅ شكرًا! أكّدنا الأوردر ' + id + '.\nهنبلغك هنا أول ما يتشحن 🚚', '✅ Thank you! Order ' + id + ' is confirmed.\nWe will let you know here as soon as it ships 🚚'); sendWhatsApp('✅ العميل أكّد الأوردر ' + id + '\n' + (f.v[C['Name']] || '') + '\n' + DASHBOARD_URL); }
    return 'confirm';
  }
  if (intent === 'edit') {
    cache.put(ck, 'address', 3600);
    say('ابعت العنوان الجديد بالتفصيل في رسالة واحدة ✏️\n(المنطقة – الشارع – رقم العمارة – الدور – الشقة – علامة مميزة)', 'Send the new address in one message ✏️\n(area – street – building – floor – apartment – landmark)');
    return 'ask_address';
  }
  if (intent === 'cancel') {
    const res = act('cancel', { reason: 'من شات الواتساب' });
    if (!res.ok) { say('الأوردر مينفعش يتلغي دلوقتي (حالته: ' + status + '). هنكلمك هنا.', 'This order can no longer be cancelled (status: ' + status + '). We will message you here.'); return 'locked'; }
    cache.put(ck, 'reason:' + id, 86400);
    say('❌ تم إلغاء الأوردر ' + id + '.\nممكن تقولنا سبب الإلغاء؟ رأيك بيفرق معانا 🤍', '❌ Order ' + id + ' is cancelled.\nCould you tell us why you cancelled? Your feedback matters to us 🤍');
    return 'cancel';
  }
  return 'free_text'; // anything else stays in the chat for the team to answer
}
/** Run from the editor: replies into the chat of the last person who messaged the webhook (checks that hidden-number chats can be answered). */
function testReplyLastSender() {
  const sh = book().getSheetByName('WhatsApp log'); const v = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().reverse();
  const row = v.filter(function (r) { return r[1] === 'hook raw'; })[0]; if (!row) { console.log('no incoming message yet'); return; }
  const to = String(row[2]).replace(/^'/, ''); console.log('reply to ' + to.replace(/\d{6}(?=\d{2}@)/, '******'));
  console.log('sent ok: ' + sendWhatsAppTo(to, '✅ تجربة رد من NAY ART على الشات.', 'reply test'));
}
/** Run from the editor: last lines of the "WhatsApp log" sheet + webhook state. */
function waDebug() {
  console.log('replies active since: ' + (cfg('WA_INBOUND_OK') || 'never'));
  const sh = book().getSheetByName('WhatsApp log'); if (!sh || sh.getLastRow() < 2) { console.log('no log yet'); return; }
  const n = Math.min(8, sh.getLastRow() - 1);
  sh.getRange(sh.getLastRow() - n + 1, 1, n, 5).getValues().forEach(function (r) { console.log(Utilities.formatDate(new Date(r[0]), 'Africa/Cairo', 'HH:mm:ss') + ' | ' + r[1] + ' | ' + String(r[2]).replace(/\d{5}(\d{2})$/, '*****$1') + ' | ' + r[3] + ' | ' + String(r[4]).slice(0, 200)); });
}
/** Run from the editor: shows the link to paste into TextMeBot's webhook page. */
function showWhatsAppHook() { console.log('Webhook URL: ' + waHookUrl() + '\nreplies active: ' + !!cfg('WA_INBOUND_OK')); }

/** Rebuilds an order from its sheet row (for re-sending the customer message). */
function orderFromRow(v) {
  const H = {}; ORDERS_HEADERS.forEach(function (h, i) { H[h] = v[i]; });
  let items = []; try { items = JSON.parse(H['Items JSON'] || '[]'); } catch (e) {}
  return { id: String(H['Order ID']), lang: String(H['Language'] || 'ar'), payment_label: H['Payment'], delivery: H['Delivery (EGP)'], total: H['Total (EGP)'],
    items: items.map(function (i) { return { name: i.name, display: i.option, qty: i.qty, custom: i.custom }; }),
    customer: { name: H['Name'], phone: String(H['Phone'] || '').replace(/^'/, ''), city: H['Governorate'], address: H['Address'] } };
}
/** Re-sends the confirmation WhatsApp for one order id (or, with no id, for the newest orders that never got one). */
function resendCustomerMessage(id) {
  const ss = book(), sh = sheet(ss, 'Orders', ORDERS_HEADERS);
  const ids = id ? [String(id)] : (function () {
    const log = ss.getSheetByName('WhatsApp log'), sent = {};
    if (log && log.getLastRow() > 1) log.getRange(2, 1, log.getLastRow() - 1, 4).getValues().forEach(function (r) { if (r[3] === 'yes') sent[r[1]] = 1; });
    const n = Math.min(5, sh.getLastRow() - 1); if (n < 1) return [];
    return sh.getRange(sh.getLastRow() - n + 1, 1, n, 3).getValues().filter(function (r) { return r[2] === 'جديد' && (Date.now() - new Date(r[0]).getTime()) < 6 * 3600e3 && !sent[r[1]]; }).map(function (r) { return String(r[1]); });
  })();
  ids.forEach(function (oid, n) {
    const r = findRow(sh, oid); if (!r) { console.log(oid + ': not found'); return; }
    if (n) Utilities.sleep(6000);
    const o = orderFromRow(sh.getRange(r, 1, 1, ORDERS_HEADERS.length).getValues()[0]);
    const ok = messageCustomer(o, o.items.some(function (i) { return i.custom; }));
    console.log(oid + ' (' + o.customer.name + '): ' + (ok ? 'sent ✓' : 'NOT sent – see the "WhatsApp log" sheet'));
  });
  if (!ids.length) console.log('no recent order without a message');
}
/** Today's orders that should get the confirmation message (open, not a repeat of an earlier one, not already messaged today). */
function todayOrdersToMessage() {
  const ss = book(), sh = sheet(ss, 'Orders', ORDERS_HEADERS), last = sh.getLastRow(); if (last < 2) return [];
  const day = Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd'), sent = {};
  const log = ss.getSheetByName('WhatsApp log');
  if (log && log.getLastRow() > 1) log.getRange(2, 1, log.getLastRow() - 1, 4).getValues().forEach(function (r) { if (r[3] === 'yes' && Utilities.formatDate(new Date(r[0]), 'Africa/Cairo', 'yyyy-MM-dd') === day) sent[r[1]] = 1; });
  const n = Math.min(120, last - 1), vals = sh.getRange(last - n + 1, 1, n, ORDERS_HEADERS.length).getValues(), seen = {}, out = [];
  vals.forEach(function (v) {
    if (Utilities.formatDate(new Date(v[0]), 'Africa/Cairo', 'yyyy-MM-dd') !== day) return;
    const o = orderFromRow(v), key = egMobile(o.customer.phone) + '|' + v[C['Items']];
    let why = '';
    if (LOCKED_FOR_CUSTOMER.indexOf(v[C['Status']]) >= 0) why = 'status ' + v[C['Status']];
    else if (seen[key]) why = 'repeat of ' + seen[key];
    else if (sent[o.id]) why = 'already messaged today';
    else if (!egMobile(o.customer.phone)) why = 'bad phone';
    seen[key] = seen[key] || o.id;
    out.push({ o: o, skip: why, time: Utilities.formatDate(new Date(v[0]), 'Africa/Cairo', 'HH:mm') });
  });
  return out;
}
/** Run from the editor: lists who would get today's message (sends nothing). */
function previewTodayMessages() { todayOrdersToMessage().forEach(function (x) { console.log(x.time + ' ' + x.o.id + ' ' + x.o.customer.name + ' → ' + (x.skip ? 'SKIP (' + x.skip + ')' : 'send')); }); }
/** Run from the editor: sends today's open orders the confirmation message with in-chat replies (1 / 2 / 3), 7 s apart. */
function sendTodayMessages() {
  const list = todayOrdersToMessage().filter(function (x) { return !x.skip; });
  list.forEach(function (x, i) {
    if (i) Utilities.sleep(7000);
    const ok = messageCustomer(x.o, x.o.items.some(function (it) { return it.custom; }), true);
    console.log(x.o.id + ' ' + x.o.customer.name + ': ' + (ok ? 'sent ✓' : 'NOT sent'));
  });
  if (!list.length) console.log('nothing to send');
}
/** Run from the editor: re-sends the confirmation WhatsApp for the newest order only. */
function resendNewestOrder() { const sh = sheet(book(), 'Orders', ORDERS_HEADERS); resendCustomerMessage(String(sh.getRange(sh.getLastRow(), 2).getValue())); }
/** Run from the editor: shows the last 3 orders and whether each phone is a valid Egyptian mobile (sends nothing). */
function lastOrdersCheck() {
  const sh = sheet(book(), 'Orders', ORDERS_HEADERS), n = Math.min(3, sh.getLastRow() - 1);
  sh.getRange(sh.getLastRow() - n + 1, 1, n, ORDERS_HEADERS.length).getValues().forEach(function (v) {
    const o = orderFromRow(v); console.log(o.id + ' | ' + v[0] + ' | status ' + v[2] + ' | lang ' + o.lang + ' | phone ok: ' + !!egMobile(o.customer.phone) + ' | items ' + o.items.length);
  });
}
function orderForKey(d) {
  const id = String(d.id || ''), k = String(d.k || '');
  if (!/^NA-[\w-]{4,30}$/.test(id) || !k || k !== orderKey(id)) return null;
  const sh = sheet(book(), 'Orders', ORDERS_HEADERS), r = findRow(sh, id);
  if (!r) return null;
  return { sh: sh, r: r, v: sh.getRange(r, 1, 1, ORDERS_HEADERS.length).getValues()[0] };
}
const LOCKED_FOR_CUSTOMER = ['قيد التجهيز', 'تم الشحن', 'تم التسليم', 'ملغي'];
function orderView(d) {
  const f = orderForKey(d); if (!f) return { ok: false, error: 'not_found' };
  const v = f.v; let items = []; try { items = JSON.parse(v[C['Items JSON']] || '[]'); } catch (e) {}
  return { ok: true, order: { id: v[C['Order ID']], name: String(v[C['Name']] || '').split(' ')[0], status: v[C['Status']], city: v[C['Governorate']], address: v[C['Address']],
    items: items.map(function (i) { return { name: i.name, option: i.option, qty: i.qty, line: i.line }; }), delivery: v[C['Delivery (EGP)']], total: v[C['Total (EGP)']], payment: v[C['Payment']],
    paid: v[C['Payment status']] === 'Paid in full', reply: v[C['Customer reply']] || '', locked: LOCKED_FOR_CUSTOMER.indexOf(v[C['Status']]) >= 0 } };
}
function orderAction(d) {
  const lock = LockService.getScriptLock(); lock.tryLock(20000);
  try {
    const f = orderForKey(d); if (!f) return { ok: false, error: 'not_found' };
    const sh = f.sh, r = f.r, v = f.v, status = v[C['Status']], id = v[C['Order ID']];
    const stamp = Utilities.formatDate(new Date(), 'Africa/Cairo', 'dd/MM HH:mm');
    const note = function (line) { sh.getRange(r, C['Internal notes'] + 1).setValue((String(sh.getRange(r, C['Internal notes'] + 1).getValue() || '') + '\n' + line).trim().slice(0, 4000)); };
    const set = function (h, val) { sh.getRange(r, C[h] + 1).setValue(val); };
    const who = (v[C['Name']] || '') + ' – ' + String(v[C['Phone']]).replace(/^'/, '');
    if (LOCKED_FOR_CUSTOMER.indexOf(status) >= 0) return { ok: false, error: status === 'ملغي' ? 'cancelled' : 'locked' };
    if (d.action === 'confirm') {
      set('Customer reply', '✅ أكّد ' + stamp);
      if (status === 'جديد' && v[C['Payment']] && /cash|نقد|استلام/i.test(v[C['Payment']]) && !/voda|فودافون/i.test(v[C['Payment']])) set('Status', 'تم التأكيد');
      note('✅ ' + stamp + ': العميل أكّد الأوردر من رسالة الواتساب');
    } else if (d.action === 'cancel') {
      set('Customer reply', '❌ ألغى ' + stamp); set('Status', 'ملغي');
      const paid = v[C['Payment status']] === 'Paid in full';
      note('❌ ' + stamp + ': العميل ألغى الأوردر من رسالة الواتساب' + (d.reason ? ' — السبب: ' + String(d.reason).slice(0, 300) : '') + (paid ? ' — ⚠️ الأوردر مدفوع: راجع الاسترداد' : ''));
      sendWhatsApp('❌ العميل ألغى الأوردر ' + id + '\n' + who + (d.reason ? '\nالسبب: ' + String(d.reason).slice(0, 300) : '') + (paid ? '\n⚠️ الأوردر مدفوع — راجع الاسترداد' : '') + '\n' + DASHBOARD_URL);
    } else if (d.action === 'address') {
      const addr = String(d.address || '').replace(/\s+/g, ' ').trim().slice(0, 300), city = String(d.city || '').trim().slice(0, 60);
      if (addr.length < 8 || !city) return { ok: false, error: 'address_required' };
      const old = (v[C['Governorate']] || '') + ' – ' + (v[C['Address']] || '');
      set('Governorate', city); set('Address', addr);
      if (d.notes) set('Customer notes', (String(v[C['Customer notes']] || '') + ' | ' + String(d.notes).slice(0, 300)).replace(/^ \| /, ''));
      const prev = String(v[C['Customer reply']] || '');
      set('Customer reply', (/أكّد/.test(prev) ? prev.replace(/ · ✏️.*$/, '') + ' · ' : '') + '✏️ عدّل العنوان ' + stamp);
      note('✏️ ' + stamp + ': العميل عدّل العنوان من رسالة الواتساب: ' + old + ' ← ' + city + ' – ' + addr);
      sendWhatsApp('✏️ العميل عدّل عنوان الأوردر ' + id + '\n' + who + '\nالعنوان الجديد: ' + city + ' – ' + addr + '\n' + DASHBOARD_URL);
    } else return { ok: false, error: 'bad_action' };
    set('Last update', new Date());
    return orderView(d);
  } finally { try { lock.releaseLock(); } catch (e) {} }
}

/* ---------------- orders that could not be saved: never lose them ---------------- */
// Anything that stops an order from being saved is recorded in "Failed orders" (with the whole order),
// the owner gets a WhatsApp + email alert, and the dashboard shows it with an "add to orders" button.
const FAILED_HEADERS = ['Date', 'Order ID', 'Error', 'Name', 'Phone', 'Total (EGP)', 'Payment', 'Order JSON', 'Status'];
const CUSTOMER_FIXES = ['proof_rejected', 'transfer_proof_required']; // the customer is asked to fix these on the page
function safeSaveOrder(o) {
  let res;
  try { res = saveOrder(o); } catch (err) { res = { ok: false, error: String(err && err.message || err).slice(0, 300) }; }
  if (!res.ok && CUSTOMER_FIXES.indexOf(res.error) < 0) { console.error('order ' + (o && o.id) + ' not saved: ' + res.error); try { recordFailed(o, res.error); } catch (err) { console.error('recordFailed ' + err); } }
  return res;
}
/** The website sends this (without photos) when it could not get the order through after retrying. */
function orderBackup(o) {
  if (!o || !/^NA-[\w-]{4,30}$/.test(String(o.id || ''))) return { ok: false };
  try { if (findRow(sheet(book(), 'Orders', ORDERS_HEADERS), o.id)) return { ok: true, saved: true }; } catch (err) {}
  o.type = 'order'; o.photos = [];
  const res = safeSaveOrder(o);
  if (res.ok && !res.duplicate) {
    const custom = (o.items || []).some(function (i) { return i.custom || i.slug === 'custom'; });
    try { setOrderField(sheet(book(), 'Orders', ORDERS_HEADERS), o.id, { 'Internal notes': '📶 الطلب وصل من النسخة الاحتياطية (النت عند العميل كان ضعيف) — العميل غالبًا بعته على واتساب كمان، متكررش الطلب.' + (custom ? '\n⚠️ صورة العميل ماوصلتش — اطلبها على واتساب.' : '') }); } catch (err) {}
  }
  if (res.ok) markFailed(o.id, 'saved later');
  return res;
}
function recordFailed(o, error) {
  const sh = sheet(book(), 'Failed orders', FAILED_HEADERS), c = o.customer || {};
  const lite = JSON.parse(JSON.stringify(o)); delete lite.photos; if (lite.transfer) lite.transfer = { ref: lite.transfer.ref || '', had_screenshot: !!lite.transfer.data };
  const row = [new Date(), String(o.id || ''), String(error || 'unknown').slice(0, 300), c.name || '', "'" + (c.phone || ''), Number(o.total || 0), o.payment_label || o.payment || '', JSON.stringify(lite).slice(0, 45000), 'new'];
  const r = findFailed(sh, o.id);
  if (r) { sh.getRange(r, 3).setValue(row[2]); return; } // already recorded (the backup after a failed try)
  sh.appendRow(row);
  const msg = '⚠️ *طلب ماتسجلش تلقائيًا على NAY ART*\nرقم الطلب: ' + o.id + '\nالعميل: ' + (c.name || '') + ' – ' + (c.phone || '') + '\nالإجمالي: ' + (o.total || 0) + ' ج.م\nالسبب: ' + row[2] +
    '\n\nالطلب محفوظ — افتح اللوحة ودوس «ضيفه للطلبات»:\n' + DASHBOARD_URL;
  sendWhatsApp(msg);
  try { MailApp.sendEmail(cfg('NOTIFY_EMAIL') || Session.getEffectiveUser().getEmail(), '⚠️ طلب ماتسجلش ' + o.id, msg.replace(/\*/g, '') + '\n\n' + JSON.stringify(lite, null, 2)); } catch (err) {}
}
function findFailed(sh, id) {
  if (!id || sh.getLastRow() < 2) return 0;
  const ids = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]) === String(id)) return i + 2;
  return 0;
}
function markFailed(id, status) {
  try { const sh = book().getSheetByName('Failed orders'); if (!sh) return; const r = findFailed(sh, id); if (r) sh.getRange(r, 9).setValue(status); } catch (err) {}
}
function listFailed(ss) {
  const sh = ss.getSheetByName('Failed orders');
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, FAILED_HEADERS.length).getValues().filter(function (r) { return r[8] === 'new'; }).map(function (r) {
    let o = {}; try { o = JSON.parse(r[7]); } catch (e) {}
    return { date: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), id: r[1], error: r[2], name: r[3], phone: String(r[4]).replace(/^'/, ''), total: r[5], payment: r[6], order: o };
  }).reverse().slice(0, 50);
}
/** Dashboard: add a recorded order to the orders (skips the website checks; the owner reviewed it). */
function importFailed(ss, id) {
  const sh = ss.getSheetByName('Failed orders'), r = sh ? findFailed(sh, id) : 0;
  if (!r) return { ok: false, error: 'not found' };
  let o; try { o = JSON.parse(sh.getRange(r, 8).getValue()); } catch (e) { return { ok: false, error: 'bad_json' }; }
  if (findRow(sheet(ss, 'Orders', ORDERS_HEADERS), id)) { sh.getRange(r, 9).setValue('imported'); return { ok: true, already: true }; }
  o.photos = []; delete o.transfer; o.customer = o.customer || {};
  if (['cod', 'instapay', 'vodafone', 'kashier'].indexOf(o.payment) < 0) o.payment = 'cod';
  if (o.payment === 'kashier') o.payment_label = (o.payment_label || '') + ' (لم يكتمل)';
  let res;
  try { res = saveOrderRow(o, { force: true }); } catch (err) { res = { ok: false, error: String(err).slice(0, 200) }; }
  if (res.ok) sh.getRange(r, 9).setValue('imported');
  return res.ok ? { ok: true } : res;
}

function saveSubscriber(d) {
  const ss = book();
  sheet(ss, 'Subscribers', SUBS_HEADERS).appendRow([new Date(d.created || Date.now()), d.email, d.lang, (d.source && (d.source.utm_source || d.source.referrer)) || '']);
  return { ok: true };
}

/* ---------------- transfer screenshot check ---------------- */

const PROOF_WORDS = /instapay|insta pay|انستا|إنستا|انستاباي|vodafone|فودافون|cash|كاش|transfer|تحويل|حوال|successful|success|completed|بنجاح|ناجح|تمت|تم ال|sent|reference|ref\b|مرجع|egp|جنيه|ج\.م|amount|المبلغ|wallet|محفظ|ipa\b/i;

/** Returns { level: 'ok' | 'warn' | 'bad' | 'reject' | 'unchecked', reasons: [], hash, text }. */
function checkProof(o) {
  const out = { level: 'ok', reasons: [], hash: '', text: '' };
  const m = String((o.transfer || {}).data || '').match(/^data:(image\/(?:jpeg|png|webp));base64,(.*)$/);
  if (!m) return { level: 'reject', reasons: ['ليست صورة'], hash: '', text: '' };
  const bytes = Utilities.base64Decode(m[2]);
  out.hash = hex(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes));

  // the same screenshot or reference number already used on another order
  try {
    const sh = sheet(book(), 'Orders', ORDERS_HEADERS);
    if (sh.getLastRow() > 1) {
      const vals = sh.getRange(2, 1, sh.getLastRow() - 1, ORDERS_HEADERS.length).getValues();
      const ref = String((o.transfer || {}).ref || '').replace(/\s/g, '');
      vals.forEach(function (v) {
        if (String(v[C['Order ID']]) === String(o.id)) return;
        if (v[C['Transfer hash']] && v[C['Transfer hash']] === out.hash) out.reasons.push('نفس صورة التحويل اتبعتت قبل كده في طلب ' + v[C['Order ID']]);
        else if (ref.length >= 4 && String(v[C['Transfer ref']]).replace(/\s/g, '') === ref) out.reasons.push('رقم العملية ده اتستخدم قبل كده في طلب ' + v[C['Order ID']]);
      });
      if (out.reasons.length) out.level = 'bad';
    }
  } catch (err) {}

  let text = '';
  try { text = ocrText(Utilities.newBlob(bytes, m[1] === 'image/webp' ? 'image/jpeg' : m[1], 'proof')); }
  catch (err) { if (out.level === 'ok') { out.level = 'unchecked'; out.reasons.push('تعذّر الفحص الآلي للصورة'); } return out; }
  out.text = text.slice(0, 1500);
  const norm = text.replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); }).replace(/[,٬،]/g, '');
  const digits = norm.replace(/\D/g, '');
  const total = Math.round(Number(o.total || 0));
  const amountOk = total > 0 && new RegExp('(^|[^\\d])' + total + '([.٫]0+)?([^\\d]|$)').test(norm);
  const words = PROOF_WORDS.test(norm);
  const pay = String(cfg('PAY_NUMBER') || '01033668842').replace(/\D/g, '');
  const toOk = pay && (digits.indexOf(pay.slice(1)) >= 0 || norm.indexOf(pay.slice(-4)) >= 0);
  // stronger checks, only used to decide whether work may start automatically
  const low = norm.toLowerCase();
  const toStrong = pay && (digits.indexOf(pay.slice(1)) >= 0 || new RegExp(pay.slice(0, 3) + '[^\\d]{2,8}\\d{0,4}' + pay.slice(-4)).test(norm) ||
    String(cfg('PAY_ALIASES') || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(function (x) { return x.length >= 4; }).some(function (x) { return low.indexOf(x) >= 0; }));
  const dateOk = recentDateIn(low);

  if (!norm.trim() || (!words && !amountOk && !toOk)) {
    out.level = 'reject'; out.reasons.push('الصورة لا تبدو إيصال تحويل');
    return out;
  }
  if (!amountOk) { out.level = 'bad'; out.reasons.push('المبلغ ' + total + ' ج.م مش ظاهر في الصورة'); }
  if (!toOk && out.level === 'ok') { out.level = 'warn'; }
  if (!toOk) out.reasons.push('رقم المحفظة/InstaPay بتاعنا مش ظاهر في الصورة');
  // Only a screenshot that clearly shows a transfer receipt, the exact amount and our number (and was never used before)
  // may start work automatically. Anything less waits for the owner.
  out.auto = out.level === 'ok' && words && amountOk && toStrong && dateOk;
  if (out.level === 'ok' && !out.auto) out.hold = !dateOk ? 'تاريخ التحويل (النهارده أو امبارح) مش واضح في الصورة' : 'رقمنا مش ظاهر كامل في الصورة';
  return out;
}

/** True when the receipt text shows today's or yesterday's date (Cairo), in the usual English/Arabic formats. */
function recentDateIn(low) {
  const t = low.replace(/\s+/g, ' ');
  const EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  for (let back = 0; back <= 1; back++) {
    const d = new Date(Date.now() - back * 864e5);
    const day = Number(Utilities.formatDate(d, 'Africa/Cairo', 'd')), mon = Number(Utilities.formatDate(d, 'Africa/Cairo', 'M')), yr = Utilities.formatDate(d, 'Africa/Cairo', 'yyyy');
    const dd = ('0' + day).slice(-2), mm = ('0' + mon).slice(-2), yy = yr.slice(2);
    const cands = [dd + '/' + mm + '/' + yr, day + '/' + mon + '/' + yr, dd + '-' + mm + '-' + yr, dd + '.' + mm + '.' + yr, yr + '-' + mm + '-' + dd, yr + '/' + mm + '/' + dd,
      dd + '/' + mm + '/' + yy, mm + '/' + dd + '/' + yr, mon + '/' + day + '/' + yr];
    if (cands.some(function (c) { return t.indexOf(c) >= 0; })) return true;
    const en = EN[mon - 1], ar = AR[mon - 1].replace('أ', '[أا]');
    if (new RegExp('(^|\\D)0?' + day + '(st|nd|rd|th)? ?' + en + '[a-z]*\\.?,? ?(' + yr + '|' + yy + ')?').test(t)) return true;
    if (new RegExp(en + '[a-z]*\\.? 0?' + day + '(\\D|$)').test(t)) return true;
    if (new RegExp('(^|\\D)0?' + day + ' ?' + ar).test(t)) return true;
  }
  return false;
}

/** OCR through Google Drive: upload the image as a Google Doc, export its text, then move the temp doc to trash. */
function ocrText(blob) {
  const boundary = 'nayart' + Date.now();
  const head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify({ name: 'nay-ocr-tmp', mimeType: 'application/vnd.google-apps.document' }) +
    '\r\n--' + boundary + '\r\nContent-Type: ' + blob.getContentType() + '\r\n\r\n';
  const payload = Utilities.newBlob(head).getBytes().concat(blob.getBytes()).concat(Utilities.newBlob('\r\n--' + boundary + '--').getBytes());
  const auth = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  const up = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ocrLanguage=ar&fields=id', {
    method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: payload, headers: auth, muteHttpExceptions: true });
  if (up.getResponseCode() !== 200) throw new Error('ocr upload ' + up.getResponseCode() + ' ' + up.getContentText().slice(0, 200));
  const id = JSON.parse(up.getContentText()).id;
  try {
    const ex = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '/export?mimeType=text/plain', { headers: auth, muteHttpExceptions: true });
    if (ex.getResponseCode() !== 200) throw new Error('ocr export ' + ex.getResponseCode());
    return ex.getContentText('UTF-8');
  } finally {
    try { DriveApp.getFileById(id).setTrashed(true); } catch (err) {}
  }
}

/** Run from the editor to test the screenshot check on a sample image. */
function testProofCheck() {
  const url = 'https://raw.githubusercontent.com/nayart99/nayart99.github.io/main/apps-script/sample-transfer.jpg';
  const b = UrlFetchApp.fetch(url).getBlob();
  const r = checkProof({ id: 'TEST', total: 2320, transfer: { data: 'data:image/jpeg;base64,' + Utilities.base64Encode(b.getBytes()) } });
  Logger.log(JSON.stringify(r));
  const junk = Utilities.newBlob(Utilities.base64Decode('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='), 'image/jpeg');
  Logger.log(JSON.stringify(checkProof({ id: 'TEST2', total: 2320, transfer: { data: 'data:image/jpeg;base64,' + Utilities.base64Encode(junk.getBytes()) } })));
}

/* ---------------- print design (Mimi Panda) ---------------- */
// After a custom canvas is paid, the customer photo is sent to Mimi Panda, which returns the numbered print file
// (PDF + SVG), the painted preview and the color chart. Files are saved to Drive and shown in the dashboard.

const MIMI_API = 'https://mimi-panda.com/api';
const DESIGN_FILES = [
  ['print_pdf', '/pbn/download/pbnpdf', 'pdf'],
  ['print_svg', '/pbn/download/pbn', 'svg'],
  ['numbered', '/pbn/download/pbnpng?width=1400', 'png'],
  ['painted', '/pbn/download/originpng?width=1400', 'png'],
  ['colors_pdf', '/pbn/colors/pdf', 'pdf'],
  ['colors_csv', '/pbn/colors/csv', 'csv'],
];
function mimiReady() { return !!cfg('MIMI_TOKEN'); }
function mimiFetch(path, opt) {
  opt = opt || {};
  opt.headers = { Authorization: 'Bearer ' + cfg('MIMI_TOKEN'), Accept: 'application/json' };
  opt.muteHttpExceptions = true;
  return UrlFetchApp.fetch(MIMI_API + path, opt);
}
function mimiJson(res) { try { return JSON.parse(res.getContentText()); } catch (e) { return {}; } }

/** "50×60 cm / Landscape" → canvas size in inches for Mimi Panda + width/height ratio. */
function canvasFor(option) {
  const m = String(option || '').match(/(\d+)\s*[×xX*]\s*(\d+)/);
  const a = m ? Number(m[1]) : 40, b = m ? Number(m[2]) : 50;
  const w = Math.round(Math.min(a, b) / 2.54), h = Math.round(Math.max(a, b) / 2.54);
  return /landscape|عرضي/i.test(option) ? { size: h + 'x' + w, ratio: h / w } : { size: w + 'x' + h, ratio: w / h };
}

/** Width/height of a JPEG or PNG (as displayed, honoring the EXIF rotation), or null. */
function imageSize(b) {
  const u = function (i) { return b[i] & 0xff; };
  if (u(0) === 0x89 && u(1) === 0x50) return { w: (u(16) << 24 | u(17) << 16 | u(18) << 8 | u(19)), h: (u(20) << 24 | u(21) << 16 | u(22) << 8 | u(23)) };
  if (u(0) !== 0xff || u(1) !== 0xd8) return null;
  let i = 2, rot = 1;
  while (i < b.length - 9) {
    if (u(i) !== 0xff) { i++; continue; }
    const mk = u(i + 1), len = u(i + 2) << 8 | u(i + 3);
    if (mk === 0xe1 && u(i + 4) === 0x45 && u(i + 5) === 0x78) rot = exifRotation(b, i + 10) || 1;
    if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) {
      const h = u(i + 5) << 8 | u(i + 6), w = u(i + 7) << 8 | u(i + 8);
      return rot >= 5 && rot <= 8 ? { w: h, h: w } : { w: w, h: h };
    }
    i += 2 + len;
  }
  return null;
}
function exifRotation(b, t) {
  const u = function (i) { return b[i] & 0xff; };
  const le = u(t) === 0x49;
  const r16 = function (i) { return le ? u(i) | u(i + 1) << 8 : u(i) << 8 | u(i + 1); };
  const r32 = function (i) { return le ? (u(i) | u(i + 1) << 8 | u(i + 2) << 16 | u(i + 3) << 24) : (u(i) << 24 | u(i + 1) << 16 | u(i + 2) << 8 | u(i + 3)); };
  const ifd = t + r32(t + 4), n = r16(ifd);
  for (let k = 0; k < n && k < 60; k++) { const e = ifd + 2 + k * 12; if (r16(e) === 0x0112) return r16(e + 8); }
  return 1;
}
/** Centered crop (0–1 coordinates) so the photo matches the canvas shape; null when it already does. */
function centerCrop(w, h, ratio) {
  if (!w || !h) return null;
  const r = w / h, f = function (x) { return Math.round(x * 10000) / 10000; };
  if (Math.abs(r - ratio) / ratio < 0.015) return null;
  if (r > ratio) { const cw = ratio * h / w, x1 = (1 - cw) / 2; return { x1: f(x1), y1: 0, x2: f(x1 + cw), y2: 1 }; }
  const ch = (w / ratio) / h, y1 = (1 - ch) / 2; return { x1: 0, y1: f(y1), x2: 1, y2: f(y1 + ch) };
}
/** The customer's framing from the website (0–1 coordinates), or null when missing / invalid. */
function cleanCrop(c) {
  if (!c || typeof c !== 'object') return null;
  const v = ['x1', 'y1', 'x2', 'y2'].map(function (k) { return Number(c[k]); });
  if (v.some(function (n) { return !isFinite(n) || n < 0 || n > 1; }) || v[2] - v[0] < 0.05 || v[3] - v[1] < 0.05) return null;
  if (v[0] === 0 && v[1] === 0 && v[2] === 1 && v[3] === 1) return null;
  return { x1: v[0], y1: v[1], x2: v[2], y2: v[3] };
}
function getJobs(sh, r) { try { return JSON.parse(sh.getRange(r, C['Design jobs'] + 1).getValue() || '[]'); } catch (e) { return []; } }
function setJobs(sh, r, jobs) { sh.getRange(r, C['Design jobs'] + 1).setValue(JSON.stringify(jobs)); sh.getRange(r, C['Last update'] + 1).setValue(new Date()); }

/** Starts the print design automatically for a paid custom order that has none yet. */
function autoDesign(sh, id, trigger) {
  if (!mimiReady() || cfg('MIMI_AUTO') === 'no') return null;
  const r = findRow(sh, id); if (!r) return null;
  if (!String(sh.getRange(r, C['Photo IDs'] + 1).getValue())) return null;
  if (getJobs(sh, r).length) return null;
  return designStart(sh, id, { trigger: trigger || 'owner' });
}

function designStart(sh, id, opts) {
  opts = opts || {};
  if (!mimiReady()) return { ok: false, error: 'mimi_not_configured' };
  const r = findRow(sh, id); if (!r) return { ok: false, error: 'not found' };
  const v = sh.getRange(r, 1, 1, ORDERS_HEADERS.length).getValues()[0];
  const photoIds = String(v[C['Photo IDs']] || '').split(',').filter(String);
  if (!photoIds.length) return { ok: false, error: 'no_photo' };
  let items = []; try { items = JSON.parse(v[C['Items JSON']] || '[]'); } catch (e) {}
  const customItems = items.filter(function (i) { return i.custom; });
  const colors = Math.max(7, Math.min(100, Math.round(Number(opts.colors || cfg('MIMI_COLORS')) || 24)));
  const complexity = ['none', 'level1', 'level2', 'level3', 'simplest'].indexOf(opts.complexity) >= 0 ? opts.complexity : (cfg('MIMI_COMPLEXITY') || 'none');
  const only = opts.photo && photoIds.indexOf(opts.photo) >= 0 ? [opts.photo] : photoIds;
  const jobs = getJobs(sh, r).filter(function (j) { return only.indexOf(j.photo) < 0; });
  const fresh = !!(opts.colors || opts.complexity || opts.photo);
  only.forEach(function (pid) {
    const n = photoIds.indexOf(pid), item = customItems[n] || customItems[0] || {};
    const cv = canvasFor(item.option);
    if (!fresh && item.mimi_key) {
      // the customer already created this exact canvas on the website: reuse it, no new conversion
      jobs.push({ photo: pid, n: n + 1, size: cv.size, colors: colors, complexity: complexity, status: 'in_queue', key: item.mimi_key, at: new Date().toISOString(), trigger: opts.trigger || 'owner', reused: true });
      return;
    }
    const job = { photo: pid, n: n + 1, size: cv.size, colors: colors, complexity: complexity, status: 'starting', at: new Date().toISOString(), trigger: opts.trigger || 'owner' };
    try {
      const blob = DriveApp.getFileById(pid).getBlob();
      const own = cleanCrop(item.crop);  // framing the customer chose on the website
      const dim = own ? null : imageSize(blob.getBytes());
      const crop = own || (dim ? centerCrop(dim.w, dim.h, cv.ratio) : null);
      if (own) job.framed = true;
      const form = Object.assign({ image: blob, numberOfColors: String(colors), segmentsComplexity: complexity, canvasSize: cv.size }, mimiStyle(cfg('MIMI_STYLE') || 'detail'));
      if (crop) { form.crop = '1'; form.cropCoordinates = JSON.stringify(crop); }
      let res = mimiFetch('/service/pbn', { method: 'post', payload: form });
      if (res.getResponseCode() === 404) res = mimiFetch('/pbn', { method: 'post', payload: form });
      const body = mimiJson(res);
      if (res.getResponseCode() < 300 && body.key) { job.key = body.key; job.status = body.status || 'in_queue'; }
      else { job.status = 'failed'; job.error = String(body.error || body.message || ('HTTP ' + res.getResponseCode())).slice(0, 200); }
    } catch (err) { job.status = 'failed'; job.error = String(err).slice(0, 200); }
    jobs.push(job);
  });
  jobs.sort(function (a, b) { return a.n - b.n; });
  setJobs(sh, r, jobs);
  return { ok: true, design: jobs };
}

/* ---- real previews on the website (before payment) ---- */

function cleanMimiKey(k) { k = String(k || ''); return /^[A-Za-z0-9-]{8,64}$/.test(k) ? k : ''; }

/** Detail presets for Mimi Panda. 'standard' = Mimi defaults (smooths away small details);
 *  'detail' keeps faces and small features; 'painting' adds a painterly AI filter on top. */
function mimiStyle(name) {
  const minArea = String(cfg('MIMI_MIN_AREA') || '0.5');
  if (name === 'standard') return {};
  if (name === 'painting') return { enhancement: '0', minArea: minArea, aiFilterType: cfg('MIMI_FILTER') || 'painting-general' };
  return { enhancement: '0', minArea: minArea };
}

/** The customer pressed "Create my canvas": send the framed photo to Mimi Panda (24 colours, chosen size). */
function previewStart(d) {
  // Real previews before payment cost credits, so they are off unless MIMI_PREVIEW = on (the site uses a free preview).
  if (cfg('MIMI_PREVIEW') !== 'on') return { ok: false, error: 'preview_off' };
  if (!mimiReady()) return { ok: false, error: 'mimi_not_configured' };
  const m = String(d.image || '').match(/^data:(image\/(?:jpeg|png|webp));base64,(.*)$/);
  if (!m || m[2].length > 12000000) return { ok: false, error: 'bad_image' };
  const dev = String(d.device || '').replace(/[^\w-]/g, '').slice(0, 40) || 'anon';
  const day = Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyyMMdd');
  const perDevice = Number(cfg('MIMI_PREVIEW_PER_DEVICE')) || 4, perDay = Number(cfg('MIMI_PREVIEW_DAILY')) || 60;
  const props = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  let devUsed;
  try {
    const used = Number(props.getProperty('PV_COUNT_' + day) || 0);
    devUsed = Number(cache.get('pvd_' + dev) || 0);
    if (used >= perDay) return { ok: false, error: 'daily_limit' };
    if (devUsed >= perDevice) return { ok: false, error: 'device_limit' };
    props.setProperty('PV_COUNT_' + day, String(used + 1));
    cache.put('pvd_' + dev, String(devUsed + 1), 21600);
    // tidy old counters
    props.getKeys().forEach(function (k) { if (/^PV_COUNT_\d{8}$/.test(k) && k !== 'PV_COUNT_' + day) props.deleteProperty(k); });
  } finally { lock.releaseLock(); }
  const cv = canvasFor(String(d.size || '') + ' / ' + String(d.orientation || ''));
  const crop = cleanCrop(d.crop);
  const colors = String(Math.max(7, Math.min(100, Number(cfg('MIMI_COLORS')) || 24)));
  const form = { image: Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], 'photo.' + (m[1] === 'image/png' ? 'png' : 'jpg')), numberOfColors: colors, segmentsComplexity: cfg('MIMI_COMPLEXITY') || 'none', canvasSize: cv.size };
  Object.assign(form, mimiStyle(d.style || cfg('MIMI_STYLE') || 'detail'));
  if (crop) { form.crop = '1'; form.cropCoordinates = JSON.stringify(crop); }
  let res = mimiFetch('/service/pbn', { method: 'post', payload: form });
  if (res.getResponseCode() === 404) res = mimiFetch('/pbn', { method: 'post', payload: form });
  const body = mimiJson(res);
  if (res.getResponseCode() >= 300 || !body.key) {
    cache.put('pvd_' + dev, String(devUsed), 21600); // failed attempts don't count against the customer
    return { ok: false, error: 'mimi_error', detail: String(body.error || body.message || res.getResponseCode()).slice(0, 120) };
  }
  cache.put('pvk_' + body.key, '1', 21600);
  try { sheet(book(), 'Previews', PREVIEW_HEADERS).appendRow([new Date(), body.key, dev, cv.size, Number(colors), crop ? JSON.stringify(crop) : '', body.status || 'in_queue', '']); } catch (e) {}
  return { ok: true, key: body.key, size: cv.size, left: Math.max(0, perDevice - devUsed - 1) };
}

/** Polled by the website until the preview is ready; then returns the numbered + painted images. */
function previewStatus(d) {
  const key = cleanMimiKey(d.key);
  const cache = CacheService.getScriptCache();
  if (!key || !cache.get('pvk_' + key)) return { ok: false, error: 'unknown_preview' };
  const res = mimiFetch('/service/item/' + key);
  const body = mimiJson(res);
  if (res.getResponseCode() >= 300) return { ok: true, status: 'processing' };
  if (body.status !== 'ready') return { ok: true, status: body.status || 'processing' };
  const img = function (path) {
    const r = mimiFetch('/service/item/' + key + path);
    if (r.getResponseCode() !== 200) return '';
    const b = r.getBlob(); return 'data:' + (b.getContentType() || 'image/png') + ';base64,' + Utilities.base64Encode(b.getBytes());
  };
  const numbered = img('/pbn/download/pbnpng?width=1200'), painted = img('/pbn/download/originpng?width=1200');
  if (!numbered) return { ok: true, status: 'processing' };
  try { const sh = sheet(book(), 'Previews', PREVIEW_HEADERS), f = sh.getRange('B:B').createTextFinder(key).matchEntireCell(true).findNext(); if (f) sh.getRange(f.getRow(), 7).setValue('ready'); } catch (e) {}
  return { ok: true, status: 'ready', numbered: numbered, painted: painted, palette: (body.colors || []).map(function (c) { const h = String(c.hex || c.color || '').trim(); return /^#/.test(h) ? h : '#' + h; }).slice(0, 100) };
}

/** Checks unfinished jobs; when Mimi Panda is done, saves the files to Drive. */
function designStatus(sh, id) {
  const r = findRow(sh, id); if (!r) return { ok: false, error: 'not found' };
  const jobs = getJobs(sh, r);
  let changed = false;
  jobs.forEach(function (j) {
    if (!j.key || j.status === 'failed' || j.status === 'banned' || (j.status === 'ready' && j.files && j.files.print_pdf)) return;
    const res = mimiFetch('/service/item/' + j.key);
    const body = mimiJson(res);
    if (res.getResponseCode() >= 300) { j.check = 'HTTP ' + res.getResponseCode(); changed = true; return; }
    if (body.status !== 'ready') { if (body.status && body.status !== j.status) { j.status = body.status; changed = true; } return; }
    j.files = j.files || {};
    DESIGN_FILES.forEach(function (f) {
      if (j.files[f[0]]) return;
      const fr = mimiFetch('/service/item/' + j.key + f[1]);
      if (fr.getResponseCode() !== 200) return;
      const file = folder().createFile(fr.getBlob().setName(id + '-design' + j.n + '-' + f[0] + '.' + f[2]));
      file.setDescription('NAY ART print design ' + id);
      j.files[f[0]] = file.getId();
    });
    j.palette = (body.colors || []).slice(0, 100).map(function (c) { const h = String(c.hex || c.color || '').trim(); return { n: c.number, hex: /^#/.test(h) ? h : '#' + h, name: c.name || '' }; });
    j.status = j.files.print_pdf ? 'ready' : 'downloading';
    j.done = new Date().toISOString();
    changed = true;
    if (j.status === 'ready') sendWhatsApp('🎨 *ملف الطباعة جاهز*\nالطلب: ' + id + (jobs.length > 1 ? ' (لوحة ' + j.n + ')' : '') + '\nراجع التصميم وابعته للعميل للموافقة من اللوحة:\n' + DASHBOARD_URL);
  });
  if (changed) setJobs(sh, r, jobs);
  return { ok: true, design: jobs };
}

/** Run from the editor: re-makes the newest website preview with the 'detail' and 'painting' styles so they can be
 *  compared (uses 2 conversions). The new keys are logged and can be viewed through preview_status. */
function testMimiStyles() {
  const sh = sheet(book(), 'Previews', PREVIEW_HEADERS);
  const rows = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), PREVIEW_HEADERS.length).getValues().filter(function (r) { return r[1] && !/^nay-team/.test(r[2]); });
  const last = rows[rows.length - 1];
  if (!last) { Logger.log('no customer preview yet'); return; }
  const src = mimiFetch('/service/item/' + last[1] + '/pbn/download/source');
  if (src.getResponseCode() !== 200) { Logger.log('source ' + src.getResponseCode() + ' ' + src.getContentText().slice(0, 200)); return; }
  const blob = src.getBlob().setName('photo.jpg');
  const cache = CacheService.getScriptCache();
  ['detail', 'painting'].forEach(function (style) {
    const form = Object.assign({ image: blob, numberOfColors: '24', segmentsComplexity: 'none', canvasSize: last[3] }, mimiStyle(style));
    if (last[5]) { form.crop = '1'; form.cropCoordinates = last[5]; }
    const r = mimiFetch('/service/pbn', { method: 'post', payload: form }), body = mimiJson(r);
    if (body.key) { cache.put('pvk_' + body.key, '1', 21600); sh.appendRow([new Date(), body.key, 'nay-team-' + style, last[3], 24, last[5], body.status || 'in_queue', 'style test of ' + last[1]]); }
    Logger.log(style + ': ' + r.getResponseCode() + ' ' + (body.key || JSON.stringify(body).slice(0, 200)));
  });
  Logger.log('original: ' + last[1]); cache.put('pvk_' + last[1], '1', 21600);
}

/** Run from the editor: lists the Mimi Panda conversions made by the website + the account's credit balance. */
function listPreviews() {
  const sh = sheet(book(), 'Previews', PREVIEW_HEADERS);
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, PREVIEW_HEADERS.length).getValues() : [];
  rows.forEach(function (r) { Logger.log(Utilities.formatDate(new Date(r[0]), 'Africa/Cairo', 'HH:mm') + ' | ' + r[2] + ' | ' + r[3] + ' | ' + r[6] + ' | ' + r[1]); });
  Logger.log('total conversions logged: ' + rows.length);
  const items = mimiJson(mimiFetch('/service/items?per_page=50'));
  Logger.log('Mimi items: ' + JSON.stringify((items.data || []).map(function (i) { return [i.created, i.type, i.status, i.credits || i.cost || '']; })).slice(0, 3000));
  Logger.log('meta: ' + JSON.stringify(items.meta || {}));
}

/** Run from the editor once MIMI_TOKEN is set: checks the token works (no credits used). */
function testMimi() {
  const res = mimiFetch('/service/items?limit=1');
  Logger.log(res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
}

/* ---------------- notifications ---------------- */

function notifyOwner(o, itemText, hasCustom, links, proofLink, proofCheck, startDesign) {
  const c = o.customer || {};
  const holdLine = hasCustom && proofCheck && proofCheck.level === 'ok' && !proofCheck.auto && proofCheck.hold ? '⏸️ التصميم مستني تأكيدك: ' + proofCheck.hold + '.\n' : '';
  const autoLine = holdLine + (startDesign ? '✅ صورة التحويل سليمة (المبلغ ورقمنا ظاهرين) — بدأنا ملف الطباعة تلقائيًا. الطباعة مش هتبدأ غير بعد ما تأكد وصول المبلغ من اللوحة.\n' : '');
  const flag = proofCheck && proofCheck.level === 'bad' ? '🔴 *تنبيه: صورة التحويل فيها مشكلة* — ' + proofCheck.reasons.join(' · ') + '\n' : proofCheck && proofCheck.level === 'warn' ? '🟠 راجع صورة التحويل كويس: ' + proofCheck.reasons.join(' · ') + '\n' : '';
  const wa = '🔔 *طلب جديد على NAY ART*\n' +
    'رقم الطلب: ' + o.id + '\n' +
    'العميل: ' + (c.name || '') + ' – ' + (c.city || '') + '\n' +
    'الإجمالي: ' + o.total + ' ج.م' + (hasCustom ? '\n📷 لوحة من صورة العميل' : '') + '\n\n' + autoLine +
    'هاتف التواصل: ' + (c.phone || '') + (c.phone_extra ? '\nهاتف إضافي: ' + c.phone_extra : '') + '\n' +
    (deliveryMap(c) ? 'موقع التوصيل: ' + deliveryMap(c) + '\n' : '') +
    (proofLink ? '💳 العميل رفع صورة التحويل (' + (o.payment_label || o.payment) + ') — راجعها وأكد وصول المبلغ من اللوحة.\n' + flag : hasCustom ? '⚠️ سداد المبلغ كاملًا وتأكيد استلامه قبل التصميم والتنفيذ.\n' : '') +
    'افتح لوحة الطلبات:\n' + DASHBOARD_URL;
  sendWhatsApp(wa);

  try {
    MailApp.sendEmail({
      to: cfg('NOTIFY_EMAIL') || Session.getEffectiveUser().getEmail(),
      subject: 'طلب جديد ' + o.id + ' – ' + o.total + ' ج.م',
      body: 'طلب جديد على NAY ART\n\nرقم الطلب: ' + o.id + '\n\n' + itemText +
        '\n\nالتوصيل: ' + o.delivery + ' ج.م\nالإجمالي: ' + o.total + ' ج.م\nالدفع: ' + (o.payment_label || o.payment) +
        '\n\n' + (c.name || '') + '\n' + (c.phone || '') + (c.phone_extra ? '\nهاتف إضافي: ' + c.phone_extra : '') + (deliveryMap(c) ? '\nالموقع: ' + deliveryMap(c) : '') + (hasCustom ? '\nيشترط سداد المبلغ كاملًا قبل التنفيذ.' : '') + '\n' + (c.city || '') + ' – ' + (c.address || '') + (c.notes ? '\nملاحظات: ' + c.notes : '') +
        (links.length ? '\n\nصورة العميل:\n' + links.join('\n') : '') + (proofLink ? '\n\nصورة التحويل (راجعها قبل التأكيد):\n' + proofLink + (flag ? '\n' + flag.replace(/\*/g, '') : '') + ((o.transfer || {}).ref ? '\nرقم العملية: ' + o.transfer.ref : '') : '') + '\n\nلوحة الطلبات: ' + DASHBOARD_URL,
    });
  } catch (err) { /* email quota – the order is still saved */ }
}

function sendWhatsApp(text) {
  try {
    const TEXTMEBOT_KEY = cfg('TEXTMEBOT_KEY'), CALLMEBOT_KEY = cfg('CALLMEBOT_KEY'), WHATSAPP_PHONE = cfg('WHATSAPP_PHONE');
    if (TEXTMEBOT_KEY) {
      sendWhatsAppTo(WHATSAPP_PHONE, text, 'owner alert');
    } else if (CALLMEBOT_KEY) {
      UrlFetchApp.fetch('https://api.callmebot.com/whatsapp.php?phone=%2B' + WHATSAPP_PHONE + '&apikey=' + encodeURIComponent(CALLMEBOT_KEY) + '&text=' + encodeURIComponent(text), { muteHttpExceptions: true });
    }
  } catch (err) { /* WhatsApp service down – email still goes out */ }
}

/** Run once from the editor to check WhatsApp + email work. */
function testNotify() {
  sendWhatsApp('✅ تجربة: إشعارات NAY ART شغالة.\n' + DASHBOARD_URL);
  MailApp.sendEmail(cfg('NOTIFY_EMAIL') || Session.getEffectiveUser().getEmail(), 'NAY ART – تجربة الإشعارات', 'الإشعارات شغالة.\n' + DASHBOARD_URL);
}

/* ---------------- Kashier online payments ---------------- */

function kashierReady() { return !!(cfg('KASHIER_MERCHANT_ID') && cfg('KASHIER_SECRET_KEY') && cfg('KASHIER_API_KEY')); }
function kashierBase() { return cfg('KASHIER_MODE') === 'live' ? 'https://api.kashier.io' : 'https://test-api.kashier.io'; }
function hex(bytes) { return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join(''); }
function kashierLog(kind, detail) {
  try { sheet(book(), 'Payments log', ['Date', 'Kind', 'Detail']).appendRow([new Date(), kind, String(detail).slice(0, 4000)]); } catch (e) {}
}
function setOrderField(sh, id, fields) {
  const r = findRow(sh, id); if (!r) return 0;
  Object.keys(fields).forEach(function (h) { sh.getRange(r, C[h] + 1).setValue(fields[h]); });
  sh.getRange(r, C['Last update'] + 1).setValue(new Date());
  return r;
}

/** Creates a Kashier hosted payment page for an order. kashierOrder must be unique per attempt. */
function kashierSession(orderId, kashierOrder, amount, lang, phone) {
  if (!kashierReady()) return { error: 'not_configured' };
  const back = cfg('SITE_URL') + (lang === 'ar' ? '/ar' : '') + '/pay/?o=' + encodeURIComponent(orderId);
  const body = {
    expireAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    maxFailureAttempts: 3, paymentType: 'credit', amount: amount.toFixed(2), currency: 'EGP',
    order: kashierOrder, merchantId: cfg('KASHIER_MERCHANT_ID'), merchantRedirect: encodeURIComponent(back),
    serverWebhook: ScriptApp.getService().getUrl(), type: 'external', display: lang === 'ar' ? 'ar' : 'en',
    allowedMethods: 'card,wallet', brandColor: '#7A1F2B', failureRedirect: true, mode: cfg('KASHIER_MODE') === 'live' ? 'live' : 'test',
    description: 'NAY ART order ' + orderId, customer: { reference: String(phone || orderId) },
  };
  try {
    const res = UrlFetchApp.fetch(kashierBase() + '/v3/payment/sessions', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: cfg('KASHIER_SECRET_KEY'), 'api-key': cfg('KASHIER_API_KEY') }, payload: JSON.stringify(body),
    });
    const j = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() >= 300 || !j.sessionUrl) { kashierLog('session_error', res.getResponseCode() + ' ' + res.getContentText()); return { error: 'session_failed' }; }
    return { url: j.sessionUrl, sessionId: j._id };
  } catch (err) { kashierLog('session_exception', err); return { error: 'session_failed' }; }
}

/** Kashier redirect signature: fixed parameter order, missing values signed as "null", HMAC-SHA256 with the Payment API key. */
function redirectSignatureOk(p) {
  const keys = ['paymentStatus', 'cardDataToken', 'maskedCard', 'merchantOrderId', 'orderId', 'cardBrand', 'orderReference', 'transactionId', 'amount', 'currency'];
  const sig = String(p.signature || '').toLowerCase(); if (!sig) return false;
  const build = function (enc) { return keys.map(function (k) { const v = p[k] == null || p[k] === '' ? 'null' : String(p[k]); return k + '=' + (enc ? encodeURIComponent(v) : v); }).join('&'); };
  return [build(false), build(true)].some(function (b) { return hex(Utilities.computeHmacSha256Signature(b, cfg('KASHIER_API_KEY'))) === sig; });
}

function markPaid(id, ref, amount, how) {
  const ss = book(), sh = sheet(ss, 'Orders', ORDERS_HEADERS), r = findRow(sh, id);
  if (!r) return { ok: false, error: 'not_found' };
  const row = sh.getRange(r, 1, 1, ORDERS_HEADERS.length).getValues()[0];
  if (Math.abs(Number(row[C['Total (EGP)']]) - Number(amount)) > 0.5) { kashierLog('amount_mismatch', id + ' paid ' + amount + ' expected ' + row[C['Total (EGP)']]); return { ok: false, error: 'amount_mismatch' }; }
  if (row[C['Payment status']] === 'Paid in full') return { ok: true, paid: true, already: true };
  setOrderField(sh, id, { 'Payment status': 'Paid in full', 'Payment ref': ref || '' });
  kashierLog('paid_' + how, id + ' ' + ref + ' ' + amount);
  try { autoDesign(sh, id, 'kashier'); } catch (e) {}
  sendWhatsApp('✅ *تم الدفع أونلاين*\nرقم الطلب: ' + id + '\nالمبلغ: ' + amount + ' ج.م\nرقم العملية: ' + (ref || '-') + '\n' + DASHBOARD_URL);
  try { MailApp.sendEmail(cfg('NOTIFY_EMAIL') || Session.getEffectiveUser().getEmail(), 'تم الدفع أونلاين – ' + id, 'تم دفع الطلب ' + id + ' أونلاين عن طريق Kashier.\nالمبلغ: ' + amount + ' ج.م\nرقم العملية: ' + (ref || '-') + '\n\n' + DASHBOARD_URL); } catch (e) {}
  return { ok: true, paid: true };
}

const baseOrderId = function (o) { return String(o || '').replace(/-R\d+$/, ''); };

/** Called by the /pay page after Kashier redirects the customer back. */
function payVerify(d) {
  const p = d.params || {}, id = baseOrderId(p.merchantOrderId || d.id);
  if (!kashierReady()) return { ok: false, error: 'not_configured' };
  if (!redirectSignatureOk(p)) { kashierLog('bad_signature', JSON.stringify(p)); return { ok: false, error: 'bad_signature' }; }
  if (String(p.paymentStatus).toUpperCase() !== 'SUCCESS') return { ok: true, paid: false, id: id, status: p.paymentStatus || '' };
  const r = markPaid(id, p.transactionId || p.orderReference || '', p.amount, 'redirect');
  r.id = id; return r;
}

/** Server-to-server notification. Apps Script can't read headers, so the payment is re-checked with Kashier before trusting it. */
function kashierWebhook(w) {
  const data = w.data || {}, id = baseOrderId(data.merchantOrderId);
  kashierLog('webhook', JSON.stringify(w).slice(0, 1500));
  if (!id || String(data.status).toUpperCase() !== 'SUCCESS' || ['pay', 'capture'].indexOf(w.event) < 0) return { ok: true };
  const sh = sheet(book(), 'Orders', ORDERS_HEADERS), r = findRow(sh, id); if (!r) return { ok: true };
  const session = sh.getRange(r, C['Kashier session'] + 1).getValue(); if (!session) return { ok: true };
  try {
    const res = UrlFetchApp.fetch(kashierBase() + '/v3/payment/sessions/' + encodeURIComponent(session) + '/payment', { headers: { Authorization: cfg('KASHIER_SECRET_KEY') }, muteHttpExceptions: true });
    const txt = res.getContentText(); kashierLog('webhook_check', txt.slice(0, 1500));
    const j = JSON.parse(txt || '{}'), st = String((j.data || j).status || '').toUpperCase();
    if (['PAID', 'SUCCESS', 'CAPTURED', 'COMPLETED'].indexOf(st) >= 0) markPaid(id, data.transactionId || data.orderReference || '', data.amount, 'webhook');
  } catch (err) { kashierLog('webhook_exception', err); }
  return { ok: true };
}

/** New payment page for an order that wasn't paid (e.g. card declined). */
function payRetry(d) {
  const sh = sheet(book(), 'Orders', ORDERS_HEADERS), r = findRow(sh, d.id);
  if (!r) return { ok: false, error: 'not_found' };
  const row = sh.getRange(r, 1, 1, ORDERS_HEADERS.length).getValues()[0];
  if (row[C['Payment status']] === 'Paid in full') return { ok: true, paid: true };
  if (row[C['Status']] === CANCELLED) return { ok: false, error: 'cancelled' };
  const cache = CacheService.getScriptCache(), k = 'retry_' + d.id, n = Number(cache.get(k) || 0) + 1;
  if (n > 6) return { ok: false, error: 'too_many' };
  cache.put(k, String(n), 21600);
  const pay = kashierSession(d.id, d.id + '-R' + n + String(Date.now()).slice(-4), Number(row[C['Total (EGP)']]), row[C['Language']], String(row[C['Phone']]).replace(/^'/, ''));
  if (!pay.url) return { ok: false, error: pay.error };
  setOrderField(sh, d.id, { 'Kashier session': pay.sessionId });
  return { ok: true, payUrl: pay.url };
}

/** Run from the editor after adding the Kashier keys: creates a 1 EGP test session and logs its link. */
function testKashier() {
  const r = kashierSession('TEST-' + Date.now(), 'TEST-' + Date.now(), 1, 'ar', '01000000000');
  Logger.log(JSON.stringify(r));
}

/* ---------------- dashboard API ---------------- */

function admin(d) {
  const cache = CacheService.getScriptCache();
  const tries = Number(cache.get('bad') || 0);
  if (tries >= 8) return { ok: false, error: 'locked' };
  const PW = cfg('DASHBOARD_PASSWORD');
  if (!PW || String(d.pw || '') !== PW) {
    cache.put('bad', String(tries + 1), 600);
    return { ok: false, error: 'auth' };
  }
  const ss = book();
  const sh = sheet(ss, 'Orders', ORDERS_HEADERS);
  if (d.action === 'list') return { ok: true, statuses: STATUSES, orders: listOrders(sh), couriers: getCouriers(), failed: listFailed(ss) };
  if (d.action === 'failed_import') return importFailed(ss, String(d.id || ''));
  if (d.action === 'whatsapp_status') { const w = whatsappStatus(); return { ok: true, has_key: !!cfg('TEXTMEBOT_KEY'), connected: !!w.connected, info: w.text || w.error || '', replies: !!cfg('WA_INBOUND_OK'), hook_url: waHookUrl(), hook_page: cfg('TEXTMEBOT_KEY') ? 'https://api.textmebot.com/webhook.php?apikey=' + encodeURIComponent(cfg('TEXTMEBOT_KEY')) : '', link: cfg('TEXTMEBOT_KEY') ? 'https://api.textmebot.com/status.php?apikey=' + encodeURIComponent(cfg('TEXTMEBOT_KEY')) : '' }; }
  if (d.action === 'failed_dismiss') { markFailed(String(d.id || ''), 'dismissed'); return { ok: true }; }
  if (d.action === 'couriers_save') { const list = cleanCouriers(d.couriers); if (!list.length) return { ok: false, error: 'no_couriers' }; PropertiesService.getScriptProperties().setProperty('COURIERS', JSON.stringify(list)); return { ok: true, couriers: list }; }
  if (d.action === 'visits') return visitStats(ss, d);
  if (d.action === 'courier') {
    const ids = [].concat(d.ids || d.id || []).map(String).slice(0, 200), name = cleanCouriers([d.courier])[0] || '';
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      let n = 0;
      ids.forEach(function (id) { const r = findRow(sh, id); if (!r) return; setCourier(sh, r, name); n++; });
      if (name && getCouriers().indexOf(name) < 0) PropertiesService.getScriptProperties().setProperty('COURIERS', JSON.stringify(getCouriers().concat([name]).slice(0, 20)));
      return { ok: true, updated: n, courier: name, couriers: getCouriers() };
    } finally { lock.releaseLock(); }
  }
  if (d.action === 'archive') {
    // Moves orders out of the dashboard into "Archived orders" (nothing is lost; rows can be copied back).
    const ids = [].concat(d.ids || d.id || []).map(String).slice(0, 200);
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      const arch = sheet(ss, 'Archived orders', ORDERS_HEADERS.concat(['Archived at']));
      const items = sheet(ss, 'Order items', ITEMS_HEADERS), archItems = sheet(ss, 'Archived items', ITEMS_HEADERS);
      let n = 0;
      ids.forEach(function (id) {
        const r = findRow(sh, id); if (!r) return;
        const row = sh.getRange(r, 1, 1, ORDERS_HEADERS.length).getValues()[0];
        ['Phone', 'Additional phone'].forEach(function (h) { if (row[C[h]] !== '') row[C[h]] = "'" + String(row[C[h]]).replace(/^'/, ''); });
        arch.appendRow(row.concat([new Date()]));
        sh.deleteRow(r); n++;
        if (items.getLastRow() > 1) {
          const vals = items.getRange(2, 2, items.getLastRow() - 1, 1).getValues();
          for (let i = vals.length - 1; i >= 0; i--) if (String(vals[i][0]) === id) { archItems.appendRow(items.getRange(i + 2, 1, 1, ITEMS_HEADERS.length).getValues()[0]); items.deleteRow(i + 2); }
        }
      });
      return { ok: true, archived: n };
    } finally { lock.releaseLock(); }
  }
  if (d.action === 'confirm_payment') {
    const r = findRow(sh, d.id);
    if (!r) return { ok: false, error: 'not found' };
    sh.getRange(r, C['Payment status'] + 1).setValue('Paid in full');
    sh.getRange(r, C['Last update'] + 1).setValue(new Date());
    let design = null;
    try { design = autoDesign(sh, d.id, 'owner'); } catch (e) { design = { ok: false, error: String(e).slice(0, 200) }; }
    return { ok: true, design: design };
  }
  if (d.action === 'design_start') return designStart(sh, d.id, { colors: d.colors, complexity: d.complexity, photo: d.photo });
  if (d.action === 'design_status') return designStatus(sh, d.id);
  if (d.action === 'edit_order') return editOrder(ss, sh, d);
  if (d.action === 'catalog_list') return catalogList();
  if (d.action === 'catalog_save') return catalogSave(d);
  if (d.action === 'catalog_status') return catalogStatus();
  if (d.action === 'site_get') return siteGet();
  if (d.action === 'site_save') return siteSave(d.settings || {});
  if (d.action === 'update') {
    const r = findRow(sh, d.id);
    if (!r) return { ok: false, error: 'not found' };
    if (d.status != null) {
      if (STATUSES.indexOf(d.status) < 0) return { ok: false, error: 'bad status' };
      let orderItems = [];
      try { orderItems = JSON.parse(sh.getRange(r, C['Items JSON'] + 1).getValue() || '[]'); } catch (e) {}
      if (orderItems.some(function(i) { return i.custom; }) && ['بانتظار موافقة التصميم', 'قيد التجهيز', 'تم الشحن', 'تم التسليم'].indexOf(d.status) >= 0 && sh.getRange(r, C['Payment status'] + 1).getValue() !== 'Paid in full') return { ok: false, error: 'payment_required' };
      sh.getRange(r, C['Status'] + 1).setValue(d.status);
    }
    if (d.note != null) sh.getRange(r, C['Internal notes'] + 1).setValue(String(d.note).slice(0, 2000));
    if (d.courier != null) setCourier(sh, r, cleanCouriers([d.courier])[0] || '');
    sh.getRange(r, C['Last update'] + 1).setValue(new Date());
    return { ok: true };
  }
  if (d.action === 'recheck') {
    const r = findRow(sh, d.id);
    if (!r) return { ok: false, error: 'not found' };
    const v = sh.getRange(r, 1, 1, ORDERS_HEADERS.length).getValues()[0];
    if (!v[C['Transfer proof']]) return { ok: false, error: 'no proof' };
    const blob = DriveApp.getFileById(v[C['Transfer proof']]).getBlob();
    const res = checkProof({ id: d.id, total: v[C['Total (EGP)']], transfer: { ref: v[C['Transfer ref']], data: 'data:image/jpeg;base64,' + Utilities.base64Encode(blob.getBytes()) } });
    const level = res.level === 'reject' ? 'bad' : res.level;
    const txt = level + (res.reasons.length ? ': ' + res.reasons.join(' · ') : res.hold ? ': ' + res.hold : '');
    setOrderField(sh, d.id, { 'Transfer hash': res.hash, 'Proof check': txt });
    return { ok: true, proof_check: txt };
  }
  if (d.action === 'photo') {
    const r = findRow(sh, d.orderId);
    let ids = r ? String(sh.getRange(r, C['Photo IDs'] + 1).getValue()).split(',').concat([String(sh.getRange(r, C['Transfer proof'] + 1).getValue())]).filter(String) : [];
    if (r) getJobs(sh, r).forEach(function (j) { Object.keys(j.files || {}).forEach(function (k) { ids.push(j.files[k]); }); });
    if (ids.indexOf(d.fileId) < 0) return { ok: false, error: 'not found' };
    const blob = DriveApp.getFileById(d.fileId).getBlob();
    return { ok: true, data: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()), name: blob.getName() };
  }
  return { ok: false, error: 'unknown action' };
}

/* ---------------- website visits (our own counter, no cookies banner needed) ---------------- */
// The website sends one row when a visit starts and one row the first time the visitor reaches each step
// (saw a painting, added to cart, opened checkout, ordered, WhatsApp). Bots and the owner's own devices are skipped on the site.
const VISITS_HEADERS = ['Date', 'Event', 'Visitor', 'Session', 'Page', 'Source', 'Campaign', 'Device', 'Language', 'Returning'];
const VISIT_EVENTS = ['visit', 'view', 'photo', 'cart', 'checkout', 'order', 'whatsapp'];
function saveVisit(d) {
  const ev = String(d.e || ''), id = function (x) { return String(x || '').replace(/[^\w-]/g, '').slice(0, 40); };
  if (VISIT_EVENTS.indexOf(ev) < 0 || !id(d.vid) || !id(d.sid)) return { ok: false };
  const clean = function (x, n) { return String(x == null ? '' : x).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n); };
  sheet(book(), 'Visits', VISITS_HEADERS).appendRow([new Date(), ev, id(d.vid), id(d.sid), clean(d.path, 120), clean(d.src, 60).toLowerCase(),
    clean(d.campaign, 80), d.device === 'mobile' ? 'mobile' : d.device === 'tablet' ? 'tablet' : 'desktop', d.lang === 'en' ? 'en' : 'ar', d.ret ? 'yes' : '']);
  return { ok: true };
}
/** Counts for the dashboard: d.from / d.to are ISO dates (to is exclusive). */
function visitStats(ss, d) {
  const sh = ss.getSheetByName('Visits');
  const from = d.from ? new Date(d.from) : null, to = d.to ? new Date(d.to) : null;
  const out = { ok: true, sessions: 0, visitors: 0, returning: 0, steps: {}, days: {}, sources: {}, devices: {}, pages: {}, products: {}, first: null };
  if (!sh || sh.getLastRow() < 2) return out;
  const last = sh.getLastRow(), CH = 5000, seenV = {}, dayV = {}, stepS = {}, prodS = {}, newV = {};
  out.first = sh.getRange(2, 1).getValue();
  // rows are in time order: read backwards in chunks and stop once we are before "from"
  for (let end = last; end >= 2; end -= CH) {
    const start = Math.max(2, end - CH + 1), rows = sh.getRange(start, 1, end - start + 1, VISITS_HEADERS.length).getValues();
    let done = false;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i], t = r[0] instanceof Date ? r[0] : new Date(r[0]);
      if (to && t >= to) continue;
      if (from && t < from) { done = true; break; }
      const ev = r[1], vid = r[2], sid = r[3];
      if (ev === 'visit') {
        out.sessions++;
        if (!seenV[vid]) { seenV[vid] = 1; out.visitors++; }
        if (r[9] !== 'yes') newV[vid] = 1; // first visit ever happened inside this period
        const day = Utilities.formatDate(t, 'Africa/Cairo', 'yyyy-MM-dd');
        const D = out.days[day] = out.days[day] || [0, 0]; D[0]++; if (!dayV[day + vid]) { dayV[day + vid] = 1; D[1]++; }
        const src = r[5] || 'direct'; out.sources[src] = (out.sources[src] || 0) + 1;
        out.devices[r[7]] = (out.devices[r[7]] || 0) + 1;
        const pg = String(r[4] || '/'); out.pages[pg] = (out.pages[pg] || 0) + 1;
      } else {
        if (!stepS[ev + sid]) { stepS[ev + sid] = 1; out.steps[ev] = (out.steps[ev] || 0) + 1; }
        if (ev === 'view') { const pg = String(r[4] || ''); if (!prodS[sid + pg]) { prodS[sid + pg] = 1; out.products[pg] = (out.products[pg] || 0) + 1; } }
      }
    }
    if (done) break;
  }
  out.returning = out.visitors - Object.keys(newV).length;
  const top = function (o, n) { return Object.keys(o).map(function (k) { return [k, o[k]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, n); };
  out.sources = top(out.sources, 12); out.pages = top(out.pages, 8); out.products = top(out.products, 10); out.devices = top(out.devices, 3);
  return out;
}

/* ---------------- shipping companies ---------------- */
// The list lives in the Script property COURIERS (edited from the dashboard); each order keeps its company in "Shipping company".
const DEFAULT_COURIERS = ['Run', 'Bosta', 'Taslem Mobasher'];
function cleanCouriers(a) {
  const seen = {};
  return [].concat(a || []).map(function (x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, 40); })
    .filter(function (x) { const k = x.toLowerCase(); if (!x || seen[k]) return false; seen[k] = 1; return true; }).slice(0, 20);
}
function getCouriers() { try { const l = cleanCouriers(JSON.parse(cfg('COURIERS') || 'null')); if (l.length) return l; } catch (e) {} return DEFAULT_COURIERS.slice(); }
function setCourier(sh, r, name) {
  const cur = String(sh.getRange(r, C['Shipping company'] + 1).getValue() || '');
  if (cur === name) return;
  sh.getRange(r, C['Shipping company'] + 1).setValue(name);
  const stamp = Utilities.formatDate(new Date(), 'Africa/Cairo', 'dd/MM HH:mm'), notes = sh.getRange(r, C['Internal notes'] + 1);
  notes.setValue((String(notes.getValue() || '') + '\n🚚 ' + stamp + ': شركة الشحن: ' + (cur ? cur + ' ← ' : '') + (name || 'بدون')).trim().slice(0, 4000));
  sh.getRange(r, C['Last update'] + 1).setValue(new Date());
}

function listOrders(sh) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const start = Math.max(2, sh.getLastRow() - 999); // newest 1000 orders
  const vals = sh.getRange(start, 1, sh.getLastRow() - start + 1, ORDERS_HEADERS.length).getValues();
  return vals.filter(function (v) { return v[C['Order ID']]; }).map(function (v) {
    let items = [], thumbs = [];
    try { items = JSON.parse(v[C['Items JSON']] || '[]'); } catch (e) {}
    try { thumbs = JSON.parse(v[C['Thumbs']] || '[]'); } catch (e) {}
    const ids = String(v[C['Photo IDs']] || '').split(',').filter(String);
    return {
      id: v[C['Order ID']], date: v[C['Date']] instanceof Date ? v[C['Date']].toISOString() : String(v[C['Date']]),
      status: v[C['Status']] || STATUSES[0], name: v[C['Name']], phone: String(v[C['Phone']]).replace(/^'/, ''),
      city: v[C['Governorate']], address: v[C['Address']], payment: v[C['Payment']],
      phone_extra: String(v[C['Additional phone']] || '').replace(/^'/, ''),
      location: v[C['Delivery latitude']] !== '' && v[C['Delivery longitude']] !== '' ? { lat: Number(v[C['Delivery latitude']]), lng: Number(v[C['Delivery longitude']]) } : null,
      payment_status: v[C['Payment status']] || 'Unconfirmed',
      payment_ref: v[C['Payment ref']] || '',
      transfer_proof: v[C['Transfer proof']] || '', transfer_ref: v[C['Transfer ref']] || '', proof_check: v[C['Proof check']] || '',
      courier: v[C['Shipping company']] || '', customer_reply: v[C['Customer reply']] || '',
      design: (function () { try { return JSON.parse(v[C['Design jobs']] || '[]'); } catch (e) { return []; } })(),
      items: items.length ? items : [{ name: v[C['Items']], option: '', qty: v[C['Units']], line: v[C['Subtotal (EGP)']] }],
      units: v[C['Units']], subtotal: v[C['Subtotal (EGP)']], delivery: v[C['Delivery (EGP)']], total: v[C['Total (EGP)']],
      notes: v[C['Customer notes']], internal: v[C['Internal notes']],
      updated: v[C['Last update']] instanceof Date ? v[C['Last update']].toISOString() : '',
      source: v[C['Source']], campaign: v[C['Campaign']],
      photos: ids.map(function (id, i) { return { id: id, thumb: thumbs[i] || '', url: 'https://drive.google.com/file/d/' + id + '/view' }; }),
    };
  }).reverse();
}

/* ---------------- editing an order from the dashboard ---------------- */

/** Changes items / quantities / prices / delivery / customer details, recalculates the totals and keeps a log. */
const PAY_LABELS = { cod: 'الدفع نقدًا عند الاستلام', instapay: 'InstaPay', vodafone: 'فودافون كاش' };
function payKind(p) { p = String(p || ''); if (/kashier|أونلاين|online/i.test(p)) return 'kashier'; if (/voda|فودافون/i.test(p)) return 'vodafone'; if (/insta/i.test(p)) return 'instapay'; if (/^cod$|cash|نقد|استلام/i.test(p)) return 'cod'; return ''; }
function editOrder(ss, sh, d) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const r = findRow(sh, d.id);
    if (!r) return { ok: false, error: 'not found' };
    const v = sh.getRange(r, 1, 1, ORDERS_HEADERS.length).getValues()[0];
    let old = []; try { old = JSON.parse(v[C['Items JSON']] || '[]'); } catch (e) {}
    const items = (d.items || []).slice(0, 30).map(function (i) {
      const qty = Math.max(1, Math.min(99, Math.round(Number(i.qty) || 1)));
      const price = Math.max(0, Math.round(Number(i.price) || 0));
      const it = { name: String(i.name || '').trim().slice(0, 120), option: String(i.option || '').trim().slice(0, 120), qty: qty, price: price, line: qty * price, custom: !!i.custom, note: String(i.note || '').slice(0, 500) };
      const src = typeof i.from === 'number' ? old[i.from] : null; // keep the framing / Mimi key of an existing line
      if (src) { if (src.crop) it.crop = src.crop; if (src.mimi_key) it.mimi_key = src.mimi_key; }
      return it;
    }).filter(function (i) { return i.name; });
    if (!items.length) return { ok: false, error: 'no_items' };
    const subtotal = items.reduce(function (n, i) { return n + i.line; }, 0);
    const delivery = Math.max(0, Math.round(Number(d.delivery != null ? d.delivery : v[C['Delivery (EGP)']]) || 0));
    const total = subtotal + delivery, units = items.reduce(function (n, i) { return n + i.qty; }, 0);
    const oldTotal = Number(v[C['Total (EGP)']] || 0);

    const log = [];
    const key = function (i) { return i.name + ' (' + i.option + ')'; };
    old.forEach(function (o) { const n = items.filter(function (i) { return key(i) === key(o); })[0]; if (!n) log.push('حذف ' + key(o)); else if (n.qty !== Number(o.qty)) log.push(key(o) + ': الكمية ' + o.qty + ' ← ' + n.qty); else if (n.price !== Number(o.price)) log.push(key(o) + ': السعر ' + o.price + ' ← ' + n.price); });
    items.forEach(function (n) { if (!old.some(function (o) { return key(o) === key(n); })) log.push('إضافة ' + key(n) + ' × ' + n.qty); });
    if (delivery !== Number(v[C['Delivery (EGP)']] || 0)) log.push('التوصيل ' + v[C['Delivery (EGP)']] + ' ← ' + delivery);

    if (d.payment && PAY_LABELS[d.payment] && payKind(v[C['Payment']]) === 'kashier' && v[C['Payment status']] === 'Paid in full' && d.payment !== 'kashier') return { ok: false, error: 'paid_online' };
    if (d.customer && d.customer.phone && !/^(\+?20)?0?1[0125]\d{8}$/.test(String(d.customer.phone).replace(/[^\d+]/g, ''))) return { ok: false, error: 'bad_phone' };
    const set = function (h, val) { sh.getRange(r, C[h] + 1).setValue(val); };
    set('Items', items.map(function (i) { return i.name + ' (' + i.option + ') × ' + i.qty; }).join('\n'));
    set('Units', units); set('Subtotal (EGP)', subtotal); set('Delivery (EGP)', delivery); set('Total (EGP)', total);
    set('Items JSON', JSON.stringify(items));
    const c = d.customer;
    if (c && typeof c === 'object') {
      const phone = String(c.phone || '').replace(/[^\d+]/g, '');
      const fields = { 'Name': c.name, 'Governorate': c.city, 'Address': c.address, 'Customer notes': c.notes };
      Object.keys(fields).forEach(function (h) { if (fields[h] != null && String(fields[h]).trim() !== String(v[C[h]])) { log.push(h === 'Name' ? 'الاسم' : h === 'Governorate' ? 'المحافظة' : h === 'Address' ? 'العنوان' : 'ملاحظات العميل'); set(h, String(fields[h]).trim().slice(0, 500)); } });
      if (phone && phone !== String(v[C['Phone']]).replace(/^'/, '')) { set('Phone', "'" + phone); log.push('الموبايل'); }
      if (c.phone_extra != null) { const pe = String(c.phone_extra).replace(/[^\d+]/g, ''); if (pe !== String(v[C['Additional phone']]).replace(/^'/, '')) { set('Additional phone', pe ? "'" + pe : ''); log.push('الهاتف الإضافي'); } }
    }
    if (total !== oldTotal) log.push('الإجمالي ' + oldTotal + ' ← ' + total);

    // payment method switch (cash on delivery ↔ InstaPay ↔ Vodafone Cash)
    let payment = String(v[C['Payment']] || ''), payStatus = String(v[C['Payment status']] || 'Unconfirmed');
    if (d.payment && PAY_LABELS[d.payment] && payKind(payment) !== d.payment) {
      const hasCustom = items.some(function (i) { return i.custom; });
      log.push('طريقة الدفع: ' + (payment || '—') + ' ← ' + PAY_LABELS[d.payment]);
      payment = PAY_LABELS[d.payment]; set('Payment', payment);
      if (payStatus !== 'Paid in full') {
        payStatus = d.payment !== 'cod' && v[C['Transfer proof']] ? 'Transfer submitted' : hasCustom ? 'Awaiting full payment' : 'Unconfirmed';
        set('Payment status', payStatus);
      }
    }
    if (log.length) {
      const stamp = Utilities.formatDate(new Date(), 'Africa/Cairo', 'dd/MM HH:mm');
      set('Internal notes', (String(v[C['Internal notes']] || '') + '\n✏️ ' + stamp + ': ' + log.join(' · ')).trim().slice(0, 4000));
    }
    set('Last update', new Date());

    // keep the "Order items" sheet (used for best sellers) in line with the order
    const itemsSh = sheet(ss, 'Order items', ITEMS_HEADERS);
    if (itemsSh.getLastRow() > 1) {
      const ids = itemsSh.getRange(2, 2, itemsSh.getLastRow() - 1, 1).getValues();
      for (let k = ids.length - 1; k >= 0; k--) if (String(ids[k][0]) === String(d.id)) itemsSh.deleteRow(k + 2);
    }
    const when = v[C['Date']] instanceof Date ? v[C['Date']] : new Date();
    const month = Utilities.formatDate(when, 'Africa/Cairo', 'yyyy-MM');
    items.forEach(function (i) { itemsSh.appendRow([when, d.id, month, i.name, i.option, i.qty, i.price, i.line, i.note || '']); });

    return { ok: true, items: items, subtotal: subtotal, delivery: delivery, total: total, units: units, changes: log, paid: payStatus === 'Paid in full', oldTotal: oldTotal, payment: payment, payment_status: payStatus };
  } finally { lock.releaseLock(); }
}

/* ---------------- website products (sold out, hide, edit, new paintings) ---------------- */
// The products live in the website code on GitHub (src/content/products/*.json + images in public/media/products/).
// The dashboard sends the change here, this makes one commit with a GitHub token, and the site rebuilds itself (~2 min).
// Needs the Script property GITHUB_TOKEN (fine-grained token: this repo only, Contents read/write, Actions read).

const GH_REPO = 'nayart99/nayart99.github.io', GH_BRANCH = 'main';
const PRODUCT_DIR = 'src/content/products/', MEDIA_DIR = 'public/media/products/';
function ghReady() { return !!cfg('GITHUB_TOKEN'); }
function gh(path, opt) {
  opt = opt || {};
  const o = { method: opt.method || 'get', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + cfg('GITHUB_TOKEN'), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } };
  if (opt.payload) { o.payload = JSON.stringify(opt.payload); o.contentType = 'application/json'; }
  const r = UrlFetchApp.fetch('https://api.github.com' + path, o);
  let body = {}; try { body = JSON.parse(r.getContentText()); } catch (e) {}
  return { code: r.getResponseCode(), body: body };
}
const decodeB64 = function (s) { return Utilities.newBlob(Utilities.base64Decode(String(s || '').replace(/\s/g, ''))).getDataAsString('UTF-8'); };

function catalogList() {
  if (!ghReady()) return { ok: false, error: 'github_not_configured' };
  const dir = gh('/repos/' + GH_REPO + '/contents/' + PRODUCT_DIR.replace(/\/$/, '') + '?ref=' + GH_BRANCH);
  if (dir.code !== 200) return { ok: false, error: 'github_' + dir.code };
  const files = (dir.body || []).filter(function (f) { return /\.json$/.test(f.name); });
  const reqs = files.map(function (f) { return { url: 'https://api.github.com/repos/' + GH_REPO + '/contents/' + f.path + '?ref=' + GH_BRANCH, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + cfg('GITHUB_TOKEN'), Accept: 'application/vnd.github+json' } }; });
  const products = UrlFetchApp.fetchAll(reqs).map(function (r) { try { return JSON.parse(decodeB64(JSON.parse(r.getContentText()).content)); } catch (e) { return null; } }).filter(Boolean);
  return { ok: true, products: products, status: catalogStatus().run || null };
}

const bi = function (v) { v = v || {}; return { en: String(v.en || v.ar || '').trim().slice(0, 1500), ar: String(v.ar || v.en || '').trim().slice(0, 1500) }; };
function cleanProduct(p) {
  const slug = String(p.slug || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(slug)) throw new Error('bad_slug');
  const img = p.images || {}, images = {};
  ['finished', 'numbered', 'reference', 'halfway', 'wall', 'timelapse_map'].forEach(function (k) {
    const v = String(img[k] || '');
    if (v && /^\/media\/[\w\/.-]+\.(webp|jpg|jpeg|png)$/.test(v)) images[k] = v;
  });
  if (!images.finished || !images.numbered) throw new Error('images_required');
  const out = {
    slug: slug, order: Math.round(Number(p.order) || 50), orientation: p.orientation === 'landscape' ? 'landscape' : 'portrait',
    badge: bi(p.badge), level: bi(p.level), name: bi(p.name), blurb: bi(p.blurb), about: bi(p.about), images: images,
    palette: (p.palette || []).filter(function (c) { return /^#[0-9a-f]{6}$/i.test(c); }).slice(0, 40),
    price: Math.max(0, Math.round(Number(p.price) || 0)), compare_price: Math.max(0, Math.round(Number(p.compare_price) || 0)),
    active: p.active !== false, sold_out: p.sold_out === true,
  };
  // time-limited deal (the website shows it and switches back by itself when it ends)
  if (p.sale && Number(p.sale.price) > 0 && !isNaN(Date.parse(p.sale.until))) out.sale = { price: Math.round(Number(p.sale.price)), was: Math.round(Number(p.sale.was) || 0) || undefined, until: String(p.sale.until).slice(0, 40), label: bi(p.sale.label) };
  if (!out.name.ar && !out.name.en) throw new Error('name_required');
  if (!out.price) throw new Error('price_required');
  if (!out.badge.ar && !out.badge.en) delete out.badge;
  return out;
}

/** d.products: full product objects to write; d.images: [{ path: 'public/media/products/<slug>/fin.webp', data: 'data:image/webp;base64,…' }] */
function catalogSave(d) {
  if (!ghReady()) return { ok: false, error: 'github_not_configured' };
  let products;
  try { products = (d.products || []).slice(0, 20).map(cleanProduct); } catch (e) { return { ok: false, error: String(e.message || e) }; }
  const images = (d.images || []).slice(0, 12);
  for (let i = 0; i < images.length; i++) {
    const im = images[i];
    if (!/^public\/media\/products\/[a-z0-9-]+\/[a-z0-9-]+\.(webp|jpg|png)$/.test(String(im.path || ''))) return { ok: false, error: 'bad_image_path' };
    if (!/^data:image\/(webp|jpeg|png);base64,/.test(String(im.data || '')) || im.data.length > 7000000) return { ok: false, error: 'bad_image' };
  }
  if (!products.length && !images.length) return { ok: false, error: 'nothing_to_save' };
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const ref = gh('/repos/' + GH_REPO + '/git/ref/heads/' + GH_BRANCH);
    if (ref.code !== 200) return { ok: false, error: 'github_' + ref.code };
    const head = ref.body.object.sha, base = gh('/repos/' + GH_REPO + '/git/commits/' + head).body.tree.sha;
    const tree = [];
    images.forEach(function (im) {
      const b = gh('/repos/' + GH_REPO + '/git/blobs', { method: 'post', payload: { content: im.data.split(',')[1], encoding: 'base64' } });
      if (b.code !== 201) throw new Error('github_blob_' + b.code);
      tree.push({ path: im.path, mode: '100644', type: 'blob', sha: b.body.sha });
    });
    products.forEach(function (p) { tree.push({ path: PRODUCT_DIR + p.slug + '.json', mode: '100644', type: 'blob', content: JSON.stringify(p, null, 2) + '\n' }); });
    const t = gh('/repos/' + GH_REPO + '/git/trees', { method: 'post', payload: { base_tree: base, tree: tree } });
    if (t.code !== 201) return { ok: false, error: 'github_tree_' + t.code };
    const msg = String(d.message || 'Products updated from the dashboard').slice(0, 200);
    const c = gh('/repos/' + GH_REPO + '/git/commits', { method: 'post', payload: { message: msg + '\n\n(from the NAY ART dashboard)', tree: t.body.sha, parents: [head] } });
    if (c.code !== 201) return { ok: false, error: 'github_commit_' + c.code };
    const u = gh('/repos/' + GH_REPO + '/git/refs/heads/' + GH_BRANCH, { method: 'patch', payload: { sha: c.body.sha } });
    if (u.code !== 200) return { ok: false, error: 'github_ref_' + u.code };
    return { ok: true, commit: c.body.sha, products: products };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
  finally { lock.releaseLock(); }
}

/* ---- website settings (src/data/settings.json) ---- */
const SETTINGS_PATH = 'src/data/settings.json';
function readRepoFile(path) {
  const r = gh('/repos/' + GH_REPO + '/contents/' + path + '?ref=' + GH_BRANCH);
  if (r.code !== 200) throw new Error('github_' + r.code);
  return JSON.parse(decodeB64(r.body.content));
}
function siteGet() {
  if (!ghReady()) return { ok: false, error: 'github_not_configured' };
  try { return { ok: true, settings: readRepoFile(SETTINGS_PATH), status: catalogStatus().run || null }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
}
/** Only the fields the dashboard may change; everything else in settings.json is kept as it is. */
function siteSave(n) {
  if (!ghReady()) return { ok: false, error: 'github_not_configured' };
  let cur;
  try { cur = readRepoFile(SETTINGS_PATH); } catch (e) { return { ok: false, error: String(e.message || e) }; }
  const txt = function (v, max) { return String(v == null ? '' : v).trim().slice(0, max || 160); };
  const bi2 = function (v) { v = v || {}; return { en: txt(v.en), ar: txt(v.ar) }; };
  const money = function (v) { const x = Math.round(Number(v)); if (!(x >= 0 && x < 1000000)) throw new Error('bad_number'); return x; };
  const phone = function (v) { const p = String(v || '').replace(/\D/g, ''); if (p && !/^01[0125]\d{8}$/.test(p)) throw new Error('bad_phone'); return p; };
  const url = function (v) { v = txt(v, 300); if (v && !/^https:\/\/[^\s<>"]+$/.test(v)) throw new Error('bad_url'); return v; };
  try {
    if ('orders_paused' in n) cur.orders_paused = !!n.orders_paused;
    if ('custom_enabled' in n) cur.custom_enabled = !!n.custom_enabled;
    if ('pause_message' in n) cur.pause_message = bi2(n.pause_message);
    if ('launch_offer' in n) cur.launch_offer = !!n.launch_offer;
    if ('announce_text' in n) cur.announce_text = bi2(n.announce_text);
    if ('announce_text2' in n) cur.announce_text2 = bi2(n.announce_text2);
    if ('delivery_fee' in n) cur.delivery_fee = money(n.delivery_fee);
    if ('free_delivery_over' in n) cur.free_delivery_over = money(n.free_delivery_over);
    if ('custom_sizes' in n) {
      const sizes = (n.custom_sizes || []).slice(0, 8).map(function (z) {
        const m = String(z.label || '').match(/(\d{2,3})\s*[×xX*]\s*(\d{2,3})/);
        if (!m) throw new Error('bad_size');
        return { label: m[1] + '×' + m[2] + ' cm', price: money(z.price) };
      });
      if (!sizes.length) throw new Error('bad_size');
      cur.custom_sizes = sizes;
    }
    if (n.payments) { cur.payments = cur.payments || {}; ['cod', 'instapay', 'vodafone_cash'].forEach(function (k) { if (k in n.payments) cur.payments[k] = !!n.payments[k]; }); }
    if ('instapay' in n) cur.instapay = phone(n.instapay);
    if ('vodafone_cash' in n) cur.vodafone_cash = phone(n.vodafone_cash);
    if ('support_phone' in n) { const p = phone(n.support_phone); if (p) { cur.phone_display = p; cur.phone_intl = '2' + p; } }
    if ('whatsapp' in n) { const p = phone(n.whatsapp); if (p) cur.whatsapp_intl = '2' + p; }
    if ('email' in n) { const e = txt(n.email, 120); if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('bad_email'); cur.email = e; }
    if (n.social) { cur.social = cur.social || {}; ['instagram', 'facebook', 'tiktok'].forEach(function (k) { if (k in n.social) cur.social[k] = url(n.social[k]); }); }
    if (n.analytics) { cur.analytics = cur.analytics || {}; if ('meta_pixel_id' in n.analytics) cur.analytics.meta_pixel_id = txt(n.analytics.meta_pixel_id, 30).replace(/\D/g, ''); if ('ga4_id' in n.analytics) cur.analytics.ga4_id = txt(n.analytics.ga4_id, 30).replace(/[^\w-]/g, ''); }
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
  if (!cur.payments.cod && !cur.payments.instapay && !cur.payments.vodafone_cash && !cur.payments.kashier) return { ok: false, error: 'no_payment' };
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const ref = gh('/repos/' + GH_REPO + '/git/ref/heads/' + GH_BRANCH);
    if (ref.code !== 200) return { ok: false, error: 'github_' + ref.code };
    const head = ref.body.object.sha, base = gh('/repos/' + GH_REPO + '/git/commits/' + head).body.tree.sha;
    const t = gh('/repos/' + GH_REPO + '/git/trees', { method: 'post', payload: { base_tree: base, tree: [{ path: SETTINGS_PATH, mode: '100644', type: 'blob', content: JSON.stringify(cur, null, 2) + '\n' }] } });
    if (t.code !== 201) return { ok: false, error: 'github_tree_' + t.code };
    const c = gh('/repos/' + GH_REPO + '/git/commits', { method: 'post', payload: { message: 'Website settings updated from the dashboard', tree: t.body.sha, parents: [head] } });
    if (c.code !== 201) return { ok: false, error: 'github_commit_' + c.code };
    const u = gh('/repos/' + GH_REPO + '/git/refs/heads/' + GH_BRANCH, { method: 'patch', payload: { sha: c.body.sha } });
    if (u.code !== 200) return { ok: false, error: 'github_ref_' + u.code };
    return { ok: true, commit: c.body.sha, settings: cur };
  } finally { lock.releaseLock(); }
}

/** Latest website build: queued / in_progress / completed + success|failure. */
function catalogStatus() {
  if (!ghReady()) return { ok: false, error: 'github_not_configured' };
  const r = gh('/repos/' + GH_REPO + '/actions/runs?per_page=1&branch=' + GH_BRANCH);
  const run = (r.body.workflow_runs || [])[0];
  return { ok: true, run: run ? { status: run.status, conclusion: run.conclusion, sha: run.head_sha, at: run.created_at, title: run.display_title } : null };
}

/* ---------------- sheets ---------------- */

/** Monthly summary with formulas, so it always matches the Orders sheet (cancelled orders excluded). */
function updateMonthly(ss) {
  const sh = ss.getSheetByName('Monthly') || ss.insertSheet('Monthly');
  if (sh.getRange('A1').getValue() === 'Month') return;
  sh.getRange('A1').setFormula(
    '=QUERY({ARRAYFORMULA(IF(Orders!A2:A="",,TEXT(Orders!A2:A,"yyyy-mm"))),Orders!M2:M,Orders!J2:J,Orders!C2:C},' +
    '"select Col1, count(Col1), sum(Col2), sum(Col3), avg(Col2) where Col1 is not null and Col4 <> \'' + CANCELLED + '\' group by Col1 order by Col1 desc ' +
    'label Col1 \'Month\', count(Col1) \'Orders\', sum(Col2) \'Revenue (EGP)\', sum(Col3) \'Units\', avg(Col2) \'Average order (EGP)\'",0)');
  sh.getRange('G1').setValue('Top products');
  sh.getRange('G2').setFormula('=QUERY(\'Order items\'!A2:I,"select D, sum(F), sum(H) where D is not null group by D order by sum(H) desc label D \'Product\', sum(F) \'Units\', sum(H) \'Revenue (EGP)\'",0)');
  sh.setFrozenRows(1);
}

/** Run once from the editor: creates the sheets, the photos folder, and asks for permissions. */
function setup() {
  const ss = book();
  const st = sheet(ss, 'Orders', ORDERS_HEADERS);
  sheet(ss, 'Order items', ITEMS_HEADERS);
  sheet(ss, 'Subscribers', SUBS_HEADERS);
  updateMonthly(ss);
  folder();
  st.getRange(2, C['Status'] + 1, st.getMaxRows() - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).build());
  [C['Items JSON'], C['Photo IDs'], C['Thumbs']].forEach(function (i) { st.hideColumns(i + 1); });
  const s1 = ss.getSheetByName('Sheet1'); if (s1 && s1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s1);
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true }); // asks for the "connect to external service" permission now
  if (!cfg('DASHBOARD_PASSWORD')) {
    const pw = 'nay-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    PropertiesService.getScriptProperties().setProperty('DASHBOARD_PASSWORD', pw);
    Logger.log('Dashboard password: ' + pw);
  }
}

function sheet(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#7A1F2B').setFontColor('#F7F3EC');
    sh.setFrozenRows(1);
  }
  // Append new fields without changing existing column positions or order history.
  if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  if (sh.getLastColumn() < headers.length) sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#7A1F2B').setFontColor('#F7F3EC');
  return sh;
}

function findRow(sh, id) {
  if (!id || sh.getLastRow() < 2) return 0;
  const f = sh.getRange(2, C['Order ID'] + 1, sh.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}

function folder() {
  const it = DriveApp.getFoldersByName(PHOTOS_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(PHOTOS_FOLDER_NAME);
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
