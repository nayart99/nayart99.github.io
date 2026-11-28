// NAY ART – browser behaviour for every page.
import { buildPBN, playReveal, showView, cropRect, drawCrop } from './pbn-preview.js';
const $ = (id) => document.getElementById(id);
const DATA = JSON.parse($('store-data').textContent);
const { lang, settings: S, products: PRODUCTS } = DATA;
const T = DATA.t;
/* ---------- time-limited deal: switch back to the normal price the moment it ends (even before the site is rebuilt) ---------- */
const dealOver = (p) => p && p.sale_until && Date.now() >= Date.parse(p.sale_until);
PRODUCTS.forEach((p) => { if (dealOver(p)) { p.price = p.regular_price; delete p.sale_until; } });
const OFFER = DATA.offer && Date.now() < Date.parse(DATA.offer.until) ? DATA.offer : null;
/* ---------- lucky wheel prize (saved in this browser): the won painting costs less until the prize ends ---------- */
const WHEEL = DATA.settings.wheel || null;
const wheelLoad = () => { try { return JSON.parse(localStorage.getItem('nay-wheel') || 'null'); } catch { return null; } };
let WHEEL_WIN = (() => { const w = wheelLoad(); return w && (w.slug || w.type === 'bogo50' || w.type === 'b2g1') && Date.now() < w.until ? w : null; })();
const wheelApply = () => {
  if (!WHEEL_WIN || (WHEEL_WIN.type && WHEEL_WIN.type !== 'price')) return;
  const p = PRODUCTS.find((x) => x.slug === WHEEL_WIN.slug && !x.sold_out);
  if (!p || !(WHEEL_WIN.price < p.price)) { if (!p || p.wheel_until) return; WHEEL_WIN = null; return; }
  p.wheel_was = p.price; p.price = WHEEL_WIN.price; p.wheel_until = WHEEL_WIN.until;
};
wheelApply();
/** Cart discount from a wheel offer: 2nd painting 50% off (bogo50) or every 3rd painting free (b2g1); the cheaper paintings get the discount. */
function wheelDiscount() {
  const w = WHEEL_WIN; if (!w || Date.now() >= w.until || (w.type !== 'bogo50' && w.type !== 'b2g1')) return 0;
  const units = [];
  cart.forEach((c) => { if (c.kind === 'custom') return; const p = productBySlug(c.slug); if (p) for (let k = 0; k < c.q; k++) units.push(Number(p.price)); });
  units.sort((a, b) => b - a);
  return units.reduce((s, v, i) => s + (w.type === 'bogo50' ? (i % 2 === 1 ? Math.round(v / 2) : 0) : (i % 3 === 2 ? v : 0)), 0);
}
const tr = (k, vars) => { let s = T[k] ?? k; if (vars) for (const v in vars) s = s.replace(`{${v}}`, vars[v]); return s; };
const cmL = (s) => (lang === 'ar' ? String(s).replace(/cm/g, 'سم') : s);
const money = (n) => { const v = Number(n).toLocaleString('en-US'); return lang === 'ar' ? `${v} ج.م` : `EGP ${v}`; };
const escapeHTML = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const phoneNumber = (v) => String(v || '').replace(/[٠-٩]/g, c => c.charCodeAt(0) - 1632).replace(/[۰-۹]/g, c => c.charCodeAt(0) - 1776).replace(/[\s()-]/g, '');
const validPhone = (v) => /^01[0125]\d{8}$/.test(phoneNumber(v));
const validLocation = (v) => v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && Math.abs(v.lat) <= 90 && Math.abs(v.lng) <= 180;
const mapsURL = (v) => 'https://www.google.com/maps?q=' + v.lat + ',' + v.lng;
let deliveryLocation = null, checkoutMap = null, mapMarker = null, checkoutDraft = null, placingOrder = false, transferProof = null;
const isTransfer = (v) => v === 'instapay' || v === 'vodafone';
const transferNumber = (v) => (v === 'vodafone' ? S.vodafone_cash : S.instapay) || S.instapay || S.vodafone_cash || '';
let addressTimer, addressRequest, addressVersion = 0;
const addressCache = new Map();
function cancelAddressLookup() {
  clearTimeout(addressTimer); addressRequest?.abort(); addressVersion++;
}
function addressFromMap(point, replace = false) {
  cancelAddressLookup();
  const version = addressVersion, field = $('f-addr'), status = $('addressStatus');
  const original = field.value;
  if (!replace && original.trim() && original !== field.dataset.mapAddress) {
    status.textContent = tr('address_keep'); return;
  }
  status.textContent = tr('address_finding');
  const key = `${lang}:${point.lat},${point.lng}`;
  addressTimer = setTimeout(async () => {
    const request = addressRequest = new AbortController();
    const timeout = setTimeout(() => request.abort(), 8000);
    try {
      let address = addressCache.get(key);
      if (!address) {
        const params = new URLSearchParams({lat:point.lat,lon:point.lng,limit:1,lang,radius:0.5});
        const response = await fetch('https://photon.komoot.io/reverse?' + params, {signal:request.signal});
        if (!response.ok) throw new Error('Address unavailable');
        const p = (await response.json()).features?.[0]?.properties;
        if (!p || !(p.street || p.name || p.district || p.city)) throw new Error('No address');
        address = [...new Set([p.housenumber, p.street || p.name, p.district, p.city, p.county, p.state, p.country].filter(Boolean))].join(lang === 'ar' ? '، ' : ', ');
        if (address.length < 8) throw new Error('Incomplete address');
        if (addressCache.size >= 20) addressCache.delete(addressCache.keys().next().value);
        addressCache.set(key, address);
      }
      if (version !== addressVersion || !field.isConnected) return;
      if (field.value !== original) { status.textContent = tr('address_keep'); return; }
      field.value = address; field.dataset.mapAddress = address;
      field.dispatchEvent(new Event('input', {bubbles:true}));
      status.textContent = tr('address_review');
    } catch {
      if (version === addressVersion && field.isConnected) status.textContent = tr('address_manual');
    } finally { clearTimeout(timeout); }
  }, 1000);
}
function rememberCheckout() {
  if (!$('coForm')) return;
  checkoutDraft = {name:$('f-name').value,phone:$('f-phone').value,phone_extra:$('f-phone-extra').value,city:$('f-city').value,addr:$('f-addr').value,notes:$('f-note').value,location:deliveryLocation};
}
// Governorate centres (same order as T.gov) — the map jumps there when the customer picks a governorate.
const GOV_CENTER = [[30.0444,31.2357],[30.0131,31.2089],[31.2001,29.9187],[30.3292,31.2168],[31.0409,31.3785],[30.5877,31.502],[30.7865,31.0004],[30.5972,30.9876],[31.0364,30.4706],[31.1107,30.9388],[31.4165,31.8133],[31.2653,32.3019],[30.5965,32.2715],[29.9668,32.5498],[29.3084,30.8428],[29.0661,31.0994],[28.1099,30.7503],[27.18,31.1837],[26.5591,31.6957],[26.1551,32.716],[25.6872,32.6396],[24.0889,32.8998],[27.2579,33.8116],[31.3543,27.2373],[31.1316,33.7984],[28.2364,33.6254],[25.4517,30.5455]];
const EG_BOX = '24.6,21.9,37.1,31.8'; // lon_min,lat_min,lon_max,lat_max
let locPrecise = false;
/** Pop-up with the exact steps to switch location on for this phone / browser, then "try again" or "I'll pick it myself". */
async function initDeliveryMap() {
  const container = $('deliveryMap');
  try {
    const { default: L } = await import('leaflet');
    if (!container.isConnected) return;
    const gi = Number($('f-city')?.value || 0), gc = GOV_CENTER[gi] || GOV_CENTER[0];
    const point = validLocation(deliveryLocation) ? deliveryLocation : { lat: gc[0], lng: gc[1] };
    const map = checkoutMap = L.map(container, { scrollWheelZoom: false, tap: true }).setView([point.lat, point.lng], validLocation(deliveryLocation) ? 17 : 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
    const icon = L.divIcon({ className: 'delivery-pin', html: '<span></span>', iconSize: [28, 36], iconAnchor: [14, 36] });
    let acc = null;
    const status = (msg, warn) => { const el = $('locationStatus'); el.textContent = msg; el.classList.toggle('warn', !!warn); };
    const choose = (latlng, how, accuracy) => {
      if (!container.isConnected || checkoutMap !== map) return;
      deliveryLocation = { lat: Number(latlng.lat.toFixed(6)), lng: Number(latlng.lng.toFixed(6)) };
      locPrecise = how === 'gps' ? !(accuracy > 150) : true;
      if (mapMarker) mapMarker.setLatLng(latlng); else {
        mapMarker = L.marker(latlng, { icon, draggable: true, autoPan: true, alt: tr('f_location') }).addTo(map);
        mapMarker.on('dragend', () => choose(mapMarker.getLatLng(), 'drag'));
      }
      if (acc) { acc.remove(); acc = null; }
      if (how === 'gps' && accuracy) acc = L.circle(latlng, { radius: accuracy, color: '#7A1F2B', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(map);
      if (how === 'gps' && accuracy > 150) status(tr('location_rough', { m: Math.round(accuracy) }), true);
      else status(tr(how === 'gps' ? 'location_found' : 'location_selected'));
      $('locationLink').href = mapsURL(deliveryLocation); $('locationLink').hidden = false;
      $('locationError').hidden = true;
      addressFromMap(deliveryLocation);
    };
    if (validLocation(deliveryLocation)) { choose(deliveryLocation, 'saved'); status(tr('location_saved')); }
    $('useMapAddress').onclick = () => {
      if (validLocation(deliveryLocation)) addressFromMap(deliveryLocation, true);
      else $('addressStatus').textContent = tr('location_not_selected');
    };
    // a tap far zoomed out would drop the pin kilometres away: zoom in on that spot first
    map.on('click', (e) => {
      if (map.getZoom() < 15) { map.setView(e.latlng, Math.min(map.getZoom() + 3, 17)); status(tr('location_zoom_more')); return; }
      choose(e.latlng, 'tap');
    });
    $('useMapCenter').onclick = () => { if (map.getZoom() < 15) { map.setZoom(16); status(tr('location_zoom_more')); return; } choose(map.getCenter(), 'center'); };
    // governorate picked → show that governorate (unless the pin is already placed)
    $('f-city')?.addEventListener('change', (e) => { const c = GOV_CENTER[Number(e.target.value)]; if (c && !mapMarker) map.setView(c, 11); });
    // search a place, street or compound
    const box = $('locSearch'), list = $('locResults');
    let st = null, ctl = null;
    const showResults = (items) => {
      list.innerHTML = items.map((r, i) => `<li><button type="button" data-i="${i}"><b>${escapeHTML(r.t)}</b><small>${escapeHTML(r.s)}</small></button></li>`).join('') || `<li class="none">${tr('location_no_results')}</li>`;
      list.hidden = false;
      list.querySelectorAll('button').forEach((b) => b.onclick = () => { const r = items[+b.dataset.i]; list.hidden = true; box.value = r.t; const ll = L.latLng(r.lat, r.lng); map.setView(ll, r.street ? 17 : 16); choose(ll, 'search'); status(tr('location_search_set')); });
    };
    box.addEventListener('input', () => {
      clearTimeout(st); const q = box.value.trim(); if (q.length < 3) { list.hidden = true; return; }
      st = setTimeout(async () => {
        ctl?.abort(); ctl = new AbortController();
        try {
          const c = map.getCenter();
          const params = new URLSearchParams({ q, limit: 6, bbox: EG_BOX, lat: c.lat, lon: c.lng, ...(lang === 'ar' ? {} : { lang: 'en' }) });
          const j = await (await fetch('https://photon.komoot.io/api/?' + params, { signal: ctl.signal })).json();
          showResults((j.features || []).map((f) => { const p = f.properties || {}; return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], street: !!(p.street || p.housenumber),
            t: [p.name, p.housenumber && p.street ? p.housenumber + ' ' + p.street : p.street].filter(Boolean).join('، ') || p.city || p.state || q,
            s: [...new Set([p.district, p.city, p.county, p.state].filter(Boolean))].join(lang === 'ar' ? '، ' : ', ') }; }));
        } catch (e) { if (e.name !== 'AbortError') { list.innerHTML = `<li class="none">${tr('location_search_error')}</li>`; list.hidden = false; } }
      }, 400);
    });
    box.addEventListener('focus', () => setTimeout(() => box.scrollIntoView({ block: 'start', behavior: 'smooth' }), 250));
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('button')?.click(); } });
    document.addEventListener('click', (e) => { if (!e.target.closest('.loc-search')) list.hidden = true; });
    requestAnimationFrame(() => { if (container.isConnected) map.invalidateSize(); });
    // no location-permission request: the customer searches, taps or drags the pin
    if (validLocation(deliveryLocation)) locPrecise = true;
  } catch { if (container.isConnected) { $('locationStatus').textContent = tr('location_load_error'); $('useMapCenter').disabled = true; } }
}
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

/* ---------- analytics ---------- */
function track(event, p = {}) {
  try {
    if (window.gtag) window.gtag('event', event, p);
    if (window.fbq) {
      const map = { view_item: 'ViewContent', add_to_cart: 'AddToCart', begin_checkout: 'InitiateCheckout', purchase: 'Purchase', generate_lead: 'Lead', contact: 'Contact' };
      if (map[event]) window.fbq('track', map[event], { value: p.value, currency: 'EGP', content_ids: (p.items || []).map((i) => i.item_id), content_type: 'product' });
    }
    if (window.clarity) window.clarity('event', event);
  } catch {}
  visitStep({ view_item: 'view', add_to_cart: 'cart', begin_checkout: 'checkout', purchase: 'order', contact: p.method === 'whatsapp' ? 'whatsapp' : '', generate_lead: p.method === 'custom_photo' ? 'photo' : '' }[event]);
}
// remember where the visitor came from (first visit only)
(() => {
  try {
    if (sessionStorage.getItem('nay-src')) return;
    const q = new URLSearchParams(location.search);
    const src = {};
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'fbclid', 'gclid'].forEach((k) => { if (q.get(k)) src[k] = q.get(k); });
    src.referrer = document.referrer || '';
    src.landing = location.pathname;
    sessionStorage.setItem('nay-src', JSON.stringify(src));
  } catch {}
})();
const source = () => { try { return JSON.parse(sessionStorage.getItem('nay-src')) || {}; } catch { return {}; } };

/** Where the visitor came from: the ad's utm_source, else the site that sent them (Instagram, Facebook, TikTok, Google…), else direct. */
function trafficSource() {
  const src = source(), host = (() => { try { return new URL(src.referrer).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  return String(src.utm_source || (src.fbclid ? 'facebook' : src.gclid ? 'google' : /instagram/.test(host) ? 'instagram' : /facebook|fb\.|messenger/.test(host) ? 'facebook' : /tiktok/.test(host) ? 'tiktok' : /google\./.test(host) ? 'google' : /whatsapp|wa\.me/.test(host) ? 'whatsapp' : host && host !== location.hostname ? host : 'direct')).toLowerCase().slice(0, 60);
}
/* ---------- visit counter (shown in the dashboard: visits → saw a painting → cart → checkout → order) ---------- */
// One row per visit + one per step the visitor reaches. Bots, previews and the owner's own devices (logged into /admin) are not counted.
const visit = (() => {
  try {
    const ua = navigator.userAgent || '';
    const test = sessionStorage.getItem('nay-track-test') === '1';
    if (!S.orders_endpoint || navigator.webdriver && !test || /bot|crawl|spider|slurp|lighthouse|headless|preview|facebookexternalhit|whatsapp\/|telegram/i.test(ua)) return null;
    if (/^(localhost|127\.|\[::1\])/.test(location.hostname) && !test) return null;
    if (localStorage.getItem('nay-owner') === '1') return null;
    const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    let vid = localStorage.getItem('nay-vid'); const ret = !!vid;
    if (!vid) { vid = rid(); localStorage.setItem('nay-vid', vid); }
    let ses = null; try { ses = JSON.parse(localStorage.getItem('nay-ses')); } catch {}
    const now = Date.now(), fresh = !ses || now - ses.last > 30 * 60e3; // a new visit after 30 minutes away
    if (fresh) ses = { id: rid(), last: now, steps: {} };
    ses.last = now; localStorage.setItem('nay-ses', JSON.stringify(ses));
    const src = source(), from = trafficSource();
    const w = Math.min(screen.width, screen.height), device = /iPad|Tablet/i.test(ua) || (w >= 600 && /Android|Mobi/i.test(ua)) ? 'tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'mobile' : 'desktop';
    const base = { type: 'visit', vid, sid: ses.id, src: from, campaign: src.utm_campaign || '', device, lang, ret };
    const send = (e, path) => {
      const body = JSON.stringify({ ...base, e, path: path || location.pathname });
      try { if (navigator.sendBeacon && navigator.sendBeacon(S.orders_endpoint, body)) return; } catch {}
      fetch(S.orders_endpoint, { method: 'POST', body, keepalive: true, mode: 'no-cors' }).catch(() => {});
    };
    if (fresh) send('visit', src.landing || location.pathname);
    return { step(e) {
      let s = null; try { s = JSON.parse(localStorage.getItem('nay-ses')); } catch {}
      if (!s || s.id !== ses.id) s = ses;
      const k = e === 'view' ? 'view:' + location.pathname : e; // each painting page counts once per visit
      if (s.steps[k]) return;
      s.steps[k] = 1; s.last = Date.now(); localStorage.setItem('nay-ses', JSON.stringify(s)); send(e);
    } };
  } catch { return null; }
})();
function visitStep(e) { try { if (e && visit) visit.step(e); } catch {} }

/* ---------- toast ---------- */
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2200); }

/* ---------- cart ---------- */
let cart = store.get('nay-cart', []).filter((c) => c.kind === 'custom' ? S.custom_enabled !== false && S.custom_sizes[c.size] : PRODUCTS.some((p) => p.slug === c.slug && !p.sold_out)); // sold-out paintings leave the cart
const photos = {}; // custom photos kept in memory as a fallback
// Custom photos are large, so they live in IndexedDB (survives page changes), not localStorage.
const photoDB = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => { try { const r = indexedDB.open('nay-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } }));
  const run = (mode, fn) => open().then((db) => new Promise((res, rej) => { const tx = db.transaction('p', mode); const q = fn(tx.objectStore('p')); tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error); })).catch(() => null);
  return { put: (k, v) => run('readwrite', (s) => s.put(v, k)), get: (k) => run('readonly', (s) => s.get(k)), del: (k) => run('readwrite', (s) => s.delete(k)) };
})();
const dropPhoto = (k) => { delete photos[k]; store.del('nay-photo-' + k); photoDB.del(k); };
const productBySlug = (s) => PRODUCTS.find((p) => p.slug === s);
function lineInfo(c) {
  if (c.kind === 'custom') {
    const s = S.custom_sizes[c.size];
    return { name: tr('custom_card_title'), sub: `${cmL(s.label)} · ${c.orLabel || c.or}`, img: c.thumb || S.custom_example_num, price: s.price, option: `${s.label} / ${c.or}`, display: `${cmL(s.label)} / ${c.orLabel || c.or}` };
  }
  const p = productBySlug(c.slug);
  return { name: p.name, sub: tr('card_sub'), img: p.img, price: p.price, option: '40×50 cm', display: cmL('40×50 cm') };
}
const save = () => store.set('nay-cart', cart);
function counts() { $('cartCount').textContent = cart.reduce((s, c) => s + c.q, 0); }
function bump() { const b = $('cartBtn'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
function totals() { const sub = cart.reduce((s, c) => s + lineInfo(c).price * c.q, 0); const free = S.free_delivery_over > 0 && sub >= S.free_delivery_over; const ship = cart.length && !free ? Number(S.delivery_fee) : 0; const disc = Math.min(sub, wheelDiscount()); return { sub, ship, disc, total: sub - disc + ship }; }
const shipText = (t) => (cart.length && t.ship === 0 ? tr('free_delivery') : money(t.ship));
function gaItems() { return cart.map((c) => { const l = lineInfo(c); return { item_id: c.kind === 'custom' ? 'custom-' + S.custom_sizes[c.size].label : c.slug, item_name: l.name, item_variant: l.option, price: l.price, quantity: c.q }; }); }

function addKit(slug, q = 1) {
  if ((productBySlug(slug) || {}).sold_out) { toast(tr('sold_out_toast')); return; }
  const ex = cart.find((c) => c.key === slug);
  if (ex) ex.q += q; else cart.push({ key: slug, kind: 'kit', slug, q });
  save(); counts(); bump();
  const p = productBySlug(slug);
  toast(`${p.name} ${tr('added')}`);
  track('add_to_cart', { currency: 'EGP', value: p.price * q, items: [{ item_id: slug, item_name: p.name, price: p.price, quantity: q }] });
}

let view = 'cart';
function openDrawer(v = 'cart') { view = v; renderDrawer(); $('drawer').classList.add('on'); $('scrim').classList.add('on'); $('drawer').setAttribute('aria-hidden', 'false'); if (v === 'checkout') track('begin_checkout', { currency: 'EGP', value: totals().total, items: gaItems() }); }
function closeDrawer() { if (placingOrder) return; rememberCheckout(); $('drawer').classList.remove('on'); $('scrim').classList.remove('on'); $('drawer').setAttribute('aria-hidden', 'true'); if (view === 'done') view = 'cart'; }

function renderDrawer() {
  cancelAddressLookup();
  if (checkoutMap) { checkoutMap.remove(); checkoutMap = null; mapMarker = null; }
  const body = $('drawerBody'), foot = $('drawerFoot'), t = totals();
  if (view === 'done') return;
  if (view === 'cart') {
    $('drawerTitle').textContent = tr('your_cart');
    if (!cart.length) { body.innerHTML = `<div class="empty"><img src="/media/brand/mark.png" alt=""><p>${tr('cart_empty')}</p><a class="btn" href="${DATA.base}#shop" data-close>${tr('see_canvases')}</a></div>`; foot.innerHTML = ''; return; }
    body.innerHTML = cart.map((c) => { const l = lineInfo(c); return `<div class="line"><img src="${l.img}" alt=""><div style="min-width:0"><div class="t">${l.name}</div><div class="s">${l.sub}</div>
      <div class="qty"><button data-dec="${c.key}" aria-label="${tr('dec')}">−</button><span>${c.q}</span><button data-inc="${c.key}" aria-label="${tr('inc')}">+</button></div><button class="rm" data-rm="${c.key}">${tr('remove')}</button></div>
      <div class="p price">${money(l.price * c.q)}</div></div>`; }).join('');
    foot.innerHTML = `<div class="row"><span>${tr('subtotal')}</span><span class="price">${money(t.sub)}</span></div>
      ${t.disc ? `<div class="row disc"><span>${tr('wh_disc')}</span><span class="price">−${money(t.disc)}</span></div>` : ''}
      <div class="row"><span>${tr('delivery')}</span><span class="price">${shipText(t)}</span></div>
      ${S.free_delivery_over > 0 && t.ship > 0 ? `<p class="free-hint">${tr('free_delivery_hint', { n: money(S.free_delivery_over - t.sub) })}</p>` : ''}
      <div class="row total"><span>${tr('total')}</span><span class="price">${money(t.total)}</span></div>
      ${S.orders_paused ? `<p class="paused-note">${S.pause_message || tr('orders_paused')}</p><button class="btn btn-primary" disabled>${tr('checkout')}</button>` : `<button class="btn btn-primary" id="toCheckout">${tr('checkout')}</button>`}`;
    return;
  }
  // checkout
  $('drawerTitle').textContent = tr('delivery_details');
  const hasCustom = cart.some((c) => c.kind === 'custom');
  const saved = checkoutDraft || store.get('nay-customer', {});
  deliveryLocation = validLocation(saved.location) ? saved.location : null;
  const esc = escapeHTML;
  const pays = [S.payments.kashier && S.orders_endpoint && ['kashier', tr('pay_kashier')], !hasCustom && S.payments.cod && ['cod', tr('pay_cod')], S.payments.instapay && ['instapay', tr('pay_instapay')], S.payments.vodafone_cash && ['vodafone', tr('pay_vodafone')]].filter(Boolean);
  body.innerHTML = `<button class="back" id="backCart">${tr('back_cart')}</button>
  <form class="checkout" id="coForm" novalidate>
    <div class="field"><label for="f-name">${tr('f_name')}</label><input id="f-name" required autocomplete="name" value="${esc(saved.name)}"><span class="err" hidden></span></div>
    <div class="field"><label for="f-phone">${hasCustom ? tr('f_phone_wa') : tr('f_phone')}</label><input id="f-phone" type="tel" required inputmode="tel" autocomplete="tel" placeholder="01xxxxxxxxx" value="${esc(saved.phone)}"><span class="err" hidden></span></div>
    <div class="field"><label for="f-phone-extra">${tr('f_phone_extra')}</label><input id="f-phone-extra" type="tel" inputmode="tel" autocomplete="section-extra tel" placeholder="01xxxxxxxxx" value="${esc(saved.phone_extra)}"><span class="err" hidden></span></div>
    <div class="field"><label for="f-city">${tr('f_city')}</label><select id="f-city">${T.gov.map((g, i) => `<option value="${i}" ${String(saved.city) === String(i) ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
    <div class="field"><label for="f-addr">${tr('f_addr')}</label><textarea id="f-addr" required minlength="8" rows="3" autocomplete="street-address" aria-describedby="addressStatus" placeholder="${tr('f_addr_hint')}">${esc(saved.addr)}</textarea><p class="field-help" id="addressStatus" aria-live="polite">${tr('address_review')}</p><button class="btn" type="button" id="useMapAddress">${tr('address_use_map')}</button><span class="err" hidden></span></div>
    <div class="field location-field"><label id="locationLabel">${tr('f_location')}</label><p class="field-help">${tr('location_hint')}</p><div class="loc-search"><input id="locSearch" type="search" autocomplete="off" placeholder="${tr('location_search_ph')}" aria-label="${tr('location_search_ph')}"><ul id="locResults" class="loc-results" hidden></ul></div><div class="delivery-map" id="deliveryMap" role="region" aria-labelledby="locationLabel"></div><div class="location-actions"><button class="btn" type="button" id="useMapCenter">${tr('location_center')}</button></div><p class="field-help" id="locationStatus" aria-live="polite">${tr('location_not_selected')}</p><a id="locationLink" target="_blank" rel="noopener" hidden>${tr('location_open')}</a><span class="err" id="locationError" hidden></span></div>
    ${hasCustom ? '<p class="order-note">' + tr('custom_payment_notice') + ((S.instapay || S.vodafone_cash) ? '<br><b>' + tr('custom_pay_numbers', { num: S.instapay || S.vodafone_cash }) + '</b>' : '') + '</p>' : ''}
    <div class="field"><label>${tr('f_pay')}</label><div class="pay">${pays.map(([v, l], i) => `<label><input type="radio" name="pay" id="pay-${v}" value="${v}" ${i === 0 ? 'checked' : ''}> ${l}</label>`).join('')}</div><span class="err" id="paymentError" hidden></span>${!pays.length ? '<p class="err">' + tr('payment_unavailable') + '</p>' : ''}</div>
    <div class="transfer-box" id="transferBox" hidden>
      <b class="tb-title">${tr('tr_title')}</b>
      <p id="trStep"></p>
      <p>${tr('tr_step2')}</p>
      <label class="btn tb-upload" for="trProof"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/></svg><span id="trUploadLbl">${tr('tr_upload')}</span></label>
      <input type="file" id="trProof" accept="image/*" hidden>
      <img id="trPreview" alt="" hidden>
      <span class="err" id="trError" hidden></span>
      <label for="trRef" class="tb-ref">${tr('tr_ref')}</label><input id="trRef" inputmode="numeric" autocomplete="off">
    </div>
    <div class="field"><label for="f-note">${tr('f_note')}</label><input id="f-note" value="${esc(saved.notes)}"></div>
  </form>`;
  foot.innerHTML = `${t.disc ? `<div class="row disc"><span>${tr('wh_disc')}</span><span class="price">−${money(t.disc)}</span></div>` : ''}<div class="row"><span>${tr('delivery')}</span><span class="price">${shipText(t)}</span></div><div class="row total"><span>${tr('total')}</span><span class="price">${money(t.total)}</span></div><button class="btn btn-primary" id="placeOrder" ${!pays.length ? 'disabled' : ''}>${tr('place_order')}</button>`;
  $('coForm').addEventListener('submit', e => { e.preventDefault(); placeOrder($('placeOrder')); });
  const syncPay = () => {
    const v = document.querySelector('input[name=pay]:checked')?.value, on = isTransfer(v) && !!S.orders_endpoint;
    $('transferBox').hidden = !on;
    $('placeOrder').textContent = on ? tr('place_order_transfer') : tr('place_order');
    if (on) { const num = transferNumber(v); $('trStep').innerHTML = escapeHTML(tr('tr_step', { amount: money(t.total), num, method: v === 'vodafone' ? tr('pay_vodafone') : 'InstaPay' })) + (num ? ` <button type="button" class="sup-copy" data-copy="${escapeHTML(num)}">${tr('copy')}</button><span class="num" hidden>${escapeHTML(num)}</span>` : ''); }
  };
  document.querySelectorAll('input[name=pay]').forEach((r) => r.addEventListener('change', syncPay));
  $('trProof').addEventListener('change', (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (!f.type.startsWith('image/')) { toast(tr('bad_file')); return; }
    const r = new FileReader();
    r.onload = () => { const im = new Image(); im.onload = () => { const s = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); transferProof = c.toDataURL('image/jpeg', 0.85); showProof(); }; im.src = r.result; };
    r.readAsDataURL(f);
  });
  const showProof = () => { const i = $('trPreview'); if (!i) return; i.hidden = !transferProof; if (transferProof) { i.src = transferProof; $('trUploadLbl').textContent = tr('tr_change'); $('trError').hidden = true; } };
  showProof(); syncPay();
  initDeliveryMap();
}

function orderText(o) {
  const lines = o.items.map((i) => `• ${i.name} (${i.display}) × ${i.qty} = ${money(i.line)}`).join('\n');
  return `${lang === "ar" ? "طلب NAY ART رقم" : "NAY ART order"} ${o.id}\n${lines}\n${tr('delivery')}: ${money(o.delivery)}\n${tr('total')}: ${money(o.total)}\n${tr('payment')}: ${o.payment_label}${o.items.some(i => i.custom) ? '\n' + tr('custom_payment_notice') + '\n' + tr('terms_cart') : ''}\n\n${o.customer.name}\n${o.customer.phone}${o.customer.phone_extra ? '\n' + tr('f_phone_extra') + ': ' + o.customer.phone_extra : ''}\n${mapsURL(o.customer.location)}\n${o.customer.city} – ${o.customer.address}${o.customer.notes ? '\n' + o.customer.notes : ''}${o.items.some((i) => i.custom) ? '\n\n' + (lang === 'ar' ? '(سأرسل لكم الصورة المطلوبة للوحة في هذه المحادثة)' : '(I will send the custom photo in this chat)') : ''}`;
}
const waLink = (text) => `https://wa.me/${S.whatsapp_intl}?text=${encodeURIComponent(text)}`;

async function placeOrder(btn) {
  if (placingOrder || !cart.length || !$('coForm')) return;
  if (S.orders_paused) { toast(S.pause_message || tr('orders_paused')); return; }
  const rules = [['f-name', (v) => v.trim().length >= 3, 'err_name'], ['f-phone', validPhone, 'err_phone'], ['f-phone-extra', v => !v.trim() || validPhone(v), 'err_phone'], ['f-addr', (v) => v.trim().length >= 8, 'err_addr']];
  let ok = true;
  rules.forEach(([id, test, msg]) => { const el = $(id), err = el.parentElement.querySelector('.err'); if (!test(el.value)) { ok = false; err.textContent = tr(msg); err.hidden = false; } else err.hidden = true; });
  if (!validLocation(deliveryLocation)) { ok = false; $('locationError').textContent = tr('err_location'); $('locationError').hidden = false; }
  else if (!locPrecise) { ok = false; $('locationError').textContent = tr('err_location_rough'); $('locationError').hidden = false; } else $('locationError').hidden = true;
  const hasCustom = cart.some(c => c.kind === 'custom');
  const payV = document.querySelector('input[name=pay]:checked')?.value;
  const allowed = {kashier:S.payments.kashier && S.orders_endpoint,cod:!hasCustom && S.payments.cod,instapay:S.payments.instapay,vodafone:S.payments.vodafone_cash};
  if (!allowed[payV]) { ok = false; $('paymentError').textContent = tr('err_payment'); $('paymentError').hidden = false; }
  if (allowed[payV] && isTransfer(payV) && S.orders_endpoint && !transferProof) { ok = false; $('trError').textContent = tr('err_proof'); $('trError').hidden = false; }
  if (!ok) { $('coForm').querySelector('.err:not([hidden])')?.parentElement.scrollIntoView({block:'center',behavior:'smooth'}); return; }
  const t = totals();
  const payLabel = { kashier: tr('pay_kashier'), cod: tr('pay_cod'), instapay: 'InstaPay', vodafone: tr('pay_vodafone') }[payV];
  const d = new Date();
  const id = `NA-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;
  const cityIdx = $('f-city').value;
  const customer = { name: $('f-name').value.trim(), phone: phoneNumber($('f-phone').value), phone_extra: phoneNumber($('f-phone-extra').value), location: {...deliveryLocation}, city: T.gov[cityIdx], address: $('f-addr').value.trim(), notes: $('f-note').value.trim() };
  store.set('nay-customer', { name: customer.name, phone: customer.phone, phone_extra:customer.phone_extra, location:customer.location, city: cityIdx, addr: customer.address });
  const items = cart.map((c) => { const l = lineInfo(c); return { slug: c.kind === 'custom' ? 'custom' : c.slug, name: l.name, option: l.option, display: l.display, qty: c.q, price: l.price, line: l.price * c.q, custom: c.kind === 'custom', note: c.note || '', key: c.key, thumb: c.kind === 'custom' ? c.thumb || '' : '', ...(c.kind === 'custom' && c.crop ? { crop: c.crop } : {}), ...(c.kind === 'custom' && c.mimi ? { mimi_key: c.mimi } : {}) }; });
  const order = { type: 'order', id, created: d.toISOString(), lang, customer, payment: payV, payment_label: payLabel, items, subtotal: t.sub, delivery: t.ship, total: t.total, source: { ...source(), via: trafficSource() }, page: location.href };
  if (WHEEL_WIN && Date.now() < WHEEL_WIN.until) {
    if (WHEEL_WIN.slug && items.some((i) => i.slug === WHEEL_WIN.slug)) order.wheel = { type: 'price', slug: WHEEL_WIN.slug, price: WHEEL_WIN.price, was: WHEEL_WIN.was };
    else if (t.disc) order.wheel = { type: WHEEL_WIN.type, discount: t.disc };
  }
  const transfer = isTransfer(payV) && transferProof ? { data: transferProof, ref: ($('trRef')?.value || '').trim() } : null;
  placingOrder = true; btn.disabled = true; btn.textContent = tr('placing');
  const photoList = (await Promise.all(cart.filter((c) => c.kind === 'custom').map(async (c) => ({ key: c.key, name: c.file || 'photo.jpg', data: photos[c.key] || (await photoDB.get(c.key)) || store.get('nay-photo-' + c.key, '') })))).filter((p) => p.data);

  btn.disabled = true; btn.textContent = tr('placing');
  let sent = false, reply = {};
  if (S.orders_endpoint) {
    // Up to 3 tries (weak mobile networks). The server ignores a repeated order id, so a retry never doubles an order.
    const body = JSON.stringify({ ...order, photos: photoList, ...(transfer ? { transfer } : {}) });
    for (let attempt = 0; attempt < 3 && !sent; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt));
      const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 90000);
      try {
        const res = await fetch(S.orders_endpoint, { method: 'POST', body, signal: ctrl.signal });
        reply = await res.json().catch(() => ({}));
        sent = res.ok && reply.ok === true;
        if (sent && reply.duplicate_of) order.id = reply.duplicate_of; // same order sent twice: show the number of the first one
        if (reply.ok === false) break; // the server answered with a reason (and keeps a copy itself): no retry
      } catch { reply = {}; }
      clearTimeout(timer);
    }
    // Still nothing from the server (network, Google error page…): send a light copy so the order is never lost.
    if (!sent && reply.ok !== false) {
      const copy = JSON.stringify({ ...order, type: 'order_backup', transfer: transfer ? { ref: transfer.ref || '' } : undefined });
      try { if (!(navigator.sendBeacon && navigator.sendBeacon(S.orders_endpoint, copy))) fetch(S.orders_endpoint, { method: 'POST', body: copy, keepalive: true, mode: 'no-cors' }).catch(() => {}); } catch {}
    }
  }
  placingOrder = false;
  if (reply.error === 'proof_rejected' || reply.error === 'transfer_proof_required') {
    // The screenshot isn't a transfer receipt: keep the cart and ask for the right screenshot.
    btn.disabled = false; btn.textContent = tr('place_order_transfer');
    transferProof = null; if ($('trPreview')) { $('trPreview').hidden = true; $('trPreview').removeAttribute('src'); } if ($('trUploadLbl')) $('trUploadLbl').textContent = tr('tr_upload'); if ($('trProof')) $('trProof').value = '';
    $('trError').textContent = tr(reply.error === 'proof_rejected' ? 'err_proof_rejected' : 'err_proof'); $('trError').hidden = false;
    $('transferBox')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return;
  }
  checkoutDraft = null;
  if (payV === 'kashier' && sent && reply.payUrl) {
    // Card / wallet: go to Kashier's secure page; the purchase is tracked when the payment is confirmed on /pay.
    store.set('nay-pending-pay', { id, total: t.total, ship: t.ship, items: gaItems(), custom: order.items.some((i) => i.custom), at: Date.now() });
    cart.forEach((c) => c.kind === 'custom' && dropPhoto(c.key));
    cart = []; save(); counts();
    btn.textContent = tr('pay_redirecting');
    location.href = reply.payUrl;
    return;
  }
  showDone(order, sent && payV !== 'kashier');
  if (payV !== 'kashier') track('purchase', { transaction_id: order.id, currency: 'EGP', value: t.total, shipping: t.ship, items: gaItems() });
  cart.forEach((c) => c.kind === 'custom' && dropPhoto(c.key));
  cart = []; save(); counts();
}

function showDone(o, sent) {
  view = 'done';
  const hasCustom = o.items.some((i) => i.custom);
  const first = o.customer.name.split(' ')[0];
  $('drawerTitle').textContent = tr('order_placed');
  const proofSent = sent && isTransfer(o.payment) && !!S.orders_endpoint;
  if (proofSent) transferProof = null;
  const payNote = proofSent ? '' : o.payment === 'kashier' ? tr('pay_online_fail') : o.payment === 'instapay' && S.instapay ? tr('pay_after_insta', { id: S.instapay }) : o.payment === 'vodafone' && S.vodafone_cash ? tr('pay_after_voda', { id: S.vodafone_cash }) : o.payment !== 'cod' ? tr('pay_after_wa') : '';
  const rows = o.items.map((i) => `<div class="row"><span>${i.name} (${i.display}) × ${i.qty}</span><span class="price">${money(i.line)}</span></div>`).join('');
  $('drawerBody').innerHTML = `<div class="done-box"><img src="/media/brand/mark.png" alt=""><h2 style="font-size:2rem">${escapeHTML(tr('thanks', { name: first }))}</h2>
    <p style="color:var(--ink-soft)">${sent ? (proofSent ? tr('thanks_transfer') : hasCustom ? tr('thanks_custom') : tr('thanks_kit')) : S.orders_endpoint ? tr('order_fail') : tr('order_wa_step')}</p><span class="ord">${o.id}</span></div>
    ${hasCustom && !proofSent ? `<p class="order-note">${tr('custom_payment_notice')}</p>` : ''}
    ${payNote ? `<p class="order-note">${payNote}</p>` : ''}
    <div class="summary-mini">${rows}<div class="row"><span>${tr('delivery')}</span><span class="price">${money(o.delivery)}</span></div><div class="row total"><span>${tr('total')}</span><span class="price">${money(o.total)}</span></div><div class="row"><span>${tr('payment')}</span><span>${o.payment_label}</span></div></div>`;
  const wa = `<a class="btn wa-btn${sent ? '' : ' btn-primary'}" href="${waLink(orderText(o))}" target="_blank" rel="noopener">${tr('send_wa')}</a>`;
  $('drawerFoot').innerHTML = (!sent || payNote ? wa : '') + `<a class="btn" href="${DATA.base}#shop" data-close>${tr('back_shop')}</a>`;
}

/* ---------- compare sliders ---------- */
document.addEventListener('input', (e) => { if (e.target.matches('.compare input')) e.target.parentElement.style.setProperty('--x', e.target.value + '%'); });
function hint(box) {
  if (RM || !box) return; const inp = box.querySelector('input'); let t0 = null;
  const step = (t) => { if (!t0) t0 = t; const k = (t - t0) / 1600; if (k > 1) { box.style.setProperty('--x', '50%'); inp.value = 50; return; } const v = 50 + Math.sin(k * Math.PI * 2) * 22; box.style.setProperty('--x', v + '%'); inp.value = v; requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
const hintIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting && !e.target.dataset.h) { e.target.dataset.h = '1'; hint(e.target); } }), { threshold: 0.5 });
document.querySelectorAll('[data-compare]').forEach((el) => hintIO.observe(el));

/* ---------- timelapse engine ---------- */
const cache = {};
const loadImg = (src) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = src; });
async function decode(fin, num, tm) {
  const key = fin; if (cache[key]) return cache[key];
  const [fi, ni] = await Promise.all([loadImg(fin), loadImg(num)]);
  const land = fi.width >= fi.height; const W = land ? 800 : 640, H = land ? 640 : 800;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true });
  const get = (im) => { x.clearRect(0, 0, W, H); x.drawImage(im, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; };
  const f = get(fi), n = get(ni); let T;
  if (tm) { try { const ti = await loadImg(tm); const td = get(ti); T = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) T[i] = td[i * 4]; } catch { T = null; } }
  if (!T) T = buildMap(f, W, H);
  return (cache[key] = { W, H, T, f, n });
}
// when no timelapse map exists (e.g. a new product), make one from the finished image
function buildMap(f, W, H) {
  const K = 24, step = 4, pts = [];
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) { const i = (y * W + x) * 4; pts.push([f[i], f[i + 1], f[i + 2]]); }
  let cen = []; for (let k = 0; k < K; k++) cen.push(pts[Math.floor((k + 0.5) / K * pts.length)].slice());
  for (let it = 0; it < 6; it++) { const sum = cen.map(() => [0, 0, 0, 0]); for (const p of pts) { let b = 0, bd = 1e9; for (let k = 0; k < K; k++) { const c = cen[k], d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; b = k; } } const s = sum[b]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; } cen = cen.map((c, k) => (sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : c)); }
  const order = cen.map((c, k) => [c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114, k]).sort((a, b) => a[0] - b[0]); const rank = []; order.forEach(([, k], r) => (rank[k] = r));
  const T = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; let b = 0, bd = 1e9; for (let k = 0; k < K; k++) { const c = cen[k], d = (f[i] - c[0]) ** 2 + (f[i + 1] - c[1]) ** 2 + (f[i + 2] - c[2]) ** 2; if (d < bd) { bd = d; b = k; } } const key = (Math.sin(x * 0.013) + Math.cos(y * 0.011) + 2) / 4 * 0.6 + (y / H) * 0.4; T[y * W + x] = 5 + rank[b] * 10 + Math.min(9, Math.floor(key * 10)); }
  return T;
}
const DUR = 11000, HOLD = 2200;
class Reveal {
  constructor(cv, onP) { this.cv = cv; this.onP = onP; this.on = false; this.tok = 0; }
  async start(src, onDone) {
    this.stop(); const tok = ++this.tok;
    let d; try { d = await decode(src.fin, src.num, src.tm); } catch { return; }
    if (tok !== this.tok) return;
    this.d = d; this.cv.width = d.W; this.cv.height = d.H; this.img = this.cv.getContext('2d').createImageData(d.W, d.H);
    this.on = true; this.t0 = performance.now(); this.last = 0;
    if (RM) { this.draw(1); return; }
    const loop = (now) => { if (!this.on || tok !== this.tok) return; this.raf = requestAnimationFrame(loop); if (now - this.last < 40) return; this.last = now;
      if (now - this.t0 > DUR + HOLD) { if (onDone) { this.on = false; cancelAnimationFrame(this.raf); onDone(); return; } this.t0 = now; }
      this.draw(Math.min(1, (now - this.t0) / DUR)); };
    this.raf = requestAnimationFrame(loop);
  }
  draw(p) { const thr = 5 + p * 246, o = this.img.data, { T, f, n } = this.d; for (let i = 0, j = 0; i < T.length; i++, j += 4) { const s = T[i] < thr ? f : n; o[j] = s[j]; o[j + 1] = s[j + 1]; o[j + 2] = s[j + 2]; o[j + 3] = 255; } this.cv.getContext('2d').putImageData(this.img, 0, 0); if (this.onP) this.onP(p, Math.min(24, Math.max(1, Math.ceil((thr - 5) / 10)))); }
  stop() { this.on = false; cancelAnimationFrame(this.raf); this.tok++; }
  restart() { this.t0 = performance.now(); }
}

/* ---------- product page ---------- */
const pdp = $('pdp');
let gRev = null, gIdx = 0, pQty = 1;
if (pdp) {
  const slug = pdp.dataset.slug, priceNow = () => Number((productBySlug(slug) || {}).price || pdp.dataset.price), price = priceNow();
  const box = $('gBox'), thumbs = [...document.querySelectorAll('#gThumbs button')];
  const src = { fin: box.dataset.fin, num: box.dataset.num, tm: box.dataset.tm };
  gRev = new Reveal($('gReveal'), (p, col) => { $('gLiveTxt').textContent = p >= 1 ? tr('live_done') : tr('live_painting', { n: col }); $('gBar').firstElementChild.style.width = p * 100 + '%'; });
  const setG = (i) => {
    gIdx = (i + thumbs.length) % thumbs.length; const b = thumbs[gIdx], isR = b.dataset.src === 'reveal';
    $('gMain').hidden = isR; $('gReveal').hidden = !isR; $('gLive').hidden = !isR; $('gBar').hidden = !isR || RM; $('gCap').hidden = isR;
    if (isR) gRev.start(src); else { gRev.stop(); $('gMain').src = b.dataset.src; $('gMain').alt = `${pdp.dataset.name}, ${b.dataset.cap}`; $('gCap').textContent = b.dataset.cap; }
    thumbs.forEach((t, j) => t.setAttribute('aria-current', j === gIdx ? 'true' : 'false'));
  };
  thumbs.forEach((b, i) => b.addEventListener('click', () => setG(i)));
  $('gPrev').addEventListener('click', () => setG(gIdx - 1));
  $('gNext').addEventListener('click', () => setG(gIdx + 1));
  $('gReveal').addEventListener('click', () => (gRev.on ? gRev.restart() : gRev.start(src)));
  new IntersectionObserver((es) => es.forEach((e) => { if (gIdx !== 0) return; if (e.isIntersecting) { if (!gRev.on) gRev.start(src); } else gRev.stop(); }), { threshold: 0.2 }).observe(box);
  document.addEventListener('visibilitychange', () => { if (document.hidden) gRev.stop(); else if (gIdx === 0) gRev.start(src); });
  setG(0);
  const soldOut = $('pAdd').disabled;
  const upd = () => { $('pQty').textContent = pQty; if (!soldOut) $('pAdd').textContent = `${tr('add_to_cart')} · ${money(priceNow() * pQty)}`; };
  pdp.dealUpd = upd;
  $('pDec').addEventListener('click', () => { pQty = Math.max(1, pQty - 1); upd(); });
  $('pInc').addEventListener('click', () => { pQty = Math.min(10, pQty + 1); upd(); });
  $('pAdd').addEventListener('click', () => addKit(slug, pQty));
  $('sbAdd').addEventListener('click', () => addKit(slug, 1));
  $('pBuyNow')?.addEventListener('click', () => { addKit(slug, pQty); openDrawer('checkout'); });
  // delivery estimate (Friday is the weekend)
  const now = new Date(); const add = (n) => { const x = new Date(now); let k = 0; while (k < n) { x.setDate(x.getDate() + 1); if (x.getDay() !== 5) k++; } return x; };
  const fmtD = (x) => x.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  $('pEta').textContent = `${tr('eta_order')} ${fmtD(add(2))} – ${fmtD(add(4))}`;
  // sticky bar
  new IntersectionObserver((es) => es.forEach((e) => { const on = !e.isIntersecting && e.boundingClientRect.top < 0; $('stickyBuy').classList.toggle('on', on); $('stickyBuy').setAttribute('aria-hidden', on ? 'false' : 'true'); document.body.classList.toggle('sb-on', on); }), { threshold: 0 }).observe($('pAdd'));
  track('view_item', { currency: 'EGP', value: price, items: [{ item_id: slug, item_name: pdp.dataset.name, price }] });
}

/* ---------- home: video hero + compare picker ---------- */
const hv = $('hvVid');
if (hv) {
  const CLIPS = JSON.parse($('hero-clips').textContent);
  const FALL = JSON.parse($('hero-fallback').textContent);
  let cIdx = 0, mode = 'video', visible = true, okFmt = null;
  const dots = () => document.querySelectorAll('#hvDots button');
  const mark = () => dots().forEach((b, i) => { b.firstElementChild.style.width = i < cIdx ? '100%' : '0'; });
  const tryPlay = () => { const p = hv.play(); if (p && p.catch) p.catch(() => {}); };
  function playClip(i) {
    cIdx = (i + CLIPS.length) % CLIPS.length; const c = CLIPS[cIdx];
    $('hvTxt').textContent = c.txt; $('hvLink').href = c.href; $('hvBg').style.backgroundImage = `url('${c.poster}')`; mark();
    if (mode !== 'video') return;
    hv.poster = c.poster; hv.dataset.try = okFmt || 'mp4'; hv.src = `${c.src}.${hv.dataset.try}`;
    if (!RM && visible) tryPlay();
  }
  hv.addEventListener('error', () => { if (hv.dataset.try === 'mp4' && !okFmt) { hv.dataset.try = 'webm'; hv.src = `${CLIPS[cIdx].src}.webm`; tryPlay(); } else fallback(); });
  hv.addEventListener('playing', () => { okFmt = hv.dataset.try; });
  hv.addEventListener('ended', () => playClip(cIdx + 1));
  hv.addEventListener('timeupdate', () => { const b = dots()[cIdx]; if (b && hv.duration) b.firstElementChild.style.width = (hv.currentTime / hv.duration) * 100 + '%'; });
  let fIdx = 0; const hRev = new Reveal($('hvCanvas'), (p, col) => { const f = FALL[fIdx]; $('hvTxt').textContent = p >= 1 ? f.name : `${f.name} · ${tr('live_painting', { n: col })}`; });
  function fallback() { mode = 'canvas'; hv.hidden = true; $('hvCanvas').hidden = false; $('hvDots').hidden = true; heroCanvas(0); }
  function heroCanvas(i) { fIdx = (i + FALL.length) % FALL.length; const f = FALL[fIdx]; $('hvLink').href = f.href; $('hvBg').style.backgroundImage = `url('${f.fin}')`; if (visible && !document.hidden) hRev.start(f, () => heroCanvas(fIdx + 1)); }
  const pause = () => (mode === 'video' ? hv.pause() : hRev.stop());
  const resume = () => { if (RM) return; if (mode === 'video') tryPlay(); else if (!hRev.on) heroCanvas(fIdx); };
  new IntersectionObserver((es) => es.forEach((e) => { visible = e.isIntersecting; visible ? resume() : pause(); }), { threshold: 0.15 }).observe($('heroVid'));
  document.addEventListener('visibilitychange', () => (document.hidden ? pause() : resume()));
  dots().forEach((b, i) => b.addEventListener('click', () => playClip(i)));
  playClip(0);
}
const pick = $('cmpPick');
if (pick) pick.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  pick.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
  const box = $('cmpHome').querySelector('.compare'); const imgs = box.querySelectorAll('img');
  imgs[0].src = b.dataset.pickFin; imgs[1].src = b.dataset.pickNum;
  box.classList.toggle('land', b.dataset.pickLand === '1'); box.classList.toggle('port', b.dataset.pickLand !== '1');
  hint(box);
});

/* ---------- custom page ---------- */
// The customer uploads a photo, frames it (zoom / drag), picks the size, then presses "Create my canvas":
// the real paint-by-numbers is made by Mimi Panda (24 colours, chosen size) and shown here, numbered and painted.
// The same Mimi Panda result becomes the print file once payment is confirmed (no second conversion).
const customPage = $('customPage');
if (customPage) {
  let has = false, cSize = 0, cOr = 'Portrait', cOrLabel = tr('portrait'), cQty = 1, cThumb = null, cPhoto = null, cFile = '', cImg = null, cSend = null;
  let pvView = { z: 1, cx: 0.5, cy: 0.5 }, pv = null, pvRun = 0, pvShown = null;
  const device = (() => { let d = store.get('nay-device', ''); if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); store.set('nay-device', d); } return d; })();
  const canvasRatio = () => { const m = String(S.custom_sizes[cSize].label).match(/(\d+)\s*[×x]\s*(\d+)/); const a = m ? +m[1] : 4, b = m ? +m[2] : 5; return cOr === 'Landscape' ? Math.max(a, b) / Math.min(a, b) : Math.min(a, b) / Math.max(a, b); };
  const curCrop = () => cropRect(cImg.naturalWidth, cImg.naturalHeight, canvasRatio(), pvView);
  const sig = () => cImg ? [cSize, cOr, ...Object.values(curCrop())].join('|') : '';
  // 'local' (default): free preview made in the browser; Mimi Panda is used only after payment (print file).
  // 'mimi': the real Mimi Panda canvas on demand (costs credits per preview).
  const REAL = S.preview_mode === 'mimi' && !!S.orders_endpoint;
  let localTimer = null, localDone = false;
  const PV_STEPS = ['colors', 'lines', 'numbers'];
  function steps(st) {
    const i = PV_STEPS.indexOf(st);
    $('pbnSteps').querySelectorAll('li').forEach((li, j) => { li.classList.toggle('on', j === i); li.classList.toggle('done', st === 'done' || (i >= 0 && j < i)); });
  }
  const status = (t) => { $('pbnStatus').textContent = t; };
  function setCreate(mode) {
    // mode: 'create' | 'update' | 'busy' | 'hide'
    const b = $('pbnCreate'); b.hidden = mode === 'hide'; b.disabled = mode === 'busy';
    b.textContent = mode === 'update' ? tr('pbn_update') : mode === 'busy' ? tr('pbn_working') : tr('pbn_create');
  }
  // Framing view: the photo cut to the canvas shape (what will be printed)
  function liveFrame() {
    if (!cImg) return; const cv = $('pbnCanvas'), ratio = canvasRatio();
    const W = ratio >= 1 ? 1000 : Math.round(1000 * ratio), H = ratio >= 1 ? Math.round(1000 / ratio) : 1000;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const c = curCrop(); pvView.cx = (c.x1 + c.x2) / 2; pvView.cy = (c.y1 + c.y2) / 2;
    $('drop').style.aspectRatio = String(ratio);
    drawCrop(cv, cImg, c); cv.hidden = false; $('pvImg').hidden = true;
  }
  const NO_PREVIEW = S.preview_mode === 'none';
  function refreshState() {
    if (!cImg || NO_PREVIEW) return;
    $('pbnUi').hidden = false; $('pbnFrame').hidden = false;
    if (pv && pv.state === 'busy') return;
    if (pvShown && pvShown.sig === sig()) {
      // back to the canvas that was already made: show it again (no new conversion)
      setCreate('hide'); $('drop').style.aspectRatio = String(pvShown.r.W / pvShown.r.H);
      const cv = $('pbnCanvas'); cv.width = pvShown.r.W; cv.height = pvShown.r.H; cv.hidden = false;
      const v = ($('pbnViews').querySelector('[aria-pressed="true"]') || {}).dataset?.v || 'numbers'; showView(cv, pvShown.r, v);
      $('pbnViews').hidden = false; steps('done'); status(tr(REAL ? 'pbn_ready_real' : 'pbn_ready', { n: pvShown.r.palette.length || 24 }));
      $('pbnPalette').innerHTML = pvShown.r.palette.map((c, k) => `<i style="background:${c};animation:none;opacity:1;transform:none" title="${k + 1}"></i>`).join('');
      return;
    }
    $('pbnViews').hidden = true; $('pbnPalette').innerHTML = ''; steps('');
    liveFrame();
    if (!REAL) { setCreate('hide'); status(tr('pbn_analyzing')); clearTimeout(localTimer); localTimer = setTimeout(makeLocal, 450); return; }
    setCreate(pvShown ? 'update' : 'create');
    status(pvShown ? tr('pbn_changed') : tr('pbn_frame_first'));
  }
  // free preview, made on the customer's phone (no Mimi Panda credits)
  async function makeLocal() {
    if (!cImg) return;
    const run = ++pvRun, mySig = sig(), ratio = canvasRatio();
    try {
      await new Promise((r) => setTimeout(r, 30));
      const r = await buildPBN(cImg, ratio, 24, Math.min(innerWidth, innerHeight) < 700 ? 900 : 1100, pvView);
      if (run !== pvRun) return;
      pvShown = { sig: mySig, key: '', r };
      $('drop').style.aspectRatio = String(r.W / r.H); $('pvImg').hidden = true; $('pbnCanvas').hidden = false;
      $('pbnPalette').innerHTML = r.palette.map((c, k) => `<i style="background:${c};animation-delay:${k * 35}ms" title="${k + 1}"></i>`).join('');
      const ok = await playReveal($('pbnCanvas'), r, (st) => { steps(st); if (st !== 'done') status(tr('pbn_' + st)); }, () => run === pvRun, localDone);
      if (ok && run === pvRun) {
        localDone = true; steps('done'); status(tr('pbn_ready', { n: r.palette.length }));
        $('pbnViews').hidden = false; $('pbnViews').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === 'numbers' ? 'true' : 'false'));
      }
    } catch (err) {
      if (run !== pvRun) return;
      status(''); $('pbnCanvas').hidden = true; $('pvImg').hidden = false;
    }
  }
  const watermark = (cv) => { const g = cv.getContext('2d'); g.save(); g.globalAlpha = 0.09; g.fillStyle = '#7A1F2B'; g.font = `600 ${Math.round(cv.width / 22)}px system-ui, sans-serif`; g.translate(cv.width / 2, cv.height / 2); g.rotate(-Math.PI / 6); for (let y = -cv.height; y < cv.height; y += cv.width / 5) for (let x = -cv.width; x < cv.width; x += cv.width / 2.2) g.fillText('NAY ART · PREVIEW', x, y); g.restore(); };
  const toCanvas = (img, W, H) => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(img, 0, 0, W, H); return c; };
  const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  const api = async (body) => { const r = await fetch(S.orders_endpoint, { method: 'POST', body: JSON.stringify(body) }); return r.json(); };
  async function createCanvas() {
    if (!cImg || !S.orders_endpoint) return;
    const run = ++pvRun, mySig = sig(), crop = curCrop();
    pv = { state: 'busy' }; setCreate('busy'); $('pbnViews').hidden = true; $('pbnPalette').innerHTML = '';
    liveFrame(); $('drop').classList.add('working');
    // friendly progress while Mimi Panda works (usually 30–90 s)
    const t0 = Date.now(); steps('colors'); status(tr('pbn_colors_real'));
    const tick = setInterval(() => { const s = (Date.now() - t0) / 1000; const st = s < 20 ? 'colors' : s < 45 ? 'lines' : 'numbers'; steps(st); status(tr(st === 'colors' ? 'pbn_colors_real' : st === 'lines' ? 'pbn_lines' : 'pbn_numbers') + ' ' + tr('pbn_wait')); }, 1500);
    const stop = (msg) => { clearInterval(tick); $('drop').classList.remove('working'); if (run !== pvRun) return; pv = null; steps(''); setCreate(pvShown ? 'update' : 'create'); status(msg); };
    try {
      const st = await api({ type: 'preview_start', image: cSend, size: S.custom_sizes[cSize].label, orientation: cOr, crop, device, lang });
      if (!st.ok) return stop(tr({ device_limit: 'pbn_err_limit', daily_limit: 'pbn_err_limit', mimi_not_configured: 'pbn_err_off' }[st.error] || 'pbn_err'));
      if (typeof st.left === 'number') $('pbnLeft').textContent = st.left > 0 ? tr('pbn_left', { n: st.left }) : '';
      let res = null;
      for (let i = 0; i < 90 && run === pvRun; i++) {
        await new Promise((r) => setTimeout(r, i < 3 ? 6000 : 4000));
        const j = await api({ type: 'preview_status', key: st.key }).catch(() => ({}));
        if (j.status === 'ready' && j.numbered) { res = j; break; }
        if (j.status === 'failed' || j.status === 'banned' || j.error) return stop(tr(j.status === 'banned' ? 'pbn_err_banned' : 'pbn_err'));
      }
      if (run !== pvRun) return;
      if (!res) return stop(tr('pbn_err_slow'));
      const [num, col] = await Promise.all([loadImg(res.numbered), loadImg(res.painted || res.numbered)]);
      clearInterval(tick); $('drop').classList.remove('working');
      const W = num.naturalWidth, H = num.naturalHeight;
      const photo = document.createElement('canvas'); photo.width = W; photo.height = H; drawCrop(photo, cImg, crop);
      const color = toCanvas(col, W, H), lines = toCanvas(num, W, H); watermark(color); watermark(lines);
      const r = { W, H, photo, color, lines, numbers: [], palette: (res.palette || []).map((h) => (/^#/.test(h) ? h : '#' + h)) };
      pvShown = { sig: mySig, key: st.key, r }; pv = null;
      $('drop').style.aspectRatio = String(W / H);
      $('pbnPalette').innerHTML = r.palette.map((c, k) => `<i style="background:${c};animation-delay:${k * 35}ms" title="${k + 1}"></i>`).join('');
      setCreate('hide');
      const ok = await playReveal($('pbnCanvas'), r, (s) => { steps(s); if (s !== 'done') status(tr('pbn_' + s)); }, () => run === pvRun, true);
      if (ok && run === pvRun) {
        status(tr('pbn_ready_real', { n: r.palette.length || 24 })); steps('done');
        $('pbnViews').hidden = false; $('pbnViews').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === 'numbers' ? 'true' : 'false'));
        track('view_item', { item_id: 'custom-preview', currency: 'EGP', value: S.custom_sizes[cSize].price });
      }
    } catch (err) { stop(tr('pbn_err')); }
  }
  $('pbnCreate').addEventListener('click', createCanvas);
  $('pbnViews').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (!b || !pvShown) return; $('pbnViews').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); showView($('pbnCanvas'), pvShown.r, b.dataset.v); });
  // framing: zoom slider + drag on the picture
  const reframe = () => { pvRun += pv && pv.state === 'busy' ? 0 : 1; refreshState(); };
  $('pbnZoom').addEventListener('input', (e) => { if (pv && pv.state === 'busy') return; pvView.z = +e.target.value; $('drop').classList.toggle('pannable', pvView.z > 1.001); reframe(); });
  let drag = null;
  $('pbnCanvas').addEventListener('pointerdown', (e) => { if (!cImg || pvView.z <= 1.001 || (pv && pv.state === 'busy')) return; drag = { x: e.clientX, y: e.clientY, cx: pvView.cx, cy: pvView.cy }; e.target.setPointerCapture(e.pointerId); e.preventDefault(); });
  $('pbnCanvas').addEventListener('pointermove', (e) => {
    if (!drag) return; const rect = e.target.getBoundingClientRect(), c = curCrop();
    pvView.cx = drag.cx - ((e.clientX - drag.x) / rect.width) * (c.x2 - c.x1); pvView.cy = drag.cy - ((e.clientY - drag.y) / rect.height) * (c.y2 - c.y1); reframe();
  });
  const endDrag = () => { drag = null; };
  $('pbnCanvas').addEventListener('pointerup', endDrag); $('pbnCanvas').addEventListener('pointercancel', endDrag);
  function loadPhoto(file) {
    if (!file || !file.type.startsWith('image/')) { toast(tr('bad_file')); return; }
    cFile = file.name; const r = new FileReader();
    r.onload = () => { const im = new Image(); im.onload = () => {
      cPhoto = shrink(im, 3600, 0.92); // re-encoded: rotation baked in, so the saved framing matches what the customer saw
      cSend = shrink(im, 2400, 0.9);   // what Mimi Panda receives for the preview
      cThumb = shrink(im, 160, 0.75);
      const img = $('pvImg'); img.src = shrink(im, 1200, 0.85);
      $('upEmpty').hidden = true; $('drop').classList.add('has-photo'); $('upDone').hidden = false; $('pvNote').hidden = false;
      has = true; upd(); track('generate_lead', { method: 'custom_photo' });
      cImg = im; pvRun++; pv = null; pvShown = null; localDone = false; pvView = { z: 1, cx: 0.5, cy: 0.5 }; $('pbnZoom').value = 1; $('drop').classList.remove('pannable');
      if (NO_PREVIEW || !S.orders_endpoint) { img.hidden = false; return; } // photo only: the design is sent after payment
      refreshState();
    }; im.src = r.result; };
    r.readAsDataURL(file);
  }
  function shrink(im, m, q) { const s = Math.min(1, m / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); }
  function upd() {
    const s = S.custom_sizes[cSize];
    $('cPrice').textContent = money(s.price); $('cSizeLbl').textContent = cmL(s.label); $('cOrLbl').textContent = cOrLabel; $('cQty').textContent = cQty;
    const agreed = !!$('cTerms')?.checked || !$('cTerms');
    $('cAdd').textContent = `${tr('add_to_cart')} · ${money(s.price * cQty)}`; $('cAdd').disabled = !has || !agreed; $('cNeed').hidden = has; if ($('cNeedTerms')) $('cNeedTerms').hidden = !has || agreed;
    document.querySelectorAll('#cSizes .opt').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.size === cSize ? 'true' : 'false'));
    document.querySelectorAll('#cOrient .opt').forEach((b) => b.setAttribute('aria-pressed', b.dataset.or === cOr ? 'true' : 'false'));
  }
  $('photo').addEventListener('change', (e) => loadPhoto(e.target.files[0]));
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (e) => loadPhoto(e.dataTransfer.files[0]));
  drop.addEventListener('click', (e) => { if (has) e.preventDefault(); });
  $('changePhoto').addEventListener('click', () => $('photo').click());
  const busy = () => pv && pv.state === 'busy';
  document.querySelectorAll('#cSizes .opt').forEach((b) => b.addEventListener('click', () => { if (busy()) return toast(tr('pbn_wait_toast')); cSize = +b.dataset.size; upd(); reframe(); }));
  document.querySelectorAll('#cOrient .opt').forEach((b) => b.addEventListener('click', () => { if (busy()) return toast(tr('pbn_wait_toast')); cOr = b.dataset.or; cOrLabel = b.dataset.orLabel; upd(); reframe(); }));
  $('cDec').addEventListener('click', () => { cQty = Math.max(1, cQty - 1); upd(); });
  $('cInc').addEventListener('click', () => { cQty = Math.min(5, cQty + 1); upd(); });
  // the customer has to agree to the custom order terms (proofs, timing, cancellation) before adding to cart
  $('cTerms')?.addEventListener('change', upd);
  $('cTermsLink')?.addEventListener('click', (e) => { e.preventDefault(); $('customTerms').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('termsAccept')?.addEventListener('click', () => { $('cTerms').checked = true; upd(); $('cTerms').closest('.terms-ok').scrollIntoView({ behavior: 'smooth', block: 'center' }); toast(tr('terms_cart')); });
  $('cAdd').addEventListener('click', async () => {
    if (!has || ($('cTerms') && !$('cTerms').checked)) return; const key = 'custom-' + Date.now();
    photos[key] = cPhoto; await photoDB.put(key, cPhoto);
    const crop = cImg ? curCrop() : null;
    const mimi = pvShown && pvShown.sig === sig() ? pvShown.key : '';
    cart.push({ key, kind: 'custom', size: cSize, or: cOr, orLabel: cOrLabel, file: cFile, note: $('cNote').value.trim(), thumb: cThumb, q: cQty, crop, mimi, terms: true });
    save(); counts(); bump(); toast(tr('custom_added'));
    const s = S.custom_sizes[cSize]; track('add_to_cart', { currency: 'EGP', value: s.price * cQty, items: [{ item_id: 'custom-' + s.label, item_name: 'Custom Canvas', price: s.price, quantity: cQty }] });
    openDrawer();
  });
  upd();
}

/* ---------- global clicks ---------- */
document.addEventListener('click', (e) => {
  const t = e.target.closest('button,a'); if (!t) return; const d = t.dataset;
  if (d.close !== undefined) { closeDrawer(); return; }
  if (d.copy) {
    const done = () => { const o = t.textContent; t.textContent = tr('copied'); setTimeout(() => (t.textContent = o), 1500); };
    const sel = () => { const r = document.createRange(); r.selectNodeContents(t.parentElement.querySelector('.num')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast(tr('copy_fallback')); };
    try { navigator.clipboard.writeText(d.copy).then(done, sel); } catch { sel(); }
    return;
  }
  if (t.id === 'supFab') { const p = $('supPanel'); p.hidden = !p.hidden; t.setAttribute('aria-expanded', p.hidden ? 'false' : 'true'); if (!p.hidden) track('contact', { method: 'support_panel' }); return; }
  if (t.id === 'supClose') { $('supPanel').hidden = true; $('supFab').setAttribute('aria-expanded', 'false'); return; }
  if (t.matches('a[href^="tel:"]')) track('contact', { method: 'call' });
  if (t.matches('a[href*="wa.me"]')) track('contact', { method: 'whatsapp' });
  if (t.id === 'cartBtn') openDrawer();
  else if (t.id === 'closeDrawer') closeDrawer();
  else if (t.id === 'toCheckout') { view = 'checkout'; renderDrawer(); track('begin_checkout', { currency: 'EGP', value: totals().total, items: gaItems() }); }
  else if (t.id === 'backCart') { if (placingOrder) return; rememberCheckout(); view = 'cart'; renderDrawer(); }
  else if (t.id === 'placeOrder') placeOrder(t);
  else if (d.inc || d.dec) { const c = cart.find((x) => x.key === (d.inc || d.dec)); if (!c) return; c.q += d.inc ? 1 : -1; if (c.q <= 0) { cart = cart.filter((x) => x !== c); dropPhoto(c.key); } save(); counts(); renderDrawer(); }
  else if (d.rm) { cart = cart.filter((x) => x.key !== d.rm); dropPhoto(d.rm); save(); counts(); renderDrawer(); }
});
$('scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDrawer(); $('supPanel').hidden = true; $('supFab').setAttribute('aria-expanded', 'false'); } });

/* ---------- newsletter ---------- */
$('newsForm').addEventListener('submit', async (e) => {
  e.preventDefault(); const v = $('newsEmail').value.trim(), m = $('newsMsg'); m.hidden = false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { m.style.color = 'var(--burgundy)'; m.textContent = tr('news_bad'); return; }
  m.style.color = ''; m.textContent = tr('news_ok'); $('newsEmail').value = '';
  track('generate_lead', { method: 'newsletter' });
  if (S.orders_endpoint) { try { await fetch(S.orders_endpoint, { method: 'POST', body: JSON.stringify({ type: 'subscribe', email: v, lang, created: new Date().toISOString(), source: source() }) }); } catch {} }
});

counts();


/* ---------- /pay: back from Kashier ---------- */
const payPage = $('payPage');
if (payPage) {
  const q = new URLSearchParams(location.search);
  const pending = store.get('nay-pending-pay', {});
  const id = (q.get('merchantOrderId') || q.get('o') || pending.id || '').replace(/-R\d+$/, '');
  const box = $('payBox');
  const show = (state, extra = '') => {
    const t = { ok: ['pay_ok_t', pending.custom ? 'pay_ok_custom' : 'pay_ok_p'], fail: ['pay_fail_t', 'pay_fail_p'], unknown: ['pay_unknown_t', 'pay_unknown_p'] }[state];
    box.innerHTML = `<div class="pay-icon ${state}">${state === 'ok' ? '✓' : state === 'fail' ? '!' : '?'}</div><h1>${tr(t[0])}</h1><p>${escapeHTML(tr(t[1], { id }))}</p>${id ? `<span class="ord">${escapeHTML(id)}</span>` : ''}${extra}
      <div class="pay-actions">${state !== 'ok' && id ? `<button class="btn btn-primary" id="payRetry">${tr('pay_retry')}</button>` : ''}<a class="btn wa-btn" href="${waLink((lang === 'ar' ? 'بخصوص طلبي رقم ' : 'About my order ') + id)}" target="_blank" rel="noopener">${tr('whatsapp')}</a><a class="btn" href="${DATA.base}">${tr('back_shop')}</a></div>`;
    const r = $('payRetry');
    if (r) r.onclick = async () => {
      r.disabled = true; r.textContent = tr('pay_redirecting');
      try { const res = await fetch(S.orders_endpoint, { method: 'POST', body: JSON.stringify({ type: 'pay_retry', id }) }); const j = await res.json(); if (j.paid) return show('ok'); if (j.payUrl) { location.href = j.payUrl; return; } } catch {}
      r.disabled = false; r.textContent = tr('pay_retry'); toast(tr('order_fail'));
    };
  };
  (async () => {
    if (!id || !S.orders_endpoint) return show('unknown');
    const params = Object.fromEntries(q.entries());
    if (!params.paymentStatus) return show('fail');
    try {
      const res = await fetch(S.orders_endpoint, { method: 'POST', body: JSON.stringify({ type: 'pay_verify', id, params }) });
      const j = await res.json();
      if (j.paid) {
        show('ok');
        if (pending.id === id && !pending.tracked) { track('purchase', { transaction_id: id, currency: 'EGP', value: pending.total, shipping: pending.ship, items: pending.items || [] }); store.set('nay-pending-pay', { ...pending, tracked: true }); }
      } else if (j.ok) show('fail');
      else show('unknown');
    } catch { show('unknown'); }
  })();
}


/* ---------- time-limited deal: countdown, popup on arrival, and switching back when it ends ---------- */
(() => {
  const els = () => document.querySelectorAll('[data-countdown]');
  if (!els().length && !OFFER) {
    // deal ended before this page was built again: put the normal price back on the page
    document.getElementById('dealBar')?.remove(); document.querySelectorAll('[data-deal-only]').forEach((e) => e.remove());
  }
  const pad = (n) => String(n).padStart(2, '0');
  const parts = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]; };
  const fmt = (ms) => parts(ms).map(pad).join(':');
  function revertPage() {
    document.getElementById('dealBar')?.remove();
    document.querySelectorAll('[data-deal-only]').forEach((e) => e.remove());
    document.querySelectorAll('[data-deal-badge]').forEach((b) => { const t = b.dataset.dealBadge; if (t) { b.textContent = t; b.classList.remove('deal'); delete b.dataset.dealBadge; } else b.remove(); });
    document.getElementById('dealPop')?.remove();
    PRODUCTS.forEach((x) => { if (!x.regular_price || x.sale_until) return; document.querySelectorAll(`[data-card-price="${x.slug}"]`).forEach((e) => { e.innerHTML = `<b class="price">${money(x.regular_price)}</b>` + (x.regular_compare > x.regular_price ? `<s class="price">${money(x.regular_compare)}</s>` : ''); }); });
    const pdp = $('pdp'), p = pdp && productBySlug(pdp.dataset.slug);
    if (pdp && pdp.dataset.saleUntil && p) {
      const reg = Number(p.regular_price || p.price), cmp = Number(p.regular_compare || 0), save = cmp > reg ? cmp - reg : 0;
      const line = pdp.querySelector('.price-line');
      if (line) line.innerHTML = `<span class="now price">${money(reg)}</span>` + (save ? `<span class="was price">${money(cmp)}</span><span class="save">${tr('save')} ${money(save)}</span>` : '');
      document.querySelectorAll('.pp.price').forEach((e) => e.textContent = money(reg));
      pdp.dataset.price = reg; delete pdp.dataset.saleUntil;
      if (pdp.dealUpd) pdp.dealUpd();
    }
  }
  // the page was built while the deal ran, but it is over now
  const pdp = $('pdp');
  if (pdp && pdp.dataset.saleUntil && Date.now() >= Date.parse(pdp.dataset.saleUntil)) revertPage();
  if (!OFFER) { revertPage(); return; }
  const end = Date.parse(OFFER.until);
  const tick = () => {
    const left = end - Date.now();
    if (left <= 0) {
      clearInterval(timer);
      PRODUCTS.forEach((p) => { if (p.sale_until) { p.price = p.regular_price; delete p.sale_until; } });
      revertPage(); counts(); if ($('drawer')?.classList.contains('on')) renderDrawer();
      return;
    }
    els().forEach((e) => e.textContent = fmt(left));
    const [h, m, s] = parts(left), box = $('dpClock');
    if (box) box.innerHTML = [[h, tr('deal_h')], [m, tr('deal_m')], [s, tr('deal_s')]].map(([v, l]) => `<span class="num">${pad(v)}<small>${l}</small></span>`).join('');
  };
  const timer = setInterval(tick, 1000); tick();

  // popup once per visit, not on the painting's own page, the payment page or while checking out
  let seen = false; try { seen = sessionStorage.getItem('nay-deal-seen') === OFFER.until; } catch {}
  const onDealPage = pdp && pdp.dataset.slug === OFFER.slug, onPay = !!$('payBox') || !!$('orderBox');
  if (seen || onDealPage || onPay) return;
  setTimeout(() => {
    if (Date.now() >= end || $('drawer')?.classList.contains('on')) return;
    try { sessionStorage.setItem('nay-deal-seen', OFFER.until); } catch {}
    const d = document.createElement('div'); d.className = 'deal-pop'; d.id = 'dealPop'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'dpTitle');
    d.innerHTML = `<div class="dp-box"><div class="dp-img"><img src="${OFFER.img}" alt="${escapeHTML(OFFER.name)}">${OFFER.label ? `<span class="dp-tag">${escapeHTML(OFFER.label)}</span>` : ''}<button class="dp-x" type="button" aria-label="${tr('deal_close')}">×</button></div>
      <div class="dp-body"><h2 id="dpTitle">${tr('deal_title')}</h2><p class="dp-sub">${escapeHTML(tr('deal_sub', { name: OFFER.name, price: money(OFFER.price), was: money(OFFER.was) }))}</p>
      <div class="dp-price"><b class="price">${money(OFFER.price)}</b><s class="price">${money(OFFER.was)}</s></div>
      <div class="dp-clock" id="dpClock" aria-label="${tr('deal_ends')}"></div>
      <div class="dp-acts"><button class="btn btn-primary" type="button" id="dpAdd">${tr('deal_add', { price: money(OFFER.price) })}</button><a class="btn" href="${OFFER.url}">${tr('deal_view')}</a></div></div></div>`;
    const close = () => { d.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('.dp-x')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(d); tick();
    $('dpAdd').onclick = () => { close(); addKit(OFFER.slug); openDrawer(); };
    d.querySelector('#dpAdd').focus({ preventScroll: true });
  }, 1500);
})();


/* ---------- lucky wheel: "try your luck" once; it stops on a painting (that painting at the prize price for N hours) or on "next time" ---------- */
(() => {
  if (!WHEEL || !WHEEL.enabled) return;
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)); return `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`; };
  const prodURL = (slug) => `${DATA.base}products/${slug}/`;
  const save = (v) => { try { localStorage.setItem('nay-wheel', JSON.stringify(v)); } catch {} };
  // ---- the won price on the page (cards, product page) + a bar with the countdown
  function showPrize() {
    const w = WHEEL_WIN; if (!w) return;
    if (w.type === 'bogo50' || w.type === 'b2g1') {
      if (!$('wheelBar')) { const b = document.createElement('a'); b.className = 'deal-bar wheel-bar'; b.id = 'wheelBar'; b.href = `${DATA.base}#shop`; b.innerHTML = `<span>${escapeHTML(tr(w.type === 'bogo50' ? 'wh_bar_bogo' : 'wh_bar_b2g1'))}</span><span class="db-time"><span>${tr('wh_left')}</span> <b class="num" id="wheelLeft"></b></span>`; document.body.prepend(b); }
      const tk = () => { const left = w.until - Date.now(); if (left <= 0) { clearInterval(tm2); location.reload(); return; } const el = $('wheelLeft'); if (el) el.textContent = fmt(left); };
      const tm2 = setInterval(tk, 1000); tk(); counts(); if ($('drawer')?.classList.contains('on')) renderDrawer();
      return;
    }
    const p = productBySlug(w.slug); if (!p) return;
    document.querySelectorAll(`[data-card-price="${w.slug}"]`).forEach((e) => { e.innerHTML = `<b class="price">${money(w.price)}</b><s class="price">${money(w.was)}</s>`; });
    const pg = $('pdp');
    if (pg && pg.dataset.slug === w.slug) {
      const line = pg.querySelector('.price-line'); if (line) line.innerHTML = `<span class="now price">${money(w.price)}</span><span class="was price">${money(w.was)}</span><span class="save">${tr('wh_tag')}</span>`;
      document.querySelectorAll('.pp.price').forEach((e) => e.textContent = money(w.price));
      pg.dealUpd && pg.dealUpd();
    }
    if (!$('wheelBar')) {
      const b = document.createElement('a'); b.className = 'deal-bar wheel-bar'; b.id = 'wheelBar'; b.href = prodURL(w.slug);
      b.innerHTML = `<span>${escapeHTML(tr('wh_bar', { name: p.name, price: money(w.price), was: money(w.was) }))}</span><span class="db-time"><span>${tr('wh_left')}</span> <b class="num" id="wheelLeft"></b></span>`;
      document.body.prepend(b);
    }
    const tick = () => {
      const left = w.until - Date.now();
      if (left <= 0) { clearInterval(tm); location.reload(); return; } // prize over: back to the normal price
      const el = $('wheelLeft'); if (el) el.textContent = fmt(left);
    };
    const tm = setInterval(tick, 1000); tick();
    counts(); if ($('drawer')?.classList.contains('on')) renderDrawer();
  }
  if (WHEEL_WIN) { showPrize(); return; }
  const state = wheelLoad();
  if (state && state.spun) return;                       // one spin per visitor
  if ($('payBox') || $('orderBox') || OFFER) return;     // not on the payment / order pages, nor during a deal
  // prizes from the settings: {type: price|bogo50|b2g1|luck, slug ('*' = any other painting), price, chance (%)}
  const PRZ = (WHEEL.prizes || []).filter((z) => Number(z.chance) > 0);
  const live = PRODUCTS.filter((p) => !p.sold_out);
  const fixedSlugs = PRZ.filter((z) => z.type === 'price' && z.slug !== '*').map((z) => z.slug);
  const paintSlices = [], offerSlices = [];
  PRZ.forEach((z) => {
    if (z.type === 'price' && z.slug !== '*') { const p = live.find((x) => x.slug === z.slug); if (p && z.price < p.price) paintSlices.unshift({ p, z }); }
    else if (z.type === 'price') live.filter((x) => fixedSlugs.indexOf(x.slug) < 0 && z.price < x.price).forEach((p) => paintSlices.push({ p, z }));
    else offerSlices.push({ z, offer: z.type });
  });
  if (!paintSlices.length && !offerSlices.length) return;
  // the fixed-price painting first, then paintings and offers mixed around the wheel
  const slices = []; const ps = paintSlices.slice(0, 8), os = offerSlices.slice();
  ps.forEach((x, i) => { slices.push(x); if (i > 0 && os.length) slices.push(os.shift()); });
  os.forEach((x) => slices.push(x));
  const n = slices.length, step = 360 / n;
  const pt = (a, r) => [Math.sin(a * Math.PI / 180) * r, -Math.cos(a * Math.PI / 180) * r];
  const f2 = (v) => v.toFixed(2);
  // the name runs along the slice, from the hub outwards; split long names over two lines
  // load the poster fonts only when the wheel is used
  if (!document.getElementById('whFonts')) { const l = document.createElement('link'); l.id = 'whFonts'; l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Poppins:wght@800&display=swap'; document.head.appendChild(l); }
  const R0 = 88;
  // upright labels in the middle of each slice (like a game-show wheel): white lines, then a gold line
  const label = (i, small, big) => {
    const [cx, cy] = pt(i * step, R0 * 0.62), all = [...small.map((t) => ({ t, b: 0 })), ...big.map((t) => ({ t, b: 1 }))];
    const h = all.reduce((a, l) => a + (l.b ? 12.5 : 9.6), 0); let y = cy - h / 2;
    return `<text class="wh-lbl" text-anchor="middle">${all.map((l) => { y += l.b ? 12.5 : 9.6; return `<tspan x="${f2(cx)}" y="${f2(y - (l.b ? 2.6 : 1.9))}"${l.b ? ' class="wh-big"' : ''}>${escapeHTML(l.t)}</tspan>`; }).join('')}</text>`;
  };
  // painting name (one word per line) with the gold price under it
  const nameTag = (i, words, price) => {
    const [cx, cy] = pt(i * step, R0 * 0.62), h = words.length * 8.9 + 10; let y = cy - h / 2;
    return `<text class="wh-lbl" text-anchor="middle">${words.map((w) => { y += 8.9; return `<tspan x="${f2(cx)}" y="${f2(y - 1.8)}">${escapeHTML(w)}</tspan>`; }).join('')}<tspan class="wh-pr" x="${f2(cx)}" y="${f2(y + 8.6)}">EGP ${price}</tspan></text>`;
  };
  const svg = () => {
    const R = R0, bulbs = 28;
    const defs = `<defs>
      <linearGradient id="whGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".3" stop-color="#f0c24e"/><stop offset=".55" stop-color="#b9842a"/><stop offset=".8" stop-color="#f6d26b"/><stop offset="1" stop-color="#a8761f"/></linearGradient>
      <radialGradient id="whShade" cx="0" cy="0" r="${R}" gradientUnits="userSpaceOnUse"><stop offset=".15" stop-color="#000" stop-opacity=".55"/><stop offset=".7" stop-color="#000" stop-opacity=".3"/><stop offset="1" stop-color="#000" stop-opacity=".15"/></radialGradient>
      <radialGradient id="whLuck" cx="0" cy="0" r="${R}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#5c0f1d"/><stop offset=".6" stop-color="#8e1b2e"/><stop offset="1" stop-color="#6d1222"/></radialGradient>
      <radialGradient id="whInk" cx="0" cy="0" r="${R}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2a2326"/><stop offset="1" stop-color="#0c0a0b"/></radialGradient>
      <radialGradient id="whHub" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#fff8d6"/><stop offset=".35" stop-color="#f1c75a"/><stop offset=".75" stop-color="#c08a2c"/><stop offset="1" stop-color="#8a5f17"/></radialGradient>
      <radialGradient id="whBulb"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#fff6cf"/><stop offset="1" stop-color="#ffd76a" stop-opacity="0"/></radialGradient>
      <filter id="whGlow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2"/></filter>
      ${slices.map((s, i) => { const [x0, y0] = pt(i * step - step / 2, R), [x1, y1] = pt(i * step + step / 2, R); return `<clipPath id="whs${i}"><path d="M0 0L${f2(x0)} ${f2(y0)}A${R} ${R} 0 0 1 ${f2(x1)} ${f2(y1)}Z"/></clipPath>`; }).join('')}
    </defs>`;
    const body = slices.map((s, i) => {
      const [x0, y0] = pt(i * step - step / 2, R), [x1, y1] = pt(i * step + step / 2, R), d = `M0 0L${f2(x0)} ${f2(y0)}A${R} ${R} 0 0 1 ${f2(x1)} ${f2(y1)}Z`;
      if (s.p) { const [cx, cy] = pt(i * step, R * 0.55), sz = R * 1.05;
        return `<g clip-path="url(#whs${i})"><image href="${s.p.img}" x="${f2(cx - sz / 2)}" y="${f2(cy - sz / 2)}" width="${f2(sz)}" height="${f2(sz)}" preserveAspectRatio="xMidYMid slice"/><path d="${d}" fill="url(#whShade)"/></g>` + nameTag(i, String(s.p.name_en || s.p.name).toUpperCase().split(' '), s.z.price); }
      const [cx, cy] = pt(i * step, R * 0.6);
      if (s.offer === 'luck') return `<path d="${d}" fill="url(#whInk)"/>` + label(i, ['NEXT', 'TIME'], []) + `<path d="M${f2(cx - 12)} ${f2(cy + 15)} q12 -5 24 -1" stroke="url(#whGold)" stroke-width="1.4" fill="none" stroke-linecap="round"/>`;
      return `<path d="${d}" fill="url(#whLuck)"/>` + (s.offer === 'bogo50' ? label(i, ['2ND ONE'], ['50% OFF']) : label(i, ['BUY 2', 'GET 1'], ['FREE']));
    }).join('');
    const seams = slices.map((s, i) => { const [x, y] = pt(i * step - step / 2, R); return `<line x1="0" y1="0" x2="${f2(x)}" y2="${f2(y)}" stroke="url(#whGold)" stroke-width="2.2"/>`; }).join('');
    const lights = Array.from({ length: bulbs }, (_, k) => { const [x, y] = pt(k * 360 / bulbs, R + 9.5); return `<g class="wh-bulb${k % 2 ? ' b2' : ''}"><circle cx="${f2(x)}" cy="${f2(y)}" r="6" fill="url(#whBulb)"/><circle cx="${f2(x)}" cy="${f2(y)}" r="2.6" fill="#fffdf2"/></g>`; }).join('');
    return `<svg viewBox="-112 -112 224 224" class="wh-svg" aria-hidden="true">${defs}
      <circle r="109" fill="none" stroke="#ffcf5a" stroke-width="6" opacity=".55" filter="url(#whGlow)"/>
      <circle r="${R + 9.5}" fill="none" stroke="url(#whGold)" stroke-width="17"/><circle r="${R + 18}" fill="none" stroke="#7a5212" stroke-width="1"/><circle r="${R + 1}" fill="none" stroke="#7a5212" stroke-width="1.2"/>
      ${body}${seams}${lights}
      <circle r="23" fill="#7a5212" opacity=".6" filter="url(#whGlow)"/><circle r="21" fill="url(#whHub)" stroke="#fff3c9" stroke-width="1.2"/><circle r="14" fill="none" stroke="#ffffff" stroke-opacity=".35" stroke-width=".8"/></svg>`;
  };
  const confetti = (host) => {
    if (RM) return; const cols = ['#f2ce60', '#F7F3EC', '#a8344a', '#e9b8a8', '#d9a93c'];
    for (let k = 0; k < 70; k++) { const c = document.createElement('i'); c.className = 'wh-conf'; c.style.cssText = `left:${Math.random() * 100}%;background:${cols[k % cols.length]};animation-delay:${Math.random() * .35}s;animation-duration:${1.6 + Math.random() * 1.4}s;--dx:${(Math.random() - .5) * 160}px;--r:${Math.random() * 720}deg`; host.appendChild(c); setTimeout(() => c.remove(), 3600); }
  };
  let fab = null;
  async function open() {
    if ($('wheelPop')) return;
    try { await Promise.race([Promise.all([document.fonts.load('600 9px Oswald'), document.fonts.load('800 40px Poppins')]), new Promise((r) => setTimeout(r, 1500))]); } catch {}
    if ($('wheelPop')) return;
    fab && (fab.hidden = true);
    const d = document.createElement('div'); d.className = 'deal-pop wheel-pop'; d.id = 'wheelPop'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'whTitle');
    d.innerHTML = `<div class="dp-box wh-box"><button class="dp-x" type="button" aria-label="${tr('wh_close')}">×</button>
      <h2 id="whTitle" class="wh-title">Spin <em>&amp;</em> Win</h2><p class="wh-eyebrow">Try your luck</p>
      <div class="wh-stage"><span class="wh-pin" aria-hidden="true"><svg viewBox="0 0 30 40"><defs><linearGradient id="whPinG" x1="0" x2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".5" stop-color="#e2ae3f"/><stop offset="1" stop-color="#9c6f1c"/></linearGradient><radialGradient id="whGem" cx=".35" cy=".35" r=".7"><stop offset="0" stop-color="#ff8a8a"/><stop offset=".5" stop-color="#d4101f"/><stop offset="1" stop-color="#7a0010"/></radialGradient></defs><path d="M15 39 2 12A13 13 0 1 1 28 12Z" fill="url(#whPinG)" stroke="#7a5212" stroke-width="1"/><circle cx="15" cy="12" r="5.2" fill="url(#whGem)"/></svg></span><div class="wh-rot" id="whRot">${svg()}</div></div>
      <div class="wh-podium" aria-hidden="true"><i></i><i></i></div>
      <div class="wh-res" id="whRes" aria-live="polite"></div>
      <div class="dp-acts" id="whActs"><button class="btn wh-go" type="button" id="whSpin">Spin the wheel</button></div></div>`;
    const close = () => { d.remove(); document.removeEventListener('keydown', onKey); if (!(wheelLoad() || {}).spun && fab) fab.hidden = false; };
    const onKey = (e) => { if (e.key === 'Escape' && !d.classList.contains('spinning')) close(); };
    d.addEventListener('click', (e) => { if (d.classList.contains('spinning')) return; if (e.target === d || e.target.closest('.dp-x')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(d);
    $('whSpin').focus({ preventScroll: true });
    $('whSpin').onclick = () => {
      // the result is decided first, then the wheel is turned so that slice stops under the pin
      const total = PRZ.reduce((a, z) => a + Number(z.chance), 0); let roll = Math.random() * total, prize = PRZ[PRZ.length - 1];
      for (const z of PRZ) { roll -= Number(z.chance); if (roll < 0) { prize = z; break; } }
      let idx = slices.map((s, i) => i).filter((i) => slices[i].z === prize);
      if (!idx.length) idx = slices.map((s, i) => i).filter((i) => slices[i].offer === 'luck');
      if (!idx.length) idx = slices.map((s, i) => i);
      const k = idx[Math.floor(Math.random() * idx.length)], s = slices[k];
      const jitter = (Math.random() - 0.5) * step * 0.6, turns = RM ? 2 : 7;
      const rot = turns * 360 - k * step + jitter;
      save({ spun: true, at: Date.now() });
      d.classList.add('spinning'); $('whSpin').disabled = true; $('whSpin').textContent = 'Spinning…';
      const r = $('whRot'); r.style.transition = `transform ${RM ? 1.2 : 5.2}s cubic-bezier(.12,.72,.08,1)`; requestAnimationFrame(() => { r.style.transform = `rotate(${rot}deg)`; });
      let finished = false;
      const end = () => {
        if (finished) return; finished = true; d.classList.remove('spinning');
        const h = Number(WHEEL.hours || 48), until = Date.now() + h * 3600e3;
        if (s.offer === 'bogo50' || s.offer === 'b2g1') {
          WHEEL_WIN = { type: s.offer, until, spun: true }; save(WHEEL_WIN);
          $('whRes').innerHTML = `<div class="wh-win"><div class="wh-gift">🎁</div><div><b>${tr('wh_win_t')}</b><p>${escapeHTML(tr(s.offer === 'bogo50' ? 'wh_win_bogo_p' : 'wh_win_b2g1_p', { h }))}</p></div></div>`;
          $('whActs').innerHTML = `<a class="btn btn-primary" href="${DATA.base}#shop" id="whShop">${tr('wh_pick')}</a>`;
          $('whShop').onclick = () => { d.remove(); };
          showPrize(); track('wheel_win', { item_id: s.offer }); confetti(d.querySelector('.wh-box'));
        } else if (s.p) {
          const price = Number(s.z.price);
          WHEEL_WIN = { type: 'price', slug: s.p.slug, price, was: s.p.price, until, spun: true }; save(WHEEL_WIN); wheelApply();
          $('whRes').innerHTML = `<div class="wh-win"><img src="${s.p.img}" alt=""><div><b>${tr('wh_win_t')}</b><p>${escapeHTML(tr('wh_win_p', { name: s.p.name, price: money(price), was: money(WHEEL_WIN.was), h }))}</p></div></div>`;
          $('whActs').innerHTML = `<button class="btn btn-primary" type="button" id="whOrder">${tr('wh_order', { price: money(price) })}</button><a class="btn" href="${prodURL(s.p.slug)}">${tr('wh_view')}</a>`;
          $('whOrder').onclick = () => { close(); addKit(s.p.slug); openDrawer(); };
          showPrize(); track('wheel_win', { item_id: s.p.slug }); confetti(d.querySelector('.wh-box'));
        } else {
          $('whRes').innerHTML = `<div class="wh-lose"><b>${tr('wh_lose_t')}</b><p>${tr('wh_lose_p')}</p></div>`;
          $('whActs').innerHTML = `<a class="btn btn-primary" href="${DATA.base}#shop" id="whShop">${tr('wh_shop')}</a>`;
          $('whShop').onclick = () => close();
          track('wheel_lose');
        }
        fab && fab.remove();
      };
      r.addEventListener('transitionend', end, { once: true }); setTimeout(end, (RM ? 1.2 : 5.2) * 1000 + 400);
    };
  }
  // small "try your luck" button, and the wheel opens by itself once per visit
  fab = document.createElement('button'); fab.type = 'button'; fab.className = 'wh-fab'; fab.textContent = tr('wh_fab'); fab.onclick = open;
  document.body.appendChild(fab);
  let shown = false; try { shown = sessionStorage.getItem('nay-wheel-shown') === '1'; } catch {}
  if (!shown) setTimeout(() => {
    if ((wheelLoad() || {}).spun || $('drawer')?.classList.contains('on') || document.querySelector('.deal-pop, .loc-help')) return;
    try { sessionStorage.setItem('nay-wheel-shown', '1'); } catch {}
    open();
  }, 6000);
})();


/* ---------- /o/ : the customer confirms, changes the address or cancels (link from the WhatsApp message) ---------- */
const orderBox = $('orderBox');
if (orderBox) {
  const q = new URLSearchParams(location.search), id = q.get('id') || '', k = q.get('k') || '';
  const govs = JSON.parse(orderBox.dataset.govs || '[]');
  const wa = () => `<a class="btn wa-btn" href="${waLink((lang === 'ar' ? 'بخصوص طلبي رقم ' : 'About my order ') + id)}" target="_blank" rel="noopener">${tr('oa_wa')}</a>`;
  const call = async (body) => { const r = await fetch(S.orders_endpoint, { method: 'POST', body: JSON.stringify({ id, k, ...body }) }); return r.json(); };
  let o = null;
  const done = (icon, title, p, extra = '') => { orderBox.innerHTML = `<div class="pay-icon ${icon === '✓' ? 'ok' : icon === '!' ? 'fail' : ''}" style="align-self:center">${icon}</div><h1>${title}</h1><p style="text-align:center;align-self:center">${p}</p>${extra}<div class="pay-actions">${wa()}<a class="btn" href="${DATA.base}#shop">${tr('oa_shop')}</a></div>`; };
  const summary = () => `<div class="oa-sum"><div class="row"><span>${tr('oa_order')}</span><b>${escapeHTML(o.id)}</b></div>${o.items.map((i) => `<div class="row"><span>${escapeHTML(i.name)}${i.option ? ' (' + escapeHTML(cmL(i.option)) + ')' : ''} × ${i.qty}</span><span class="price">${money(i.line)}</span></div>`).join('')}
    <div class="row"><span>${tr('oa_delivery')}</span><span class="price">${money(o.delivery)}</span></div><div class="row tot"><span>${tr('oa_total')}</span><span class="price">${money(o.total)}</span></div>
    <div class="row"><span>${tr('oa_payment')}</span><span>${escapeHTML(o.payment)}</span></div><div class="row"><span>${tr('oa_address')}</span><span>${escapeHTML(o.city)} – ${escapeHTML(o.address)}</span></div></div>`;
  const main = (msg = '') => {
    if (o.status === 'ملغي') return done('!', tr('oa_cancelled_t'), tr('oa_cancelled_p'));
    if (o.locked) return done('i', tr('oa_title'), tr('oa_locked'), summary());
    orderBox.innerHTML = `<h1>${escapeHTML(tr('oa_hi', { name: o.name }))}</h1><p style="align-self:center;text-align:center">${/أكّد/.test(o.reply) ? tr('oa_done_already') : tr('oa_q')}</p>${summary()}
      <div class="oa-acts"><button class="btn btn-primary" id="oaConfirm">${tr('oa_confirm')}</button><button class="btn" id="oaEdit">${tr('oa_edit')}</button><button class="btn oa-cancel" id="oaCancel">${tr('oa_cancel')}</button></div>${msg ? `<p class="oa-err">${msg}</p>` : ''}`;
    $('oaConfirm').onclick = () => act({ action: 'confirm' }, () => done('✓', tr('oa_confirmed_t'), tr('oa_confirmed_p'), summary()));
    $('oaEdit').onclick = edit; $('oaCancel').onclick = cancel;
  };
  const act = async (body, ok) => {
    orderBox.querySelectorAll('button').forEach((b) => b.disabled = true);
    try { const j = await call({ type: 'order_action', ...body }); if (j.ok) { o = j.order; ok(); } else if (j.error === 'locked' || j.error === 'cancelled') { o.locked = j.error === 'locked'; if (j.error === 'cancelled') o.status = 'ملغي'; main(); } else if (j.error === 'address_required') edit(tr('oa_addr_err')); else main(tr('oa_err')); }
    catch { main(tr('oa_err')); }
  };
  const edit = (msg) => {
    orderBox.innerHTML = `<h1>${tr('oa_edit')}</h1><div class="oa-form"><label>${tr('oa_city')}<select id="oaCity">${govs.map((g) => `<option ${g === o.city ? 'selected' : ''}>${escapeHTML(g)}</option>`).join('')}${govs.includes(o.city) ? '' : `<option selected>${escapeHTML(o.city)}</option>`}</select></label>
      <label>${tr('oa_addr')}<textarea id="oaAddr" rows="3" minlength="8">${escapeHTML(o.address)}</textarea></label><label>${tr('oa_notes')}<input id="oaNotes" maxlength="200"></label>
      ${typeof msg === 'string' && msg ? `<p class="oa-err">${msg}</p>` : ''}<div class="oa-acts"><button class="btn btn-primary" id="oaSave">${tr('oa_save')}</button><button class="btn" id="oaBack">${tr('oa_back')}</button></div></div>`;
    $('oaBack').onclick = () => main();
    $('oaSave').onclick = () => { const address = $('oaAddr').value.trim(), city = $('oaCity').value; if (address.length < 8 || !city) return edit(tr('oa_addr_err')); act({ action: 'address', address, city, notes: $('oaNotes').value.trim() }, () => done('✓', tr('oa_edited_t'), tr('oa_edited_p'), summary())); };
  };
  const cancel = () => {
    orderBox.innerHTML = `<h1>${tr('oa_cancel_q')}</h1>${summary()}<div class="oa-form"><label>${tr('oa_reason')}<input id="oaReason" maxlength="200"></label>
      <div class="oa-acts"><button class="btn oa-cancel" id="oaYes">${tr('oa_cancel_yes')}</button><button class="btn btn-primary" id="oaKeep">${tr('oa_keep')}</button></div></div>`;
    $('oaKeep').onclick = () => main();
    $('oaYes').onclick = () => { const paid = o.paid; act({ action: 'cancel', reason: $('oaReason').value.trim() }, () => done('!', tr('oa_cancelled_t'), tr('oa_cancelled_p') + (paid ? '<br>' + tr('oa_paid_note') : ''))); };
  };
  (async () => {
    if (!id || !k || !S.orders_endpoint) return done('!', tr('oa_title'), tr('oa_notfound'));
    try {
      const j = await call({ type: 'order_view' });
      if (!j.ok) return done('!', tr('oa_title'), tr('oa_notfound'));
      o = j.order; main();
      const a = q.get('a'); if (!o.locked && o.status !== 'ملغي') { if (a === 'edit') edit(); else if (a === 'cancel') cancel(); else if (a === 'confirm' && !/أكّد/.test(o.reply)) $('oaConfirm').click(); }
    } catch { done('!', tr('oa_title'), tr('oa_err')); }
  })();
}
