/* delayex marketplace — single-page frontend (no build step). */
(() => {
'use strict';

// ---------- Utilities ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = c => c == null ? 'Contact for pricing' : '$' + (c / 100).toFixed(2).replace(/\.00$/, '');
const when = s => s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
const STATUS_LABEL = { pending_payment: 'Awaiting payment', paid: 'Paid', processing: 'Processing', delivered: 'Delivered', cancelled: 'Cancelled', refunded: 'Refunded', pending: 'Pending', approved: 'Approved', rejected: 'Rejected', open: 'Open', answered: 'Answered', closed: 'Closed', draft: 'Draft', published: 'Published', archived: 'Archived' };
const st = s => `<span class="st ${esc(s)}">${esc(STATUS_LABEL[s] || s)}</span>`;
const SECTIONS = { own: 'delayex API services', authorized_sub: 'Authorized subscriptions', credits: 'Authorized credit packages' };
const SECTION_SHORT = { own: 'delayex service', authorized_sub: 'Authorized subscription', credits: 'Authorized credits' };

const api = async (path, { method = 'GET', body } = {}) => {
  const res = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Nyxa': '1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Request failed'); e.status = res.status; throw e; }
  return data;
};

let tTimer;
const toast = (msg, kind = '') => {
  const t = $('#toast'); t.textContent = msg; t.className = 'show ' + kind;
  clearTimeout(tTimer); tTimer = setTimeout(() => t.className = '', 4200);
};

const formData = f => Object.fromEntries($$('input,select,textarea', f).filter(e => e.name).map(e => [e.name, e.type === 'checkbox' ? e.checked : e.value]));
// Submit helper: disables the button, shows errors in the form
const onSubmit = (form, fn) => form && form.addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('button[type=submit]', form), errEl = $('.err', form);
  if (errEl) errEl.textContent = '';
  if (btn) btn.disabled = true;
  try { await fn(formData(form), form); }
  catch (err) { if (errEl) errEl.textContent = err.message; else toast(err.message, 'bad'); }
  finally { if (btn) btn.disabled = false; }
});

const ICON = {
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  tg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.3 18.7 19.4c-.2 1.1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13l-4.8-1.5c-1-.3-1.1-1 .2-1.5L20.5 2.9c.9-.3 1.7.2 1.4 1.4z"/></svg>',
};

// ---------- State ----------
const S = { site: null, products: [], me: null };
const tgHandle = () => (S.site?.settings.telegram) || 'delayex';
const tgLink = msg => `https://t.me/${encodeURIComponent(tgHandle())}${msg ? '?text=' + encodeURIComponent(msg) : ''}`;
const buyMsg = (p, code) => `Hello, I want to purchase ${p.name} (${usd(p.price_cents)}).${code ? ' Order ID: ' + code + '.' : ''}`;
const can = perm => !!S.me && (S.me.perms || []).some(p => p === '*' || p === perm);

const loadMe = async () => { S.me = (await api('/me')).user; renderHeader(); };
const loadSite = async () => { S.site = await api('/site'); };
const loadProducts = async () => { S.products = await api('/products'); };

// ---------- Shared pieces ----------
const initials = n => /^(nyxa|delayex)/i.test(n) ? 'DX' : String(n || '').replace(/\b(AI|API|Services)\b/gi, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || 'AI';
const logo = (src, name, big) => `<span class="lg${big ? ' big' : ''}">${src ? `<img src="${esc(src)}" alt="${esc(name)} logo" loading="lazy">` : esc(initials(name))}</span>`;

const card = (p, preview) => `
<article class="card${preview ? ' preview' : ''}">
  ${preview ? '<span class="pvbadge">Preview only</span>' : ''}
  ${p.offer_label ? `<span class="badge tag offer">${esc(p.offer_label)}</span>` : p.popular ? '<span class="badge tag blue">Popular</span>' : p.featured ? '<span class="badge tag blue">Featured</span>' : ''}
  <div class="brand">${logo(p.logo, p.category_name)}<div><b class="bname">${esc(p.category_name)}</b><div class="cat">${SECTION_SHORT[p.section]}</div></div></div>
  <h3 class="pname">${esc(p.name)}</h3>
  ${p.plan ? `<div class="tags"><span class="tag blue">${esc(p.plan)}</span></div>` : ''}
  ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ''}
  <dl class="specs">
    ${p.duration ? `<div><dt>Duration</dt><dd>${esc(p.duration)}</dd></div>` : ''}
    ${p.credits ? `<div><dt>Credits</dt><dd>${esc(p.credits)}</dd></div>` : ''}
    ${p.warranty ? `<div><dt>Warranty</dt><dd>${esc(p.warranty)}</dd></div>` : ''}
  </dl>
  ${p.access_type ? `<p class="access"><b>Access type</b>${esc(p.access_type)}</p>` : ''}
  ${p.section !== 'own' && p.auth_program ? `<p class="tiny">Sold under: ${esc(p.auth_program)}</p>` : ''}
  <div class="row between"><div class="price${p.price_cents == null ? ' ask' : ''}">${usd(p.price_cents)}</div>${preview ? '<button class="btn" disabled aria-disabled="true">Not for sale</button>' : `<a class="btn pri" href="#/checkout/${p.id}">BUY NOW</a>`}</div>
</article>`;
const grid = (list, emptyMsg) => list.length ? `<div class="grid g3">${list.map(p => card(p)).join('')}</div>` : `<div class="empty">${emptyMsg}</div>`;
const needLogin = what => `<div class="panel"><h3>Sign in to ${what}</h3><p class="muted small">You need an account so we can track your payments and orders.</p><div class="row"><a class="btn pri" href="#/login?r=${encodeURIComponent(location.hash)}">Sign in</a><a class="btn" href="#/register?r=${encodeURIComponent(location.hash)}">Create account</a></div></div>`;
const pageHead = (kick, title, lead) => `<div class="head"><span class="kick">${kick}</span><h1>${title}</h1>${lead ? `<p class="lead">${lead}</p>` : ''}</div>`;

const openModal = (html, bind) => {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="panel">${html}</div></div>`;
  const m = $('.modal', root);
  const close = () => { root.innerHTML = ''; removeEventListener('keydown', onKey); };
  const onKey = e => e.key === 'Escape' && close();
  addEventListener('keydown', onKey);
  m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) close(); });
  bind && bind(m, close);
  $('input,select,textarea,button', m)?.focus();
};

// ---------- Header ----------
function renderHeader() {
  const h = $('#hright');
  h.innerHTML = S.me
    ? `<a class="bal hide-m" href="#/dashboard/wallet">Wallet <b>${usd(S.me.balance_cents)}</b></a>
       ${can('view') ? '<a class="btn sm ghost" href="#/admin">Admin</a>' : ''}
       <a class="btn sm" href="#/dashboard">Dashboard</a>
       <button class="btn sm ghost hide-m" id="logoutBtn">Sign out</button>`
    : `<a class="btn sm ghost" href="#/login">Sign in</a><a class="btn sm pri hide-m" href="#/register">Create account</a>`;
  $('#logoutBtn')?.addEventListener('click', logout);
}
async function logout() { await api('/auth/logout', { method: 'POST', body: {} }); S.me = null; renderHeader(); location.hash = '#/'; toast('Signed out'); }

function renderCatMenu() {
  $('#catMenu').innerHTML = S.site.categories.map(c => `<a href="#/category/${esc(c.slug)}">${logo(c.logo, c.name)}<span>${esc(c.name)}</span></a>`).join('');
}

// =====================================================================
// VIEWS
// =====================================================================
const V = {};

// ---------- Home ----------
V.home = () => {
  const P = S.products;
  const featured = P.filter(p => p.featured), popular = P.filter(p => p.popular), offers = P.filter(p => p.offer_label);
  const secCount = k => P.filter(p => p.section === k).length;
  return `
<section class="hero">
  <div class="wrap">
    <div class="hero-copy">
      <span class="pill"><i></i>Independent AI marketplace</span>
      <h1>Your next-gen AI marketplace</h1>
      <p class="lead">Explore Premium AI Tools, Powerful Models and Creative Solutions in One Place.</p>
      <div class="row"><a class="btn pri" href="#/products">EXPLORE PRODUCTS</a><a class="btn" href="#/page/contact">CONTACT SUPPORT</a></div>
      <p class="tiny">We sell our own API-powered services. Third-party subscriptions and credit packages are listed only once our resale authorization is verified.</p>
    </div>
    <div class="stage" aria-label="Featured packages">${(featured.length ? featured : P).slice(0, 3).map(p => `
      <a class="card mini" href="#/checkout/${p.id}">${logo(p.logo, p.category_name)}<div class="grow"><b>${esc(p.name)}</b><div class="tiny">${esc(p.duration || p.category_name)}</div></div><b class="price ask">${usd(p.price_cents)}</b></a>`).join('')}
    </div>
  </div>
</section>

<section class="band"><div class="wrap">
  <div class="head"><span class="kick">Featured products</span><h2>Hand-picked to start with</h2></div>
  ${grid(featured, 'No featured products yet.')}
</div></section>

<section class="band alt"><div class="wrap">
  <div class="head"><span class="kick">All AI categories</span><h2>Browse by AI brand or by product type</h2>
  <p class="lead">Each brand has its own page. Brands without an authorized listing show as coming soon.</p></div>
  <div class="grid g3 mb">${Object.entries(SECTIONS).map(([k, n]) => `
    <a class="ctile" href="#/products?s=${k}"><span class="lg">${k === 'own' ? 'DX' : k === 'credits' ? 'CR' : 'AS'}</span><div><b>${n}</b><span>${secCount(k) ? secCount(k) + ' available' : 'None listed yet'}</span></div></a>`).join('')}
  </div>
  <div class="grid g4">${S.site.categories.map(c => `
    <a class="ctile" href="#/category/${esc(c.slug)}">${logo(c.logo, c.name)}<div><b>${esc(c.name)}</b><span>${c.n ? c.n + (c.n > 1 ? ' products' : ' product') : 'Coming soon'}</span></div></a>`).join('')}
  </div>
</div></section>

<section class="band"><div class="wrap">
  <div class="head"><span class="kick">Popular products</span><h2>What customers pick most</h2></div>
  ${grid(popular, 'No popular products marked yet.')}
</div></section>

<section class="band alt"><div class="wrap">
  <div class="head"><span class="kick">Special offers</span><h2>Current offers</h2></div>
  ${grid(offers, 'No offers are running right now. Check back soon.')}
</div></section>

<section class="band"><div class="wrap">
  <div class="head"><span class="kick">How it works</span><h2>From choosing to using, in four steps</h2></div>
  <div class="grid g4">${[
    ['Choose a product', 'Browse by brand or type and open the product you want.'],
    ['Check out', 'See the exact details and price, then pay from your wallet or continue on Telegram.'],
    ['We verify', 'Deposits and Telegram payments are checked by a person before anything is credited or delivered.'],
    ['Get access', 'Your order status and delivery details appear in your dashboard.'],
  ].map(([t, d], i) => `<div class="step"><i>Step ${i + 1}</i><h3>${t}</h3><p class="muted small">${d}</p></div>`).join('')}</div>
</div></section>

<section class="band alt"><div class="wrap">
  <div class="panel glow row between">
    <div class="grow"><span class="kick">Customer support</span><h2>Talk to a real person</h2><p class="lead">Message us on Telegram, or open a support request from your dashboard so it stays on your account.</p></div>
    <div class="row"><a class="btn pri tg" href="${tgLink('Hello, I need help with delayex.')}" target="_blank" rel="noopener">${ICON.tg} @${esc(tgHandle())}</a><a class="btn" href="#/dashboard/support">Open a request</a></div>
  </div>
</div></section>

<section class="band"><div class="wrap two">
  <div class="head"><span class="kick">Frequently asked questions</span><h2>Good to know before you buy</h2></div>
  <div>${FAQ.map(([q, a], i) => `<details${i ? '' : ' open'}><summary>${q}</summary><div>${a}</div></details>`).join('')}</div>
</div></section>`;
};
const FAQ = [
  ['Are these official subscriptions from the AI companies?', 'delayex services are our own products, powered by AI APIs; they are not official subscriptions from any AI company. Third-party subscriptions and credit packages appear only when we hold a verified resale authorization, and the product page names it. We are not affiliated with the AI brands listed.'],
  ['How does the wallet work?', 'Submit a deposit request with your payment\'s transaction ID. Your balance increases only after our team verifies the payment. You can then pay for products instantly from your wallet.'],
  ['Can I buy without a wallet?', 'Yes. At checkout choose Telegram: we prepare a message with the product and price, and you complete payment directly with us.'],
  ['How do refunds work?', 'Open the Refund Center, pick the order and explain the reason. Every request is reviewed manually; see the Refund Policy for the conditions.'],
  ['Where do I see my orders?', 'In your dashboard under My Orders, with the current status and any delivery details we add.'],
];

// ---------- Products / category ----------
V.products = (params, q) => {
  const cat = params.cat || q.c || '';
  const c = S.site.categories.find(x => x.slug === cat);
  const head = c
    ? `<div class="head"><div class="brand">${logo(c.logo, c.name, true)}<div><span class="kick">Category</span><h1>${esc(c.name)}</h1></div></div>${c.blurb ? `<p class="lead">${esc(c.blurb)}</p>` : ''}</div>`
    : pageHead('AI products', 'All products', 'Search, filter by brand, or switch between our own services and authorized third-party products.');
  return `<section class="band"><div class="wrap">
  ${head}
  <div class="grid gap">
    <div class="tabs" role="tablist" id="secTabs">${[['', 'All types'], ...Object.entries(SECTIONS)].map(([k, n]) => `<button type="button" data-s="${k}" class="${(q.s || '') === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="row">
      <label class="search"><span class="sr">Search products</span>${ICON.search}<input id="pq" type="search" placeholder="Search products, brands, durations…" value="${esc(q.q || '')}" autocomplete="off"></label>
    </div>
    <div class="chips" id="catChips"><a class="chip ${cat ? '' : 'on'}" href="#/products">All brands</a>${S.site.categories.map(x => `<a class="chip ${x.slug === cat ? 'on' : ''}" href="#/category/${esc(x.slug)}">${esc(x.name)} <span class="n">${x.n}</span></a>`).join('')}</div>
  </div>
  <div id="pgrid" class="mt"></div>
</div></section>`;
};
V.products.bind = (params, q) => {
  let s = q.s || '', term = q.q || '';
  const cat = params.cat || q.c || '';
  const draw = () => {
    const t = term.trim().toLowerCase();
    const list = S.products.filter(p => (!cat || p.category === cat) && (!s || p.section === s) &&
      (!t || [p.name, p.plan, p.category_name, p.description, p.duration, p.credits, p.access_type].join(' ').toLowerCase().includes(t)));
    const empty = s && s !== 'own'
      ? 'Nothing listed here yet. We only list third-party products once our resale authorization is verified.'
      : cat && !t ? 'No products in this category yet.' : 'No products match your search.';
    if (cat || t) { $('#pgrid').innerHTML = grid(list, empty); return; }
    // Catalog view: one block per brand, brands without products collected at the end
    const cats = S.site.categories, withP = cats.filter(c => list.some(p => p.category === c.slug)), soon = cats.filter(c => !withP.includes(c));
    $('#pgrid').innerHTML = (withP.length ? withP.map(c => { const items = list.filter(p => p.category === c.slug); return `
      <section class="bblock" aria-label="${esc(c.name)}">
        <div class="bhead">${logo(c.logo, c.name, true)}<div class="grow"><h2>${esc(c.name)}</h2><span class="muted small">${items.length} ${items.length > 1 ? 'plans' : 'plan'}${c.blurb ? ' · ' + esc(c.blurb) : ''}</span></div><a class="btn sm ghost" href="#/category/${esc(c.slug)}">View brand</a></div>
        <div class="grid g3">${items.map(p => card(p)).join('')}</div>
      </section>`; }).join('') : `<div class="empty">${empty}</div>`)
      + (soon.length ? `<div class="soon"><span class="muted small">Coming soon</span><div class="chips wrapchips">${soon.map(c => `<a class="chip" href="#/category/${esc(c.slug)}">${logo(c.logo, c.name)}${esc(c.name)}</a>`).join('')}</div></div>` : '');
  };
  $('#secTabs').addEventListener('click', e => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    s = b.dataset.s; $$('#secTabs button').forEach(x => x.classList.toggle('on', x === b)); draw();
  });
  $('#pq').addEventListener('input', e => { term = e.target.value; draw(); });
  draw();
};
V.category = V.products;

// ---------- Checkout ----------
V.checkout = params => {
  const p = S.products.find(x => x.id === Number(params.id));
  if (!p) return `<section class="band"><div class="wrap"><div class="empty">This product isn't available. <a href="#/products">Browse products</a></div></div></section>`;
  return `<section class="band"><div class="wrap">
  ${pageHead('Checkout', 'Review and pay')}
  <div class="co">
    <div class="panel">
      <div class="brand">${logo(p.logo, p.category_name, true)}<div><h2>${esc(p.name)}</h2><div class="cat">${esc(p.category_name)} · ${SECTION_SHORT[p.section]}</div></div></div>
      ${p.description ? `<p class="desc mt">${esc(p.description)}</p>` : ''}
      <dl class="specs mt">
        <div><dt>Product</dt><dd>${esc(p.name)}</dd></div>
        ${p.plan ? `<div><dt>Plan</dt><dd>${esc(p.plan)}</dd></div>` : ''}
        <div><dt>Duration</dt><dd>${esc(p.duration || '—')}</dd></div>
        <div><dt>Credits</dt><dd>${esc(p.credits || '—')}</dd></div>
        <div><dt>Access type</dt><dd>${esc(p.access_type || '—')}</dd></div>
        <div><dt>Warranty</dt><dd>${esc(p.warranty || 'None stated')}</dd></div>
        <div><dt>Price</dt><dd>${usd(p.price_cents)}</dd></div>
      </dl>
      <div class="total mt"><span class="muted">Total</span><b>${usd(p.price_cents)}</b></div>
      ${p.section !== 'own' && p.auth_program ? `<p class="tiny mt">Sold under: ${esc(p.auth_program)}</p>` : ''}
    </div>
    <div class="opt" id="opts"></div>
  </div>
</div></section>`;
};
V.checkout.bind = params => {
  const p = S.products.find(x => x.id === Number(params.id)); if (!p) return;
  const box = $('#opts');
  const draw = () => {
    const me = S.me, priced = p.price_cents != null;
    const enough = me && priced && me.balance_cents >= p.price_cents;
    box.innerHTML = `
    <div class="panel">
      <span class="kick">Option A</span><h3>Pay with wallet</h3>
      ${!me ? `<p class="muted small mt">Sign in to use your delayex wallet balance.</p><div class="row mt"><a class="btn pri" href="#/login?r=${encodeURIComponent(location.hash)}">Sign in</a><a class="btn" href="#/register?r=${encodeURIComponent(location.hash)}">Create account</a></div>`
      : `<div class="total mt"><span class="muted">Available balance</span><b>${usd(me.balance_cents)}</b></div>
         ${!priced ? '<p class="notice mt">This product is priced on request, so it can\'t be paid from the wallet. Use Telegram below.</p>'
         : enough ? `<p class="muted small mt">${usd(p.price_cents)} will be taken from your balance and your order will be created straight away.</p><button class="btn pri block mt" id="payWallet">Pay ${usd(p.price_cents)} from wallet</button>`
         : `<p class="notice warn mt">Your balance is ${usd(p.price_cents - me.balance_cents)} short.</p><a class="btn pri block mt" href="#/deposit?need=${(p.price_cents - me.balance_cents) / 100}">Add Deposit</a>`}`}
    </div>
    <div class="panel">
      <span class="kick">Option B</span><h3>Buy directly on Telegram</h3>
      <p class="muted small mt">We'll open a chat with <b>@${esc(tgHandle())}</b> with this message ready to send:</p>
      <p class="notice mt" id="tgMsg">${esc(buyMsg(p))}</p>
      ${me ? `<button class="btn block mt" id="tgOrder">${ICON.tg} Create order and continue on Telegram</button>`
           : `<a class="btn block mt tg" href="${tgLink(buyMsg(p))}" target="_blank" rel="noopener">${ICON.tg} Continue on Telegram</a><p class="tiny mt">Sign in first if you want this order tracked in your dashboard.</p>`}
      <button class="btn sm ghost mt" id="copyMsg">Copy message</button>
    </div>`;
    $('#payWallet')?.addEventListener('click', async e => {
      e.target.disabled = true;
      try { const r = await api('/orders', { method: 'POST', body: { product_id: p.id, method: 'wallet' } }); await loadMe(); done(r.code, 'wallet'); }
      catch (err) { toast(err.message, 'bad'); e.target.disabled = false; await loadMe(); draw(); }
    });
    $('#tgOrder')?.addEventListener('click', async e => {
      e.target.disabled = true;
      try { const r = await api('/orders', { method: 'POST', body: { product_id: p.id, method: 'telegram' } }); done(r.code, 'telegram'); }
      catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
    });
    $('#copyMsg').addEventListener('click', () => copy($('#tgMsg').textContent));
  };
  const done = (code, method) => {
    box.innerHTML = method === 'wallet'
      ? `<div class="panel glow"><span class="kick">Order confirmed</span><h2>Thank you</h2>
         <dl class="specs mt"><div><dt>Order ID</dt><dd><b>${esc(code)}</b></dd></div><div><dt>Product</dt><dd>${esc(p.name)}</dd></div><div><dt>Paid</dt><dd>${usd(p.price_cents)} from wallet</dd></div><div><dt>New balance</dt><dd>${usd(S.me.balance_cents)}</dd></div></dl>
         <p class="muted small mt">Your order is paid. We'll add delivery details to it in your dashboard.</p>
         <div class="row mt"><a class="btn pri" href="#/dashboard/orders">View my orders</a><a class="btn tg" href="${tgLink('Hello, I just paid for order ' + code + ' (' + p.name + ').')}" target="_blank" rel="noopener">${ICON.tg} Message us</a></div></div>`
      : `<div class="panel glow"><span class="kick">Order created</span><h2>Finish on Telegram</h2>
         <dl class="specs mt"><div><dt>Order ID</dt><dd><b>${esc(code)}</b></dd></div><div><dt>Status</dt><dd>${st('pending_payment')}</dd></div></dl>
         <p class="notice mt" id="tgMsg">${esc(buyMsg(p, code))}</p>
         <div class="row mt"><a class="btn pri tg" href="${tgLink(buyMsg(p, code))}" target="_blank" rel="noopener">${ICON.tg} Open Telegram</a><button class="btn" id="copyMsg">Copy message</button></div>
         <p class="tiny mt">The order is marked paid once we confirm your payment in the chat.</p></div>`;
    $('#copyMsg')?.addEventListener('click', () => copy($('#tgMsg').textContent));
  };
  draw();
};
const copy = async t => { try { await navigator.clipboard.writeText(t); toast('Copied', 'good'); } catch { toast('Could not copy — select the text instead', 'bad'); } };

// ---------- Deposit ----------
V.deposit = () => `<section class="band"><div class="wrap">
  ${pageHead('Wallet', 'Add balance', 'Pay with Binance or contact us for other methods. Your balance is updated only after we verify your payment.')}
  <div id="depBox"></div></div></section>`;
V.deposit.bind = (params, q) => renderDeposit($('#depBox'), q);

const DEPOSIT_STEPS = [
  'Select your preferred payment method.',
  'Send the payment using the provided details.',
  'Take a screenshot of your successful payment.',
  `Send the screenshot to @${'{TG}'} on Telegram.`,
  'Wait for manual payment verification.',
  'Your wallet balance will be updated after confirmation.',
];
const screenshotMsg = (amount, txid) => `Hello, here is my payment screenshot for my delayex deposit${amount ? ' of $' + amount : ''}.${txid ? ' Transaction ID: ' + txid + '.' : ''}`;

// Deposit section: used by the Deposit page and the dashboard's Deposit tab
async function renderDeposit(box, q = {}) {
  if (!S.me) { box.innerHTML = needLogin('add balance'); return; }
  const sum = await api('/me/summary');
  const s = S.site.settings, tg = tgHandle();
  const methods = (s.payment_methods || 'Binance Pay, Other').split(',').map(x => x.trim()).filter(Boolean);
  box.innerHTML = `
  <div class="row between mb"><div class="stat"><span>Available balance</span><b>${usd(sum.balance_cents)}</b></div></div>

  <div class="panel mb"><h3>How to deposit</h3>
    <ol class="steps-list">${DEPOSIT_STEPS.map(t => `<li>${esc(t.replace('{TG}', tg))}</li>`).join('')}</ol></div>

  <h3 class="mb">Payment methods</h3>
  <div class="grid g2 mb">
    <div class="panel pm"><span class="kick">Payment method 1</span><h3>Binance Pay / Binance ID</h3>
      ${s.binance_id ? `<div class="idbox"><span class="muted small">Binance ID</span><b id="bnId">${esc(s.binance_id)}</b></div>
      <button class="btn pri block" id="copyBn">Copy Binance ID</button>` : '<p class="muted mt">Binance details are not available right now. Please contact us on Telegram.</p>'}
    </div>
    <div class="panel pm"><span class="kick">Payment method 2</span><h3>Other payment methods</h3>
      <p class="muted mt">For other payment methods, please contact us on Telegram: @${esc(tg)}</p>
      <a class="btn block mt tg" href="${tgLink('Hello, I want to add balance to my delayex wallet. Which payment methods can I use?')}" target="_blank" rel="noopener">${ICON.tg} Contact @${esc(tg)} on Telegram</a>
    </div>
  </div>
  ${s.payment_instructions ? `<div class="panel mb"><h3>Payment notes</h3><p class="pre mt">${esc(s.payment_instructions)}</p></div>` : ''}

  <div class="panel shot mb">
    <p>After completing your payment, please send your payment screenshot to <b>@${esc(tg)}</b> on Telegram for verification.</p>
    <a class="btn pri" id="shotBtn" href="${tgLink(screenshotMsg())}" target="_blank" rel="noopener">${ICON.tg} SEND PAYMENT SCREENSHOT</a>
  </div>

  <form class="panel stack mb" id="depForm">
    <h3>Record your deposit</h3>
    <p class="muted small">Tell us what you sent so we can match it to your screenshot. It stays <b>Pending</b> until we verify it.</p>
    <div class="grid g2">
      <label class="f">Amount (USD)<input name="amount" id="dAmount" type="number" min="1" max="10000" step="0.01" required value="${esc(q.need || '')}" inputmode="decimal"></label>
      <label class="f">Payment method<select name="method" id="dMethod" required>${methods.map(m => `<option>${esc(m)}</option>`).join('')}</select></label>
    </div>
    <label class="f">Binance Order ID / Transaction ID<input name="txid" id="dTx" required maxlength="120" placeholder="From your payment receipt"></label>
    <label class="f">Note (optional)<textarea name="note" id="dNote" maxlength="500"></textarea></label>
    <p class="err"></p>
    <button class="btn pri" type="submit">Submit Deposit Request</button>
  </form>
  <div id="depDone"></div>

  <h3 class="mt2 mb">Deposit history</h3>
  ${depositTable(sum.deposits)}`;
  $('#copyBn', box)?.addEventListener('click', () => copy(s.binance_id));
  onSubmit($('#depForm', box), async d => {
    await api('/deposits', { method: 'POST', body: d });
    const msg = screenshotMsg(d.amount, d.txid);
    await renderDeposit(box, {});
    $('#depDone', box).innerHTML = `<div class="panel glow mb"><span class="kick">Deposit request submitted</span><h3>Status: Pending verification</h3>
      <p class="mt">After completing your payment, please send your payment screenshot to <b>@${esc(tg)}</b> on Telegram for verification.</p>
      <a class="btn pri mt" href="${tgLink(msg)}" target="_blank" rel="noopener">${ICON.tg} SEND PAYMENT SCREENSHOT</a>
      <p class="tiny mt">Your balance will be updated once we confirm the payment.</p></div>`;
    $('#depDone', box).scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}
const depositTable = list => list.length ? `<div class="tbl"><table class="stack"><thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Transaction ID</th><th>Status</th><th>Note from us</th></tr></thead><tbody>
  ${list.map(d => `<tr><td data-l="Date">${when(d.created_at)}</td><td data-l="Amount" class="num">${usd(d.amount_cents)}</td><td data-l="Method">${esc(d.method)}</td><td data-l="Transaction ID"><code>${esc(d.txid)}</code></td><td data-l="Status">${st(d.status)}</td><td data-l="Note">${esc(d.admin_note)}</td></tr>`).join('')}
  </tbody></table></div>` : '<div class="empty">No deposits yet.</div>';

// ---------- Refund center ----------
V.refunds = () => `<section class="band"><div class="wrap">
  ${pageHead('Refund Center', 'Refunds', 'Read the policy, request a refund for an order, and track every request.')}
  <div class="co">
    <div class="panel"><h3>Refund Policy</h3><p class="pre mt">${esc(S.site.settings.refund_policy)}</p></div>
    <div id="refBox"></div>
  </div>
  <div id="refList"></div>
</div></section>`;
V.refunds.bind = async (params, q) => {
  if (!S.me) { $('#refBox').innerHTML = needLogin('request a refund'); return; }
  const sum = await api('/me/summary');
  const eligible = sum.orders.filter(o => ['paid', 'processing', 'delivered'].includes(o.status));
  $('#refBox').innerHTML = `<form class="panel stack" id="refForm">
    <h3>Refund request</h3>
    ${eligible.length ? `
    <label class="f">Order ID<select name="order_code" id="rOrder" required>${eligible.map(o => `<option value="${esc(o.code)}" ${q.order === o.code ? 'selected' : ''}>${esc(o.code)} — ${esc(o.snapshot.name)}</option>`).join('')}</select></label>
    <label class="f">Product name<input id="rProduct" readonly></label>
    <label class="f">Refund reason<textarea name="reason" id="rReason" required minlength="10" maxlength="1000" placeholder="What went wrong? Include any details that help us check."></textarea></label>
    <p class="err"></p><button class="btn pri" type="submit">Submit Request</button>`
    : '<p class="muted">You have no paid orders that can be refunded.</p>'}
  </form>`;
  const sel = $('#rOrder');
  const sync = () => { const o = eligible.find(x => x.code === sel.value); $('#rProduct').value = o ? `${o.snapshot.name} (${usd(o.amount_cents)})` : ''; };
  if (sel) { sel.addEventListener('change', sync); sync(); }
  onSubmit($('#refForm'), async d => { await api('/refunds', { method: 'POST', body: d }); toast('Refund request submitted', 'good'); V.refunds.bind({}, {}); });
  $('#refList').innerHTML = `<div class="head mt2"><h2>Refund status tracking</h2></div>${refundTable(sum.refunds)}`;
};
const refundTable = list => list.length ? `<div class="tbl"><table class="stack"><thead><tr><th>Date</th><th>Order ID</th><th>Product</th><th>Reason</th><th>Status</th><th>Response</th></tr></thead><tbody>
  ${list.map(r => `<tr><td data-l="Date">${when(r.created_at)}</td><td data-l="Order ID"><code>${esc(r.order_code)}</code></td><td data-l="Product">${esc(r.product)}</td><td data-l="Reason">${esc(r.reason)}</td><td data-l="Status">${st(r.status)}</td><td data-l="Response">${esc(r.admin_note)}${r.credited_cents ? ` <span class="pos">+${usd(r.credited_cents)} to wallet</span>` : ''}</td></tr>`).join('')}
  </tbody></table></div>` : '<div class="empty">No refund requests yet.</div>';

// ---------- Customer dashboard ----------
const DASH_TABS = [['profile', 'My Profile'], ['orders', 'My Orders'], ['wallet', 'My Wallet'], ['deposit', 'Deposit'], ['deposits', 'Deposit History'], ['purchases', 'Purchase History'], ['refunds', 'Refund Requests'], ['support', 'Customer Support']];
V.dashboard = params => `<section class="band"><div class="wrap">
  ${pageHead('Dashboard', S.me ? 'Welcome, ' + esc(S.me.name) : 'Your dashboard')}
  ${S.me ? `<div class="dash"><nav class="side" aria-label="Dashboard">${DASH_TABS.map(([k, n]) => `<a href="#/dashboard/${k}" class="${(params.tab || 'profile') === k ? 'on' : ''}">${n}</a>`).join('')}</nav><div id="dashBody"><div class="skel"></div></div></div>` : needLogin('see your dashboard')}
</div></section>`;
V.dashboard.bind = async params => {
  if (!S.me) return;
  const tab = params.tab || 'profile', body = $('#dashBody');
  const sum = await api('/me/summary');
  const orderItem = o => `<div class="item"><div class="row between"><div class="brand">${logo(o.snapshot.logo, o.snapshot.category)}<div><b>${esc(o.snapshot.name)}</b><div class="tiny">${esc(o.code)} · ${when(o.created_at)}</div></div></div>${st(o.status)}</div>
    <div class="tags">${o.snapshot.plan ? `<span class="tag">${esc(o.snapshot.plan)}</span>` : ''}${o.snapshot.duration ? `<span class="tag">${esc(o.snapshot.duration)}</span>` : ''}${o.snapshot.credits ? `<span class="tag">${esc(o.snapshot.credits)} credits</span>` : ''}<span class="tag">${o.method === 'wallet' ? 'Wallet' : 'Telegram'}</span><span class="tag blue">${usd(o.amount_cents)}</span></div>
    ${o.delivery_note ? `<div class="notice"><b>Delivery details</b><p class="pre">${esc(o.delivery_note)}</p></div>` : ''}
    <div class="row">${o.status === 'pending_payment' ? `<a class="btn sm pri" href="${tgLink(`Hello, I want to pay for order ${o.code} (${o.snapshot.name}, ${usd(o.amount_cents)}).`)}" target="_blank" rel="noopener">${ICON.tg} Pay on Telegram</a>` : ''}
    ${['paid', 'processing', 'delivered'].includes(o.status) ? `<a class="btn sm" href="#/refunds?order=${esc(o.code)}">Request refund</a>` : ''}</div></div>`;
  const views = {
    profile: () => `<div class="grid g2">
      <form class="panel stack" id="profForm"><h3>My Profile</h3>
        <label class="f">Email<input value="${esc(S.me.email)}" readonly></label>
        <label class="f">Name<input name="name" id="pName" required maxlength="80" value="${esc(S.me.name)}"></label>
        <label class="f">Telegram username (optional)<input name="telegram" id="pTg" maxlength="40" value="${esc(S.me.telegram)}" placeholder="@yourname"></label>
        <p class="err"></p><button class="btn pri" type="submit">Save profile</button></form>
      <form class="panel stack" id="pwForm"><h3>Change password</h3>
        <label class="f">Current password<input name="current" type="password" required autocomplete="current-password"></label>
        <label class="f">New password<input name="next" type="password" required minlength="8" autocomplete="new-password"></label>
        <p class="err"></p><button class="btn" type="submit">Update password</button></form></div>`,
    orders: () => { const o = sum.orders.filter(x => !['delivered', 'refunded', 'cancelled'].includes(x.status)); return `<h3 class="mb">My Orders</h3>${o.length ? `<div class="grid">${o.map(orderItem).join('')}</div>` : '<div class="empty">No open orders. <a href="#/products">Browse products</a></div>'}`; },
    wallet: () => `<div class="row between mb"><div class="stat hot"><span>Available balance</span><b>${usd(sum.balance_cents)}</b></div><a class="btn pri" href="#/deposit">Add Balance</a></div>
      <h3 class="mb">Wallet activity</h3>${sum.wallet.length ? `<div class="tbl"><table class="stack"><thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>Amount</th></tr></thead><tbody>${sum.wallet.map(w => `<tr><td data-l="Date">${when(w.created_at)}</td><td data-l="Type">${esc(w.kind[0].toUpperCase() + w.kind.slice(1))}</td><td data-l="Reference"><code>${esc(w.ref)}</code></td><td data-l="Amount" class="num ${w.amount_cents < 0 ? 'neg' : 'pos'}">${w.amount_cents < 0 ? '−' : '+'}${usd(Math.abs(w.amount_cents))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No wallet activity yet.</div>'}`,
    deposits: () => `<div class="row between mb"><h3>Deposit History</h3><a class="btn sm pri" href="#/deposit">New deposit</a></div>${depositTable(sum.deposits)}`,
    purchases: () => `<h3 class="mb">Purchase History</h3>${sum.orders.length ? `<div class="grid">${sum.orders.map(orderItem).join('')}</div>` : '<div class="empty">No purchases yet.</div>'}`,
    refunds: () => `<div class="row between mb"><h3>Refund Requests</h3><a class="btn sm" href="#/refunds">Refund Center</a></div>${refundTable(sum.refunds)}`,
    support: () => `<div class="grid g2">
      <form class="panel stack" id="tixForm"><h3>New support request</h3>
        <label class="f">Subject<input name="subject" id="tSub" required maxlength="120"></label>
        <label class="f">Message<textarea name="message" id="tMsg" required maxlength="3000"></textarea></label>
        <p class="err"></p><button class="btn pri" type="submit">Send request</button></form>
      <div class="panel"><h3>Faster on Telegram</h3><p class="muted small mt">For quick questions, message us directly.</p><a class="btn pri mt tg" href="${tgLink('Hello, I need help with my delayex account.')}" target="_blank" rel="noopener">${ICON.tg} @${esc(tgHandle())}</a></div></div>
      <h3 class="mt2 mb">My requests</h3>${sum.tickets.length ? `<div class="grid">${sum.tickets.map(t => `<div class="item"><div class="row between"><b>${esc(t.subject)}</b>${st(t.status)}</div><p class="pre small">${esc(t.message)}</p>${t.admin_reply ? `<div class="notice"><b>Our reply</b><p class="pre">${esc(t.admin_reply)}</p></div>` : ''}<span class="tiny">${when(t.created_at)}</span></div>`).join('')}</div>` : '<div class="empty">No support requests yet.</div>'}`,
  };
  if (tab === 'deposit') { await renderDeposit(body); return; }
  body.innerHTML = (views[tab] || views.profile)();
  onSubmit($('#profForm'), async d => { await api('/me', { method: 'PATCH', body: d }); await loadMe(); toast('Profile saved', 'good'); });
  onSubmit($('#pwForm'), async (d, f) => { await api('/me/password', { method: 'POST', body: d }); f.reset(); toast('Password updated', 'good'); });
  onSubmit($('#tixForm'), async () => { await api('/tickets', { method: 'POST', body: formData($('#tixForm')) }); toast('Request sent', 'good'); V.dashboard.bind({ tab: 'support' }); });
};

// ---------- Auth ----------
const authView = mode => () => `<section class="band"><div class="wrap narrow">
  <form class="panel glow stack" id="authForm">
    <h1 class="h2">${mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
    ${mode === 'register' ? '<label class="f">Name<input name="name" id="aName" required maxlength="80" autocomplete="name"></label>' : ''}
    <label class="f">Email<input name="email" id="aEmail" type="email" required autocomplete="email"></label>
    <label class="f">Password<input name="password" type="password" required minlength="${mode === 'register' ? 8 : 1}" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"></label>
    <p class="err"></p>
    <button class="btn pri" type="submit">${mode === 'login' ? 'Sign in' : 'Create account'}</button>
    <p class="small muted">${mode === 'login' ? 'New here? <a href="#/register">Create an account</a>' : 'Already have an account? <a href="#/login">Sign in</a>'}</p>
    ${mode === 'login' ? `<p class="tiny">Forgot your password? Message <a href="${tgLink('Hello, I need help signing in to delayex.')}" target="_blank" rel="noopener">@${esc(tgHandle())}</a> from the Telegram account on your profile.</p>` : ''}
  </form></div></section>`;
V.login = authView('login'); V.register = authView('register');
V.login.bind = V.register.bind = (params, q) => onSubmit($('#authForm'), async d => {
  await api(V.register === current.view ? '/auth/register' : '/auth/login', { method: 'POST', body: d });
  await loadMe(); toast('Welcome' + (S.me ? ', ' + S.me.name : ''), 'good');
  location.hash = q.r && q.r.startsWith('#/') ? q.r : '#/dashboard';
});

// ---------- One-time admin claim ----------
V.claim = params => `<section class="band"><div class="wrap narrow"><div class="panel glow stack">
  <h1 class="h2">Claim admin access</h1>
  ${S.me ? `<p class="muted">You're signed in as <b>${esc(S.me.email)}</b>. This makes that account the site's admin. It works once, only while the site has no admin.</p>
  <button class="btn pri" id="claimBtn">Make this account admin</button><p class="err" id="claimErr"></p>`
  : needLogin('claim admin access')}
</div></div></section>`;
V.claim.bind = params => $('#claimBtn')?.addEventListener('click', async e => {
  e.target.disabled = true;
  try { await api('/admin-claim', { method: 'POST', body: { code: params.code } }); await loadMe(); toast('You are now the admin', 'good'); location.hash = '#/admin'; }
  catch (err) { $('#claimErr').textContent = err.message; e.target.disabled = false; }
});

// ---------- Info pages ----------
const PAGES = { about: ['About Us', 'about'], terms: ['Terms and Conditions', 'terms'], privacy: ['Privacy Policy', 'privacy'], 'refund-policy': ['Refund Policy', 'refund_policy'] };
V.page = params => {
  if (params.key === 'contact') return `<section class="band"><div class="wrap">
    ${pageHead('Contact Us', 'Customer support', 'We answer on Telegram. Signed-in customers can also open a support request that stays on their account.')}
    <div class="grid g2">
      <div class="panel glow"><h3>Telegram</h3><p class="muted small mt">Sales and support</p><p class="price mt">@${esc(tgHandle())}</p>
        <div class="row mt"><a class="btn pri tg" href="${tgLink('Hello, I need help with delayex.')}" target="_blank" rel="noopener">${ICON.tg} Open Telegram</a><button class="btn" id="copyTg">Copy username</button></div></div>
      <div class="panel"><h3>Support request</h3><p class="muted small mt">Track replies in your dashboard.</p><a class="btn mt" href="#/dashboard/support">Open a request</a></div>
    </div></div></section>`;
  const pg = PAGES[params.key];
  if (!pg) return notFound();
  return `<section class="band"><div class="wrap narrow2">${pageHead('delayex', pg[0])}<div class="panel"><p class="pre">${esc(S.site.settings[pg[1]])}</p></div></div></section>`;
};
V.page.bind = () => $('#copyTg')?.addEventListener('click', () => copy('@' + tgHandle()));
const notFound = () => `<section class="band"><div class="wrap"><div class="empty">Page not found. <a href="#/">Go home</a></div></div></section>`;

// =====================================================================
// ADMIN
// =====================================================================
const ADMIN_TABS = [['overview', 'Overview', 'view'], ['products', 'Products', '*'], ['categories', 'Categories', '*'], ['orders', 'Orders', 'orders'], ['deposits', 'Deposits', 'view'], ['refunds', 'Refunds', 'view'], ['requests', 'Customer requests', 'tickets'], ['customers', 'Customers', '*'], ['settings', 'Settings', '*'], ['audit', 'Activity log', '*'], ['preview', 'Preview drafts', 'view']];
V.admin = params => {
  if (!S.me) return `<section class="band"><div class="wrap">${needLogin('open the admin panel')}</div></section>`;
  if (!can('view')) return `<section class="band"><div class="wrap"><div class="empty">You don't have access to the admin panel.</div></div></section>`;
  const tab = params.tab || 'overview';
  return `<section class="band"><div class="wrap">
    ${pageHead('Admin', 'Control panel')}
    <div class="dash"><nav class="side" aria-label="Admin" id="adminNav">${ADMIN_TABS.filter(t => can(t[2])).map(([k, n]) => `<a href="#/admin/${k}" class="${tab === k ? 'on' : ''}" data-t="${k}">${n}</a>`).join('')}</nav>
    <div id="adm"><div class="skel"></div></div></div></div></section>`;
};
V.admin.bind = async params => {
  if (!can('view')) return;
  const tab = params.tab || 'overview', box = $('#adm');
  const stats = await api('/admin/stats');
  const badge = { deposits: stats.pending_deposits, refunds: stats.pending_refunds, orders: stats.open_orders, requests: stats.open_tickets, products: stats.awaiting_auth };
  $$('#adminNav a').forEach(a => { const n = badge[a.dataset.t]; if (n) a.insertAdjacentHTML('beforeend', `<span class="cnt">${n}</span>`); });
  const fn = ADM[tab];
  if (!fn) { box.innerHTML = notFound(); return; }
  try { await fn(box, stats); } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
};
const reloadAdmin = () => V.admin.bind(current.params);
const ADM = {};

ADM.overview = (box, s) => {
  box.innerHTML = `<div class="grid g4">
    ${[['Pending deposits', s.pending_deposits, 'deposits'], ['Pending refunds', s.pending_refunds, 'refunds'], ['Open orders', s.open_orders, 'orders'], ['Open requests', s.open_tickets, 'requests'],
       ['Published products', s.published, 'products'], ['Awaiting authorization', s.awaiting_auth, 'products'], ['Customers', s.customers, 'customers'], ['Paid order value', usd(s.revenue_cents), 'orders']]
      .map(([l, v, t]) => `<a class="stat ${typeof v === 'number' && v && /Pending|Open|Awaiting/.test(l) ? 'hot' : ''} plain" href="#/admin/${t}"><b>${v}</b><span>${l}</span></a>`).join('')}
  </div>
  <div class="notice mt">Wallet balance is added only when you approve a deposit. Third-party products can be published only after you record and verify the resale authorization.</div>`;
};

// ---- Products ----
ADM.products = async box => {
  const [list, cats] = await Promise.all([api('/admin/products'), api('/admin/categories')]);
  const authCell = p => p.section === 'own' ? '<span class="tiny">Not required</span>' : p.auth_verified ? st('approved').replace('Approved', 'Verified') : '<span class="st pending">Not verified</span>';
  const withP = cats.filter(c => list.some(p => p.category_id === c.id)), empty = cats.filter(c => !withP.includes(c));
  const row = p => `<tr><td data-l="Product"><b>${esc(p.name)}</b>${p.plan ? ` <span class="tag blue">${esc(p.plan)}</span>` : ''}<div class="tiny">${esc([p.duration, p.credits && p.credits + ' credits'].filter(Boolean).join(' · '))}</div></td><td data-l="Section">${SECTION_SHORT[p.section]}</td><td data-l="Price" class="num"><b>${usd(p.price_cents)}</b></td><td data-l="Status">${st(p.status)}</td><td data-l="Authorization">${authCell(p)}</td><td data-l=""><div class="row nowrap"><button class="btn sm" data-edit="${p.id}">Edit</button><button class="btn sm ghost" data-dup="${p.id}">Duplicate</button></div></td></tr>`;
  box.innerHTML = `<div class="row between mb"><h2>Product catalog</h2><button class="btn pri" id="addP">Add product</button></div>
  <p class="muted small mb">${list.length} products in ${withP.length} brands. Customers see only Published products; authorized subscriptions and credit packages also need a verified authorization.</p>
  ${withP.map(c => `<section class="bblock">
    <div class="bhead">${logo(c.logo, c.name)}<div class="grow"><h3>${esc(c.name)}</h3><span class="tiny">${(n => n + (n === 1 ? ' product' : ' products'))(list.filter(p => p.category_id === c.id).length)}</span></div><button class="btn sm" data-addto="${c.id}">Add to ${esc(c.name)}</button></div>
    <div class="tbl"><table class="stack"><thead><tr><th>Product</th><th>Section</th><th>Price</th><th>Status</th><th>Authorization</th><th></th></tr></thead><tbody>
    ${list.filter(p => p.category_id === c.id).map(row).join('')}</tbody></table></div></section>`).join('')}
  ${empty.length ? `<div class="soon"><span class="muted small">Brands with no products yet</span><div class="chips wrapchips">${empty.map(c => `<button class="chip" data-addto="${c.id}">${logo(c.logo, c.name)}Add to ${esc(c.name)}</button>`).join('')}</div></div>` : ''}`;
  $('#addP').addEventListener('click', () => productEditor(null, cats));
  box.addEventListener('click', e => {
    const ed = e.target.closest('[data-edit]'), du = e.target.closest('[data-dup]'), at = e.target.closest('[data-addto]');
    if (ed) productEditor(list.find(p => p.id === Number(ed.dataset.edit)), cats);
    if (du) { const o = list.find(p => p.id === Number(du.dataset.dup)); productEditor(null, cats, { ...o, name: o.name + ' (copy)', status: 'draft', auth_verified: 0 }); }
    if (at) productEditor(null, cats, { category_id: Number(at.dataset.addto) });
  });
};
function productEditor(p, cats, preset = {}) {
  const v = p || { section: 'own', status: 'draft', category_id: cats[0]?.id, ...preset };
  const opt = (val, cur, label) => `<option value="${esc(val)}" ${String(val) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  openModal(`
  <div class="row between mb"><h2>${p ? 'Edit product' : preset.name ? 'Duplicate product' : 'Add product'}</h2><button class="btn sm ghost" data-close>Close</button></div>
  <form class="stack" id="pForm">
    <div class="grid g2">
      <label class="f">Product name<input name="name" id="e_name" required maxlength="120" value="${esc(v.name)}"></label>
      <label class="f">Plan (e.g. Pro, Ultra, 5X — shown as a badge)<input name="plan" id="e_plan" maxlength="80" value="${esc(v.plan)}"></label>
      <label class="f">Category<select name="category_id" id="e_cat">${cats.map(c => opt(c.id, v.category_id, c.name)).join('')}</select></label>
      <label class="f">Section<select name="section" id="e_sec">${Object.entries(SECTIONS).map(([k, n]) => opt(k, v.section, n)).join('')}</select></label>
      <label class="f">Status<select name="status" id="e_status">${['draft', 'published', 'archived'].map(k => opt(k, v.status, STATUS_LABEL[k])).join('')}</select></label>
      <label class="f">Price in USD (leave empty for "Contact for pricing")<input name="price" id="e_price" type="number" min="0" step="0.01" value="${v.price_cents == null ? '' : v.price_cents / 100}"></label>
      <label class="f">Duration<input name="duration" id="e_dur" maxlength="60" value="${esc(v.duration)}" placeholder="1 month"></label>
      <label class="f">Credits (if any)<input name="credits" id="e_cred" maxlength="60" value="${esc(v.credits)}"></label>
      <label class="f">Warranty (exact terms; leave empty if none)<input name="warranty" id="e_war" maxlength="300" value="${esc(v.warranty)}"></label>
    </div>
    <label class="f">Access type — exactly what the buyer receives (e.g. code, seat, account, platform access)<input name="access_type" id="e_acc" required maxlength="300" value="${esc(v.access_type)}"></label>
    <label class="f">Description<textarea name="description" id="e_desc" maxlength="1500">${esc(v.description)}</textarea></label>
    <div class="grid g2">
      <label class="f">Offer label (shows in Special offers)<input name="offer_label" id="e_offer" maxlength="60" value="${esc(v.offer_label)}"></label>
      <label class="f">Sort order<input name="sort" id="e_sort" type="number" value="${esc(v.sort ?? 0)}"></label>
    </div>
    <div class="row"><label class="check"><input type="checkbox" name="featured" id="e_feat" ${v.featured ? 'checked' : ''}>Featured</label><label class="check"><input type="checkbox" name="popular" id="e_pop" ${v.popular ? 'checked' : ''}>Popular</label></div>
    <p class="err"></p>
    <button class="btn pri" type="submit">Save product</button>
  </form>
  ${p && p.section !== 'own' ? `
  <form class="panel stack mt" id="authForm2">
    <h3>Resale authorization</h3>
    <p class="muted small">Record the official reseller, partner or affiliate program that allows you to sell this product. It can't be published until this is verified.</p>
    <label class="f">Program name<input name="program" id="e_prog" maxlength="160" value="${esc(v.auth_program)}" placeholder="Official reseller / partner program"></label>
    <label class="f">Reference (agreement or partner ID)<input name="reference" id="e_ref" maxlength="160" value="${esc(v.auth_reference)}"></label>
    <label class="f">Internal notes<textarea name="notes" id="e_notes" maxlength="1000">${esc(v.auth_notes)}</textarea></label>
    <label class="check"><input type="checkbox" name="verified" id="e_ver" ${v.auth_verified ? 'checked' : ''}>I've confirmed in writing that the provider permits this resale, and that the items are genuine and redeemable</label>
    ${v.auth_verified_at ? `<p class="tiny">Verified ${when(v.auth_verified_at)}</p>` : ''}
    <p class="err"></p><button class="btn" type="submit">Save authorization</button>
  </form>` : p ? '' : '<p class="notice mt">For authorized subscriptions or credit packages: save as Draft first, then reopen the product to record and verify the authorization.</p>'}`,
  (m, close) => {
    onSubmit($('#pForm', m), async d => {
      await api('/admin/products' + (p ? '/' + p.id : ''), { method: p ? 'PUT' : 'POST', body: d });
      close(); toast('Product saved', 'good'); await loadProducts(); reloadAdmin();
    });
    onSubmit($('#authForm2', m), async d => {
      await api(`/admin/products/${p.id}/authorization`, { method: 'POST', body: d });
      close(); toast('Authorization saved', 'good'); await loadProducts(); reloadAdmin();
    });
  });
}

// ---- Categories ----
ADM.categories = async box => {
  const cats = await api('/admin/categories');
  box.innerHTML = `<h2 class="mb">Categories</h2>
  <p class="notice mb">Upload a brand logo only if you have the brand's permission to use it (for example under a reseller or partner agreement). Otherwise the category shows initials.</p>
  <div class="grid">${cats.map(c => `
    <form class="item" data-cat="${c.id}">
      <div class="row">${logo(c.logo, c.name, true)}<div class="grow grid g2">
        <label class="f">Name<input name="name" id="c_n${c.id}" value="${esc(c.name)}" required maxlength="60"></label>
        <label class="f">Sort<input name="sort" id="c_s${c.id}" type="number" value="${c.sort}"></label></div></div>
      <label class="f">Short description<input name="blurb" id="c_b${c.id}" value="${esc(c.blurb)}" maxlength="300"></label>
      <div class="row between"><label class="check"><input type="checkbox" name="active" id="c_a${c.id}" ${c.active ? 'checked' : ''}>Visible</label>
        <div class="row"><label class="btn sm">Upload logo<input type="file" accept="image/svg+xml,image/png,image/jpeg,image/webp" class="hidden" data-logo="${c.id}"></label>
        ${c.logo ? `<button type="button" class="btn sm danger" data-rmlogo="${c.id}">Remove logo</button>` : ''}
        <button class="btn sm pri" type="submit">Save</button></div></div>
      <p class="err"></p>
    </form>`).join('')}</div>
  <form class="panel stack mt" id="newCat"><h3>Add category</h3>
    <div class="grid g2"><label class="f">Name<input name="name" id="nc_n" required maxlength="60"></label><label class="f">Sort<input name="sort" id="nc_s" type="number" value="${cats.length}"></label></div>
    <label class="f">Short description<input name="blurb" id="nc_b" maxlength="300"></label><p class="err"></p><button class="btn pri" type="submit">Add category</button></form>`;
  $$('form[data-cat]', box).forEach(f => onSubmit(f, async d => { await api('/admin/categories/' + f.dataset.cat, { method: 'PUT', body: d }); toast('Category saved', 'good'); await refreshAll(); reloadAdmin(); }));
  onSubmit($('#newCat'), async d => { await api('/admin/categories', { method: 'POST', body: d }); toast('Category added', 'good'); await refreshAll(); reloadAdmin(); });
  box.addEventListener('change', e => {
    const inp = e.target.closest('[data-logo]'); if (!inp || !inp.files[0]) return;
    const file = inp.files[0];
    if (file.size > 512 * 1024) return toast('Logo must be 512 KB or smaller', 'bad');
    const r = new FileReader();
    r.onload = async () => { try { await api(`/admin/categories/${inp.dataset.logo}/logo`, { method: 'POST', body: { dataUrl: r.result } }); toast('Logo uploaded', 'good'); await refreshAll(); reloadAdmin(); } catch (err) { toast(err.message, 'bad'); } };
    r.readAsDataURL(file);
  });
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-rmlogo]'); if (!b) return;
    await api(`/admin/categories/${b.dataset.rmlogo}/logo`, { method: 'POST', body: { remove: true } }); await refreshAll(); reloadAdmin();
  });
};

// ---- Orders ----
ADM.orders = async box => {
  const list = await api('/admin/orders');
  let f = 'open';
  const draw = () => {
    const rows = list.filter(o => f === 'all' || (f === 'open' ? ['pending_payment', 'paid', 'processing'].includes(o.status) : o.status === f));
    box.innerHTML = `<h2 class="mb">Orders</h2>
    <div class="chips mb" id="oF">${[['open', 'Open'], ['pending_payment', 'Awaiting payment'], ['paid', 'Paid'], ['processing', 'Processing'], ['delivered', 'Delivered'], ['refunded', 'Refunded'], ['cancelled', 'Cancelled'], ['all', 'All']].map(([k, n]) => `<button class="chip ${f === k ? 'on' : ''}" data-f="${k}">${n}</button>`).join('')}</div>
    ${rows.length ? `<div class="tbl"><table class="stack"><thead><tr><th>Order</th><th>Customer</th><th>Product</th><th>Amount</th><th>Method</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map(o => `<tr><td data-l="Order"><code>${esc(o.code)}</code><div class="tiny">${when(o.created_at)}</div></td><td data-l="Customer">${esc(o.customer)}<div class="tiny">${esc(o.email)}${o.telegram ? ' · @' + esc(o.telegram) : ''}</div></td><td data-l="Product">${esc(o.snapshot.name)}</td><td data-l="Amount" class="num">${usd(o.amount_cents)}</td><td data-l="Method">${o.method === 'wallet' ? 'Wallet' : 'Telegram'}</td><td data-l="Status">${st(o.status)}</td><td data-l="">${o.status !== 'refunded' ? `<button class="btn sm" data-o="${o.id}">Manage</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">No orders here.</div>'}`;
  };
  draw();
  box.onclick = e => {
    const c = e.target.closest('[data-f]'); if (c) { f = c.dataset.f; draw(); return; }
    const b = e.target.closest('[data-o]'); if (!b) return;
    const o = list.find(x => x.id === Number(b.dataset.o));
    const flow = o.method === 'wallet' ? ['paid', 'processing', 'delivered'] : ['pending_payment', 'paid', 'processing', 'delivered', 'cancelled'];
    openModal(`<div class="row between mb"><h2>Order ${esc(o.code)}</h2><button class="btn sm ghost" data-close>Close</button></div>
      <dl class="specs mb"><div><dt>Product</dt><dd>${esc(o.snapshot.name)}</dd></div><div><dt>Customer</dt><dd>${esc(o.customer)} (${esc(o.email)})</dd></div><div><dt>Amount</dt><dd>${usd(o.amount_cents)} · ${o.method}</dd></div></dl>
      ${o.method === 'telegram' && o.status === 'pending_payment' ? '<p class="notice warn mb">Mark as Paid only after you have confirmed the payment yourself.</p>' : ''}
      <form class="stack" id="oForm"><label class="f">Status<select name="status" id="o_st">${flow.map(k => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${STATUS_LABEL[k]}</option>`).join('')}</select></label>
      <label class="f">Delivery details (visible to the customer)<textarea name="delivery_note" id="o_note" maxlength="2000">${esc(o.delivery_note)}</textarea></label>
      <p class="err"></p><button class="btn pri" type="submit">Update order</button></form>`,
      (m, close) => onSubmit($('#oForm', m), async d => { await api('/admin/orders/' + o.id, { method: 'PATCH', body: d }); close(); toast('Order updated', 'good'); reloadAdmin(); }));
  };
};

// ---- Deposits ----
ADM.deposits = async box => {
  const list = await api('/admin/deposits');
  const admin = can('*');
  box.innerHTML = `<h2 class="mb">Deposits</h2><p class="muted small mb">Approve only after you have found the payment in your own account. Approving adds the amount to the customer's wallet.</p>
  ${list.length ? `<div class="grid">${list.map(d => `<div class="item">
    <div class="row between"><div><b class="price ask">${usd(d.amount_cents)}</b> <span class="muted small">via ${esc(d.method)}</span></div>${st(d.status)}</div>
    <div class="small">${esc(d.customer)} · ${esc(d.email)} · ${when(d.created_at)}</div>
    <div class="small">Transaction ID: <code>${esc(d.txid)}</code></div>
    ${d.note ? `<div class="small muted">Customer note: ${esc(d.note)}</div>` : ''}
    ${d.status === 'pending' && admin ? `<div class="row"><input placeholder="Note to customer (required to reject)" data-n="${d.id}" id="dn${d.id}" maxlength="500"><button class="btn sm ok" data-a="approve" data-id="${d.id}">Approve</button><button class="btn sm danger" data-a="reject" data-id="${d.id}">Reject</button></div>`
      : d.admin_note ? `<div class="small muted">Note: ${esc(d.admin_note)}</div>` : ''}</div>`).join('')}</div>` : '<div class="empty">No deposit requests yet.</div>'}`;
  box.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const id = b.dataset.id, a = b.dataset.a;
    if (a === 'approve' && !confirmInline(b, 'Confirm approve')) return;
    b.disabled = true;
    try { await api(`/admin/deposits/${id}/${a}`, { method: 'POST', body: { admin_note: $('#dn' + id).value } }); toast(a === 'approve' ? 'Deposit approved and credited' : 'Deposit rejected', 'good'); reloadAdmin(); }
    catch (err) { toast(err.message, 'bad'); b.disabled = false; }
  };
};
// Two-click confirmation without window.confirm
const confirmInline = (btn, label) => { if (btn.dataset.armed) return true; btn.dataset.armed = '1'; const t = btn.textContent; btn.textContent = label; setTimeout(() => { delete btn.dataset.armed; btn.textContent = t; }, 3000); return false; };

// ---- Refunds ----
ADM.refunds = async box => {
  const list = await api('/admin/refunds');
  const admin = can('*');
  box.innerHTML = `<h2 class="mb">Refunds</h2>
  ${list.length ? `<div class="grid">${list.map(r => `<div class="item">
    <div class="row between"><div><b>${esc(r.product)}</b> <code>${esc(r.order_code)}</code></div>${st(r.status)}</div>
    <div class="small">${esc(r.customer)} · ${esc(r.email)} · ${usd(r.amount_cents)} via ${esc(r.method)} · ${when(r.created_at)}</div>
    <p class="pre small">${esc(r.reason)}</p>
    ${r.status === 'pending' && admin ? `
    <div class="grid g2"><input placeholder="Note to customer (required to reject)" id="rn${r.id}" maxlength="500">
      <div class="row"><label class="check"><input type="checkbox" id="rc${r.id}" ${r.method === 'wallet' ? 'checked' : ''}>Credit wallet</label><input type="number" step="0.01" min="0" max="${(r.amount_cents || 0) / 100}" value="${(r.amount_cents || 0) / 100}" id="ra${r.id}" aria-label="Refund amount"></div></div>
    <div class="row"><button class="btn sm ok" data-a="approve" data-id="${r.id}">Approve</button><button class="btn sm danger" data-a="reject" data-id="${r.id}">Reject</button></div>
    ${r.method === 'telegram' ? '<p class="tiny">Paid on Telegram: if you refund outside the site, untick Credit wallet so it isn\'t refunded twice.</p>' : ''}`
    : r.admin_note || r.credited_cents ? `<div class="small muted">${esc(r.admin_note)}${r.credited_cents ? ' · credited ' + usd(r.credited_cents) : ''}</div>` : ''}</div>`).join('')}</div>` : '<div class="empty">No refund requests yet.</div>'}`;
  box.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const id = b.dataset.id, a = b.dataset.a;
    if (a === 'approve' && !confirmInline(b, 'Confirm approve')) return;
    b.disabled = true;
    try {
      await api(`/admin/refunds/${id}/${a}`, { method: 'POST', body: { admin_note: $('#rn' + id).value, credit_wallet: $('#rc' + id)?.checked, amount: $('#ra' + id)?.value } });
      toast('Refund ' + (a === 'approve' ? 'approved' : 'rejected'), 'good'); reloadAdmin();
    } catch (err) { toast(err.message, 'bad'); b.disabled = false; }
  };
};

// ---- Customer requests ----
ADM.requests = async box => {
  const list = await api('/admin/tickets');
  box.innerHTML = `<h2 class="mb">Customer requests</h2>
  ${list.length ? `<div class="grid">${list.map(t => `<form class="item" data-t="${t.id}">
    <div class="row between"><b>${esc(t.subject)}</b>${st(t.status)}</div>
    <div class="small">${esc(t.customer)} · ${esc(t.email)}${t.telegram ? ' · @' + esc(t.telegram) : ''} · ${when(t.created_at)}</div>
    <p class="pre small">${esc(t.message)}</p>
    <label class="f">Reply<textarea name="admin_reply" id="tr${t.id}" maxlength="3000">${esc(t.admin_reply)}</textarea></label>
    <div class="row"><select name="status" id="ts${t.id}">${['open', 'answered', 'closed'].map(k => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${STATUS_LABEL[k]}</option>`).join('')}</select><button class="btn sm pri" type="submit">Save</button></div><p class="err"></p>
  </form>`).join('')}</div>` : '<div class="empty">No requests yet.</div>'}`;
  $$('form[data-t]', box).forEach(f => onSubmit(f, async d => { await api('/admin/tickets/' + f.dataset.t, { method: 'PATCH', body: d }); toast('Saved', 'good'); reloadAdmin(); }));
};

// ---- Customers ----
ADM.customers = async box => {
  const list = await api('/admin/users');
  box.innerHTML = `<h2 class="mb">Customers and roles</h2>
  <p class="muted small mb">Staff can manage orders and customer requests and view deposits and refunds. Only admins can approve money, edit products or change settings.</p>
  <div class="tbl"><table class="stack"><thead><tr><th>Name</th><th>Email</th><th>Telegram</th><th>Balance</th><th>Joined</th><th>Role</th></tr></thead><tbody>
  ${list.map(u => `<tr><td data-l="Name">${esc(u.name)}</td><td data-l="Email">${esc(u.email)}</td><td data-l="Telegram">${u.telegram ? '@' + esc(u.telegram) : ''}</td><td data-l="Balance" class="num">${usd(u.balance_cents)}</td><td data-l="Joined">${when(u.created_at)}</td>
  <td data-l="Role">${u.id === S.me.id ? esc(u.role) : `<select data-u="${u.id}" id="role${u.id}" aria-label="Role">${['customer', 'staff', 'admin'].map(r => `<option ${r === u.role ? 'selected' : ''}>${r}</option>`).join('')}</select>`}</td></tr>`).join('')}
  </tbody></table></div>`;
  box.onchange = async e => {
    const s = e.target.closest('[data-u]'); if (!s) return;
    try { await api(`/admin/users/${s.dataset.u}/role`, { method: 'PATCH', body: { role: s.value } }); toast('Role updated', 'good'); } catch (err) { toast(err.message, 'bad'); reloadAdmin(); }
  };
};

// ---- Settings ----
ADM.settings = async box => {
  const s = await api('/admin/settings');
  const F = [['site_name', 'Site name', 'input'], ['telegram', 'Telegram username (without @)', 'input'], ['binance_id', 'Binance ID (shown on the Deposit page)', 'input'], ['payment_methods', 'Payment methods (comma separated, shown on the deposit form)', 'input'],
    ['payment_instructions', 'Payment instructions shown on the deposit page (account details, wallet address, etc.)', 'textarea'],
    ['refund_policy', 'Refund policy', 'textarea'], ['about', 'About us', 'textarea'], ['terms', 'Terms and conditions', 'textarea'], ['privacy', 'Privacy policy', 'textarea']];
  box.innerHTML = `<h2 class="mb">Settings</h2><form class="stack" id="setForm">
    ${F.map(([k, l, t]) => `<label class="f">${l}${t === 'input' ? `<input name="${k}" id="s_${k}" value="${esc(s[k])}">` : `<textarea name="${k}" id="s_${k}" class="tall">${esc(s[k])}</textarea>`}</label>`).join('')}
    <p class="err"></p><button class="btn pri" type="submit">Save settings</button></form>`;
  onSubmit($('#setForm'), async d => { await api('/admin/settings', { method: 'PUT', body: d }); await refreshAll(); toast('Settings saved', 'good'); });
};

// ---- Audit ----
// Admin-only preview of unpublished products, shown with the real customer card. Nothing here can be bought.
ADM.preview = async box => {
  const [list, cats] = await Promise.all([api('/admin/products'), api('/admin/categories')]);
  const drafts = list.filter(p => p.status === 'draft');
  const withD = cats.filter(c => drafts.some(p => p.category_id === c.id));
  const shape = (p, c) => ({ ...p, category_name: c.name, logo: c.logo });
  box.innerHTML = `<div class="notice warn mb"><b>Preview only.</b> Only signed-in admins can see this page. These products are unpublished drafts: customers can't see them, and Buy Now, checkout and payment are switched off.</div>
  ${withD.length ? withD.map(c => `<section class="bblock">
    <div class="bhead">${logo(c.logo, c.name, true)}<div class="grow"><h2>${esc(c.name)}</h2><span class="muted small">${c.blurb ? esc(c.blurb) : ''}</span></div></div>
    <div class="grid g3">${drafts.filter(p => p.category_id === c.id).map(p => card(shape(p, c), true)).join('')}</div></section>`).join('')
    : '<div class="empty">No draft products to preview.</div>'}`;
};
ADM.audit = async box => {
  const list = await api('/admin/audit');
  box.innerHTML = `<h2 class="mb">Activity log</h2><div class="tbl"><table class="stack"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead><tbody>
  ${list.map(a => `<tr><td data-l="When">${when(a.created_at)}</td><td data-l="Who">${esc(a.email || '')}</td><td data-l="Action"><code>${esc(a.action)}</code></td><td data-l="Detail">${esc(a.detail)}</td></tr>`).join('')}</tbody></table></div>`;
};

// =====================================================================
// ROUTER
// =====================================================================
const ROUTES = [
  [/^$/, 'home'], [/^products$/, 'products'], [/^category\/([\w-]+)$/, 'category', ['cat']], [/^checkout\/(\d+)$/, 'checkout', ['id']],
  [/^deposit$/, 'deposit'], [/^refunds$/, 'refunds'], [/^dashboard(?:\/(\w+))?$/, 'dashboard', ['tab']], [/^admin(?:\/(\w+))?$/, 'admin', ['tab']],
  [/^claim\/([0-9a-f]{40})$/, 'claim', ['code']], [/^login$/, 'login'], [/^register$/, 'register'], [/^page\/([\w-]+)$/, 'page', ['key']],
];
const current = { view: null, params: {} };
async function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  const q = Object.fromEntries(new URLSearchParams(qs));
  let view = null, params = {};
  for (const [re, name, keys = []] of ROUTES) { const m = re.exec(path); if (m) { view = V[name]; keys.forEach((k, i) => params[k] = m[i + 1]); break; } }
  current.view = view; current.params = params;
  const app = $('#app');
  app.innerHTML = view ? view(params, q) : notFound();
  $$('nav.main a').forEach(a => a.classList.toggle('on', path.startsWith(a.dataset.nav || '~')));
  $('#nav').classList.remove('open'); $('#catDD').classList.remove('open');
  window.scrollTo(0, 0);
  if (view && view.bind) { try { await view.bind(params, q); } catch (e) { toast(e.message, 'bad'); } }
  const nm = S.site?.settings.site_name || 'delayex';
  document.title = (nm.toLowerCase() === 'delayex' ? '𝙙𝙚𝙡𝙖𝙮𝙚𝙭' : nm) + (path ? ' — ' + (path.split('/')[0].replace(/^\w/, c => c.toUpperCase())) : '');
}
async function refreshAll() {
  await Promise.all([loadSite(), loadProducts()]);
  $('#siteName').textContent = S.site.settings.site_name;
  $$('.tgName').forEach(e => e.textContent = '@' + tgHandle());
  $$('footer a.tg').forEach(a => a.href = tgLink('Hello, I need help with delayex.'));
  renderCatMenu();
}

// ---------- Boot ----------
(async () => {
  $('#yr').textContent = new Date().getFullYear();
  $('#menuBtn').addEventListener('click', () => { const o = $('#nav').classList.toggle('open'); $('#menuBtn').setAttribute('aria-expanded', o); });
  $('#catBtn').addEventListener('click', e => { e.stopPropagation(); const o = $('#catDD').classList.toggle('open'); $('#catBtn').setAttribute('aria-expanded', o); });
  document.addEventListener('click', e => { if (!e.target.closest('#catDD')) $('#catDD').classList.remove('open'); });
  try { await Promise.all([refreshAll(), loadMe()]); }
  catch { $('#app').innerHTML = '<section class="band"><div class="wrap"><div class="empty">Could not reach the server. Please refresh.</div></div></section>'; }
  addEventListener('hashchange', route);
  await route();
  $('#loader').classList.add('done');
})();
})();
