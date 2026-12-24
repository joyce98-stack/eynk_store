/* EYNK Store — shared browser code. No bundler or framework required.
 * Each HTML document owns its layout. The page initializers at the end of this
 * file use <body data-page="…"> to attach just that page's behaviour.
 */
'use strict';

// Optional split-server development: open frontend/ via http.server on :5500,
// with Next on :8000 on the same host. The hosted site just uses its own API.
const splitServer = ['127.0.0.1', 'localhost'].includes(location.hostname) && location.port === '5500';
const SERVER = splitServer ? `${location.protocol}//${location.hostname}:8000` : '';
const PAGE = document.body.dataset.page;
const params = new URLSearchParams(location.search);
const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => Array.from(parent.querySelectorAll(selector));
const byId = (id) => document.getElementById(id);
const clone = (id) => byId(id).content.firstElementChild.cloneNode(true);
const escapeMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (char) => escapeMap[char]);
const url = (value) => encodeURIComponent(String(value ?? ''));
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="images/icons.svg#${name}"></use></svg>`;
const kes = (amount) => 'KES ' + Number(amount).toLocaleString('en-KE');
const countText = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
const dataOf = (form) => Object.fromEntries(new FormData(form));
const field = (form, name) => form.elements.namedItem(name);
const ROLE_HOME = {
  owner: 'dashboard.html',
  staff: 'dashboard.html',
  customer: 'index.html',
  rider: 'my-deliveries.html',
};
const CART_KEY = 'eynk_cart_v1';
const state = { user: null, settings: null, readiness: null, categories: [], unread: 0 };
const isTeam = () => ['owner', 'staff'].includes(state.user?.role);
const isOwner = () => state.user?.role === 'owner';
const isCustomer = () => !state.user || state.user.role === 'customer';
const roleHome = () => ROLE_HOME[state.user?.role] || 'index.html';
const dateText = (value, withTime = true) =>
  value
    ? new Date(value).toLocaleString('en-KE', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Africa/Nairobi',
        ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
      })
    : '—';
const dayKey = (value) => new Date(new Date(value).getTime() + 3 * 3600000).toISOString().slice(0, 10);
const statusNames = {
  received: 'Received',
  confirmed: 'Confirmed',
  packed: 'Packed',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};
const currentPage = () => `${PAGE}.html${location.search}`;
const pageLink = (name, next) => `${name}.html${next ? '?next=' + url(next) : ''}`;

// -------- HTTP and UI primitives ------------------------------------------------
async function api(endpoint, { method = 'GET', body, signal } = {}) {
  const options = { method, credentials: 'include', cache: 'no-store', signal: signal || AbortSignal.timeout?.(65000) };
  if (body instanceof FormData) options.body = body;
  else if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(`${SERVER}/api/${endpoint}`, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error(
      error.name === 'TimeoutError'
        ? 'The request timed out. Check your connection and try again.'
        : splitServer
          ? 'Cannot reach the EYNK API. Start the server on port 8000 and refresh this page.'
          : 'Could not reach the store. Check your connection and try again.',
    );
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = new Error(
      result?.error || result?.message || `The store could not complete this request (${response.status}).`,
    );
    error.status = response.status;
    error.code = result?.code;
    throw error;
  }
  return result;
}
const post = (endpoint, body = {}) => api(endpoint, { method: 'POST', body });
const patch = (endpoint, body = {}) => api(endpoint, { method: 'PATCH', body });

function notice(message, kind = 'info') {
  const symbol = { info: 'info', success: 'circle-check', warning: 'triangle-alert', error: 'circle-x' }[kind];
  return `<div class="notice ${kind}">${icon(symbol)}<span>${esc(message)}</span></div>`;
}
function report(error, container = byId('page-status')) {
  const message = error?.message || String(error);
  if (!container) return toast(message, 'error');
  container.hidden = false;
  container.innerHTML =
    notice(message, 'error') +
    (container.id === 'page-status'
      ? '<button type="button" data-action="refresh" class="text-link ms-1 my-2">Try again</button>'
      : '');
  if (container.id === 'page-status') container.scrollIntoView({ block: 'nearest' });
}
function toast(text, kind = 'success') {
  let container = byId('toast');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast';
    container.setAttribute('role', 'status');
    document.body.append(container);
  }
  container.innerHTML = `${notice(text, kind)}<button class="icon-btn" type="button" aria-label="Dismiss">${icon('x')}</button>`;
  $('button', container).onclick = () => container.remove();
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => container.remove(), kind === 'error' ? 9000 : 4800);
}
function empty(title, text = '', href = '', action = '', symbol = 'package-open') {
  return `<div class="empty"><div class="round-icon">${icon(symbol)}</div><h2>${esc(title)}</h2>
    ${text ? `<p>${esc(text)}</p>` : ''}${href ? `<a class="btn btn-primary" href="${esc(href)}">${esc(action)} ${icon('arrow-right')}</a>` : ''}</div>`;
}
function setFields(form, values) {
  for (const input of form.elements) {
    if (!input.name || !Object.hasOwn(values, input.name) || ['password', 'file', 'radio'].includes(input.type))
      continue;
    if (input.type === 'checkbox') input.checked = Boolean(values[input.name]);
    else input.value = values[input.name] ?? '';
  }
}
function selectOptions(rows, initial, valueKey = 'id', initialValue = '') {
  return (
    `<option value="${initialValue}">${esc(initial)}</option>` +
    rows.map((row) => `<option value="${esc(row[valueKey])}">${esc(row.name)}</option>`).join('')
  );
}
// Mobile tables keep the same cells and controls. Each cell carries its own
// heading when CSS stacks the rows, so there is no separate mobile template.
function labeledTable(grid) {
  const headers = Array.from(grid.tHead.rows[0].cells, (cell) => cell.textContent);
  for (const row of grid.tBodies[0].rows) {
    Array.from(row.cells).forEach((cell, column) => {
      cell.dataset.label = headers[column] || '';
    });
  }
  return grid;
}
function table(headers, rows) {
  const grid = document.createElement('table');
  grid.className = 'table';
  grid.innerHTML = `<thead><tr>${headers.map((title) => `<th>${esc(title)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody>`;
  return labeledTable(grid).outerHTML;
}
function debounce(fn, wait = 200) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}
function tabBar(parent, callback) {
  parent.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-tab]');
    if (!btn) return;
    markTab(parent, btn.dataset.tab);
    callback(btn.dataset.tab);
  });
}
function markTab(parent, active) {
  $$('[data-tab]', parent).forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.tab === active)));
}
function rememberQuery(values) {
  const next = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) next.set(key, value);
  history.replaceState(null, '', location.pathname + (next.size ? `?${next}` : ''));
}
async function working(button, task, errorBox) {
  if (button?.getAttribute('aria-busy') === 'true') return;
  if (button) {
    button.setAttribute('aria-busy', 'true');
    button.disabled = true;
  }
  try {
    return await task();
  } catch (error) {
    if (errorBox) report(error, errorBox);
    else toast(error.message, 'error');
  } finally {
    if (button) {
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }
}
// Prevent native submission while a page is fetching its initial data. Never
// send account details as URL parameters if the API is temporarily unavailable.
document.addEventListener(
  'submit',
  (event) => {
    if (event.target.method === 'post') event.preventDefault();
  },
  true,
);
function bindForm(form, handler) {
  form.method = 'post';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.dataset.saving) return;
    const box = $('.form-feedback', form);
    if (box) box.replaceChildren();
    const body = dataOf(form);
    form.dataset.saving = 'true';
    try {
      await working(event.submitter, () => handler(body, event.submitter, form), box);
    } finally {
      delete form.dataset.saving;
    }
  });
}
function setSuccess(form, text) {
  const box = $('.form-feedback', form);
  box.innerHTML = notice(text, 'success');
  box.hidden = false;
}
function openDialog(title, content, className = '') {
  $('dialog[open]')?.close();
  const dialog = document.createElement('dialog');
  dialog.className = `popup ${className}`;
  dialog.setAttribute('aria-labelledby', 'popup-title');
  dialog.innerHTML = `<div class="popup-head"><h2 id="popup-title">${esc(title)}</h2>
    <button type="button" class="icon-btn" aria-label="Close" data-close>${icon('x')}</button></div><div class="popup-content">${content}</div>`;
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('[data-close]')) dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
function confirmAction(title, description, label, handler, destructive = false) {
  const dialog = openDialog(
    title,
    `<p>${esc(description)}</p><div class="form-feedback" role="alert"></div>
    <div class="actions justify-content-end mt-4"><button type="button" class="btn btn-outline" data-close>Back</button>
    <button type="button" data-confirm class="btn ${destructive ? 'btn-danger' : 'btn-primary'}">${esc(label)}</button></div>`,
  );
  const btn = $('[data-confirm]', dialog);
  btn.addEventListener('click', () =>
    working(
      btn,
      async () => {
        await handler();
        dialog.close();
      },
      $('.form-feedback', dialog),
    ),
  );
}
function missingPhoto(alt) {
  return `<span class="missing-img" role="img" aria-label="${esc(alt)}">${icon('cooking-pot')}<small>No photo</small></span>`;
}
function photo(path, alt, eager = false) {
  if (!path || !/^\/(?:media|images)\//.test(path)) return missingPhoto(alt);
  return `<img src="${esc(SERVER + path)}" alt="${esc(alt)}" loading="${eager ? 'eager' : 'lazy'}" data-store-photo>`;
}
document.addEventListener(
  'error',
  (event) => {
    if (event.target.matches?.('img[data-store-photo]')) event.target.outerHTML = missingPhoto(event.target.alt);
  },
  true,
);

// -------- Shared navigation, account and cart entry points ------------------------
const consoleLinks = [
  ['dashboard', 'Dashboard', 'layout-grid'],
  ['quick-add', 'Quick add', 'camera'],
  ['products', 'Products', 'box'],
  ['categories', 'Categories', 'tags'],
  ['orders', 'Orders', 'package'],
  ['deliveries', 'Deliveries', 'truck'],
  ['pricing', 'Pricing', 'tag', true],
  ['customers', 'Customers', 'users-round', true],
  ['reports', 'Reports', 'chart-column', true],
  ['staff', 'Staff', 'user-round-cog', true],
  ['settings', 'Settings', 'settings', true],
];
function brand() {
  return `<a class="brand" href="index.html" aria-label="EYNK Store home"><img src="images/eynk.svg" alt="" width="46" height="43">
    <span>EYNK<small>STORE</small></span></a>`;
}
function shopLink(category) {
  return `shop.html?category=${url(category.slug)}`;
}
function searchBox() {
  return `<form class="search-control header-search" role="search" action="shop.html">
    <button aria-label="Search" type="submit">${icon('search')}</button>
    <input type="search" placeholder="Search kitchenware…" aria-label="Search kitchenware" name="q" value="${PAGE === 'shop' ? esc(params.get('q')) : ''}">
  </form>`;
}
function accountLinks() {
  if (!state.user)
    return `<a class="user-link" href="${['cart', 'product', 'shop', 'checkout'].includes(PAGE) ? pageLink('sign-in', currentPage()) : 'sign-in.html'}">${icon('user-round')}<span>Sign in</span></a>`;
  const links = isCustomer()
    ? ['myorders', 'My orders', 'package']
    : isTeam()
      ? ['dashboard', 'Dashboard', 'layout-grid']
      : ['my-deliveries', 'My deliveries', 'truck'];
  return `<a class="alerts-link" href="notifications.html" title="Notifications" aria-label="Notifications">${icon('bell')}<b class="bubble" data-unread hidden></b></a>
    <details class="nav-dropdown account-menu"><summary class="user-link">${icon('user-round')}<span>${esc(state.user.name.split(' ')[0])}</span>${icon('chevron-down')}</summary>
      <div class="dropdown-card"><strong>${esc(state.user.name)}</strong><small>${esc(state.user.email)}</small>
        <a href="${links[0]}.html">${icon(links[2])} ${links[1]}</a>
        <a href="account.html">${icon('user-round')} My account</a>
        <a href="change-password.html">${icon('key-round')} Change password</a>
        <button data-action="logout" type="button">${icon('log-out')} Log out</button>
      </div>
    </details>`;
}
function cartButton() {
  return `<button type="button" class="cart-button" data-action="cart" aria-label="Open cart">
    <span class="bag">${icon('shopping-bag')}<b class="bubble" data-cart-count>${cartCount()}</b></span><span>Cart</span></button>`;
}
function consoleMenu() {
  return consoleLinks
    .filter((link) => !link[3] || isOwner())
    .map(([key, label, symbol]) => {
      const active =
        PAGE === key ||
        (PAGE === 'order-detail' && key === 'orders') ||
        (PAGE === 'product-edit' && key === 'products');
      return `<a href="${key}.html" ${active ? 'aria-current="page"' : ''}>${icon(symbol)}${label}</a>`;
    })
    .join('');
}
function shopMenu() {
  const inShop = PAGE === 'product' || (PAGE === 'shop' && !params.get('sale') && !params.get('category'));
  return `<a href="index.html" ${PAGE === 'index' ? 'aria-current="page"' : ''}>Home</a>
    <a href="shop.html" ${inShop ? 'aria-current="page"' : ''}>Shop all</a>
    <details class="nav-dropdown category-menu"><summary ${params.has('category') ? 'class="current"' : ''}>Categories ${icon('chevron-down')}</summary>
      <div class="dropdown-card">${state.categories.map((c) => `<a href="${shopLink(c)}">${esc(c.name)} ${icon('chevron-right')}</a>`).join('') || '<a href="shop.html">Browse the shop</a>'}</div>
    </details>
    <a href="shop.html?sale=1" ${params.get('sale') ? 'aria-current="page"' : ''}>On sale</a>
    <a href="index.html#delivery" class="nav-delivery">Delivery</a>`;
}
function paymentTerms() {
  if (!state.settings) return '';
  const percent = state.settings.depositPercent;
  if (percent === 0) return 'Pay with M-Pesa or on delivery.';
  if (percent === 100) return 'Pay in full with M-Pesa when placing your order.';
  return `Pay a ${percent}% deposit via M-Pesa and the balance on delivery.`;
}
function renderHeader() {
  const s = state.settings;
  const team = isTeam() && !['index', 'shop', 'product'].includes(PAGE);
  const rider = state.user?.role === 'rider';
  const management = team || rider;
  const onDuty = state.user && !state.user.mustChangePassword;
  const contact = s?.whatsapp
    ? `<a href="https://wa.me/${url(s.whatsapp)}" target="_blank" rel="noreferrer">${icon('message-circle')} WhatsApp us</a>`
    : '';
  const noticeText = s?.depositPercent ? `${s.depositPercent}% deposit via M-Pesa` : 'Pay with M-Pesa';
  const utility = `<div class="topbar"><div class="wrap top-inner">
    <div><a href="index.html#delivery">${icon('truck')} Delivery across Kenya</a><i></i><span>${icon('smartphone')} ${noticeText}</span></div>
    <div><a href="${isTeam() ? 'orders.html' : 'myorders.html'}">${icon('package')} ${isTeam() ? 'Store orders' : state.user ? 'My orders' : 'Track order'}</a>${contact ? '<i></i>' + contact : ''}</div>
  </div></div>`;
  byId('site-header').innerHTML = `${management ? '' : utility}
    <div class="wrap navbar-row">
      <button class="icon-btn mobile-toggle" data-action="menu" type="button" aria-label="Open menu">${icon('menu')}</button>
      ${brand()}
      ${management ? `<div class="role-title">${team ? 'Store console' : 'My deliveries'}<span class="pill">${esc(state.user.role)}</span></div>` : `<nav class="main-nav" aria-label="Main menu">${shopMenu()}</nav>`}
      <div class="nav-tools">
        ${!management ? searchBox() + `<button type="button" class="icon-btn mobile-search" data-action="search" aria-label="Search products">${icon('search')}</button>` : ''}
        ${management && onDuty ? `<a class="view-store" href="${rider ? 'my-deliveries.html' : 'shop.html'}">${rider ? 'My deliveries' : 'View shop'} ${icon('arrow-up-right')}</a>` : ''}
        ${accountLinks()}
        ${!management && !isCustomer() ? `<a class="text-link" href="${roleHome()}">Dashboard</a>` : ''}
        ${!management && isCustomer() ? cartButton() : ''}
      </div>
    </div>
    ${team && onDuty ? `<div class="console-row"><nav class="wrap console-tabs" aria-label="Store console">${consoleMenu()}</nav></div>` : ''}`;
  const selected = $('.console-tabs a[aria-current]');
  if (selected) {
    const strip = selected.parentElement;
    strip.scrollLeft =
      selected.getBoundingClientRect().left -
      strip.getBoundingClientRect().left -
      (strip.clientWidth - selected.offsetWidth) / 2;
  }
  updateUnread();
  $$('.nav-dropdown').forEach((drop) =>
    drop.addEventListener('toggle', () => {
      if (drop.open)
        $$('.nav-dropdown[open]')
          .filter((d) => d !== drop)
          .forEach((d) => (d.open = false));
    }),
  );
  $$('.header-search').forEach((form) =>
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      location.href = `shop.html?q=${url(field(form, 'q').value.trim())}`;
    }),
  );
}
function renderFooter() {
  const s = state.settings;
  byId('site-footer').innerHTML = `<div class="wrap">
    <div class="footer-grid">
      <div class="footer-about">${brand()}<p>Kitchenware, cookware and electronics for everyday cooking. From Nairobi to your kitchen.</p></div>
      <nav aria-label="Browse"><h3>Shop</h3><a href="shop.html">All products</a><a href="index.html#categories">Categories</a><a href="shop.html?sale=1">On sale</a><a href="cart.html">Your cart</a></nav>
      <nav aria-label="Help"><h3>Customer care</h3><a href="index.html#delivery">Delivery &amp; payment</a><a href="myorders.html">Track order</a><a href="account.html">My account</a>
      <a href="${isTeam() ? 'dashboard.html' : 'sign-in.html?next=dashboard.html'}">Store team sign-in</a></nav>
      <div class="footer-info"><h3>Contact us</h3>
        ${s?.location ? `<span>${icon('map-pin')} ${esc(s.location)}</span>` : ''}
        ${s?.openingHours ? `<span>${icon('clock-3')} ${esc(s.openingHours)}</span>` : ''}
        ${s?.phone ? `<a href="tel:${esc(s.phone.replace(/\D/g, ''))}">${icon('phone')} ${esc(s.phone)}</a>` : ''}
        ${s?.whatsapp ? `<a href="https://wa.me/${url(s.whatsapp)}" target="_blank" rel="noreferrer">${icon('message-circle')} WhatsApp us</a>` : ''}
      </div>
    </div>
    <div class="footer-end"><span>© ${new Date().getFullYear()} ${esc(s?.storeName || 'EYNK Store')} · Prices in KES</span><span>${esc(paymentTerms())}</span></div>
  </div>`;
}
function updateUnread(unread = state.unread) {
  state.unread = unread;
  $$('[data-unread]').forEach((node) => {
    node.textContent = unread > 99 ? '99+' : unread;
    node.hidden = node.classList.contains('bubble') && !unread;
  });
}
function mobileMenu() {
  const myAccount = state.user
    ? `<div class="mobile-account"><strong>${esc(state.user.name)}</strong><span>${esc(state.user.email)}</span></div>`
    : '';
  let links = isTeam()
    ? consoleMenu()
    : state.user?.role === 'rider'
      ? '<a href="my-deliveries.html">My deliveries</a>'
      : `${shopMenu()}<a href="myorders.html">${state.user ? 'My orders' : 'Track order'}</a><a href="cart.html">Cart (${cartCount()})</a>`;
  if (!isCustomer()) links += '<a href="shop.html">View shop</a>';
  const account = state.user
    ? `<a href="notifications.html">Notifications (${state.unread})</a><a href="account.html">Account</a><button type="button" data-action="logout">${icon('log-out')} Log out</button>`
    : '<a href="sign-in.html">Sign in</a><a href="register.html">Create account</a>';
  openDialog('Menu', `${myAccount}<nav class="mobile-links">${links}${account}</nav>`, 'drawer menu-drawer');
}
function openSearch() {
  const dialog = openDialog(
    'Search the shop',
    `${searchBox()}<div id="search-suggestions" class="suggestions"></div>`,
    'search-popup',
  );
  const input = $('input', dialog);
  input.focus();
  const box = $('#search-suggestions', dialog);
  const suggest = debounce(async () => {
    const q = input.value.trim();
    if (!q) {
      box.replaceChildren();
      return;
    }
    try {
      const { products } = await api(`products?limit=5&q=${url(q)}`);
      if (input.value.trim() !== q) return;
      box.innerHTML =
        products
          .map(
            (product) => `<a href="product.html?id=${product.id}" class="mini-product">
        ${photo(product.image, product.name)}<strong>${esc(product.name)}</strong><span>${kes(product.unitPrice)}</span></a>`,
          )
          .join('') || '<p class="hint">No matching products.</p>';
    } catch (error) {
      report(error, box);
    }
  });
  input.addEventListener('input', suggest);
}
function routeAllowed() {
  const required = document.body.dataset.roles;
  if (!required) return true;
  const status = byId('page-status');
  const next = currentPage();
  if (!state.user) {
    status.innerHTML = `<section class="empty access"><div class="round-icon">${icon('user-round')}</div><h1>Sign in to continue</h1>
      <p>${PAGE === 'checkout' ? 'Sign in or create your account to check out. Your cart will stay saved.' : 'Use your EYNK account to access this page.'}</p>
      <div class="actions"><a class="btn btn-primary" href="${pageLink('sign-in', next)}">Sign in</a>
      ${required.includes('customer') || required === '*' ? `<a class="btn btn-outline" href="${pageLink('register', next)}">Create account</a>` : ''}</div></section>`;
    return false;
  }
  if (state.user.mustChangePassword && PAGE !== 'change-password') {
    location.replace(pageLink('change-password', next));
    return false;
  }
  if (required !== '*' && !required.split(' ').includes(state.user.role)) {
    status.innerHTML = empty(
      'Restricted area',
      `This page isn’t available to your ${state.user.role} account.`,
      roleHome(),
      'Back to your home',
      'lock-keyhole',
    );
    return false;
  }
  status.replaceChildren();
  status.hidden = true;
  byId('main').hidden = false;
  return true;
}

document.addEventListener('click', (event) => {
  $$('.nav-dropdown[open]')
    .filter((drop) => !drop.contains(event.target))
    .forEach((drop) => (drop.open = false));
  const el = event.target.closest('[data-action]');
  if (!el) return;
  switch (el.dataset.action) {
    case 'menu':
      mobileMenu();
      break;
    case 'search':
      openSearch();
      break;
    case 'cart':
      openCart();
      break;
    case 'logout':
      $('dialog[open]')?.close();
      working(el, async () => {
        await post('auth/logout');
        location.replace('index.html');
      });
      break;
    case 'refresh':
      location.reload();
      break;
    case 'print':
      window.print();
      break;
    case 'new-category':
      newCategoryDialog();
      break;
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') $$('.nav-dropdown[open]').forEach((drop) => (drop.open = false));
});
// Back/forward restores must recheck authentication and basket contents.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});

// -------- Catalogue and product cards ------------------------------------------
const productsById = new Map();
function cacheProducts(items) {
  items.forEach((p) => productsById.set(p.id, p));
  return items;
}
async function catalogue(query = {}) {
  const qs = new URLSearchParams(query);
  qs.set('limit', '500');
  let result = [];
  let more;
  do {
    qs.set('offset', result.length);
    const { products } = await api(`products?${qs}`);
    result = result.concat(products);
    more = products.length === 500;
  } while (more);
  return cacheProducts(result);
}
function priceMarkup(p) {
  return `<strong>${kes(p.unitPrice)}</strong>${p.onSale ? `<s>${kes(p.price)}</s>` : ''}`;
}
function stockMarkup(product) {
  const label = !product.inStock
    ? 'Out of stock'
    : product.lowStock
      ? `Only ${product.availableStock} left`
      : 'In stock';
  return `<span class="stock ${!product.inStock ? 'sold-out' : product.lowStock ? 'low' : ''}">${label}</span>`;
}
function saleTag(p) {
  return !p.onSale ? '' : `<span class="sale-tag">−${Math.round(((p.price - p.unitPrice) / p.price) * 100)}%</span>`;
}
function productCard(p) {
  return `<article class="product-card">
    <a class="product-image" href="product.html?id=${p.id}">${photo(p.image, p.name)}${saleTag(p)}</a>
    <div class="card-copy"><a class="product-group" href="${shopLink({ slug: p.categorySlug })}">${esc(p.categoryName)}</a>
      <h3><a href="product.html?id=${p.id}">${esc(p.name)}</a></h3>
      <div class="price">${priceMarkup(p)}</div>
      <div class="card-bottom">${stockMarkup(p)}
        <button type="button" class="add-btn" title="Add to cart" aria-label="Add ${esc(p.name)} to cart" data-add="${p.id}" ${p.inStock ? '' : 'disabled'}>${icon('shopping-bag')} Add</button>
      </div>
    </div>
  </article>`;
}
function miniProduct(name, image, hint, end = '') {
  return `<div class="mini-product"><div class="mini-photo">${photo(image, name)}</div><div><b>${esc(name)}</b><small>${esc(hint)}</small></div>${end}</div>`;
}
function quickView(p) {
  const dialog = openDialog(
    'Shop this kitchen',
    `<div class="quick-view"><div class="product-image">${saleTag(p)}${photo(p.image, p.name, true)}</div>
    <div><p class="product-group">${esc(p.categoryName)}</p><h2>${esc(p.name)}</h2>
    <div class="price">${priceMarkup(p)}</div>${stockMarkup(p)}
    <button class="btn btn-primary w-100" type="button" data-add="${p.id}" ${p.inStock ? '' : 'disabled'}>${icon('shopping-bag')} Add to cart</button>
    <a href="product.html?id=${p.id}" class="arrow-link">View details ${icon('arrow-right')}</a></div></div>`,
    'product-popup',
  );
  dialog.querySelector('[data-close]').focus();
}
function renderDepartments(products) {
  const grid = byId('departments');
  grid.replaceChildren();
  const covers = new Set([
    'kitchen-electronics',
    'cookware',
    'knives-and-utensils',
    'dining-and-serving',
    'storage-and-organisation',
    'bakeware',
  ]);
  const live = state.categories.filter((c) => c.productCount > 0);
  for (const c of live) {
    const link = clone('department-template');
    link.href = shopLink(c);
    $('span', link).textContent = c.name;
    const cover = $('.department-photo', link);
    const first = products.find((p) => p.categoryId === c.id && p.image);
    cover.innerHTML = covers.has(c.slug)
      ? `<img src="images/${c.slug}.webp" alt="" width="610" height="580">`
      : first
        ? photo(first.image, '')
        : `<div class="category-icon">${icon('utensils')}</div>`;
    grid.append(link);
  }
  if (!live.length) byId('categories').hidden = true;
}
function deliveryFees(zones) {
  const box = byId('delivery-zones');
  box.innerHTML =
    `<h3>Areas &amp; delivery fees</h3>` +
    (zones.length
      ? zones
          .map((z) => {
            const threshold = z.freeAbove || state.settings?.freeDeliveryAbove;
            return `<div class="fee-row"><div><strong>${esc(z.name)}</strong>
      <small>${esc(z.eta)}</small>${threshold && z.fee ? `<small class="sage">Free from ${kes(threshold)}</small>` : ''}</div>
      <b>${z.fee ? kes(z.fee) : 'Free'}</b></div>`;
          })
          .join('')
      : '<p>There are no delivery areas available yet.</p>');
}
async function initHome() {
  api('delivery-zones')
    .then(({ zones }) => deliveryFees(zones))
    .catch((error) => report(error, byId('delivery-zones')));
  const products = await catalogue();
  renderDepartments(products);
  $$('.product-tag').forEach((button) => {
    const match = products.find((product) => product.slug.includes(button.dataset.match));
    if (!match) return;
    button.hidden = false;
    button.setAttribute('aria-label', `Quick view: ${match.name}`);
    button.title = `${match.name} · ${kes(match.unitPrice)}`;
    button.addEventListener('click', () => quickView(match));
  });
  function collection(sort) {
    const items =
      sort === 'sale'
        ? products.filter((p) => p.onSale)
        : sort === 'newest'
          ? products.slice().sort((a, b) => b.id - a.id)
          : products;
    const title = { featured: 'Featured products', newest: 'New arrivals', sale: 'On sale' }[sort];
    byId('shelf-title').textContent = title;
    byId('home-products').innerHTML = items.length
      ? items.slice(0, 8).map(productCard).join('')
      : empty(
          sort === 'sale' ? 'No offers right now' : 'No products yet',
          'Check back soon for more kitchen essentials.',
        );
    byId('collection-link').href =
      'shop.html' + (sort === 'sale' ? '?sale=1' : sort === 'newest' ? '?sort=newest' : '');
    $$('#collections button').forEach((btn) => btn.setAttribute('aria-pressed', btn.dataset.sort === sort));
  }
  $$('#collections button').forEach((btn) => btn.addEventListener('click', () => collection(btn.dataset.sort)));
  collection('featured');
  if (['#delivery', '#categories', '#featured'].includes(location.hash)) $(location.hash).scrollIntoView();
}
function initShop() {
  const form = byId('filters');
  const list = byId('shop-products');
  const sort = byId('sort');
  const more = byId('show-more');
  const toggle = $('.filter-toggle');
  const category = state.categories.find(
    (c) => c.slug === params.get('category') || String(c.id) === params.get('category'),
  );
  byId('category-filter').innerHTML = [{ name: 'All categories', slug: '' }, ...state.categories]
    .map(
      (c) =>
        `<label class="check-row"><input type="radio" name="category" value="${esc(c.slug)}" ${(category?.slug || '') === c.slug ? 'checked' : ''}> ${esc(c.name)}${c.productCount != null ? `<span class="number">${c.productCount}</span>` : ''}</label>`,
    )
    .join('');
  ['q', 'min', 'max'].forEach((key) => (field(form, key).value = params.get(key) || ''));
  ['sale', 'stock'].forEach((key) => (field(form, key).checked = params.get(key) === '1'));
  if (Array.from(sort.options).some((opt) => opt.value === params.get('sort'))) sort.value = params.get('sort');
  let items = [],
    shown = 12,
    request = 0;
  function draw() {
    byId('shop-count').textContent = countText(items.length, 'product');
    more.hidden = shown >= items.length;
    list.innerHTML = items.length
      ? items.slice(0, shown).map(productCard).join('')
      : empty(
          'No products found',
          'Try another search, or clear your filters.',
          'shop.html',
          'Clear filters',
          'search',
        );
  }
  async function load() {
    const id = ++request;
    const filters = dataOf(form);
    filters.q = filters.q.trim();
    const headerQuery = $('.nav-tools .header-search input');
    if (headerQuery && headerQuery !== document.activeElement) headerQuery.value = filters.q;
    const shop = $('.main-nav a[href="shop.html"]');
    const saleLink = $('.main-nav a[href="shop.html?sale=1"]');
    [shop, saleLink].forEach((link) => link?.removeAttribute('aria-current'));
    $('.category-menu summary')?.classList.toggle('current', Boolean(filters.category));
    if (!filters.category) (filters.sale ? saleLink : shop)?.setAttribute('aria-current', 'page');
    if (sort.value !== 'featured') filters.sort = sort.value;
    rememberQuery(filters);
    const selected = state.categories.find((c) => c.slug === filters.category);
    const heading = filters.q
      ? `Results for “${filters.q}”`
      : selected?.name || (filters.sale ? 'On sale' : 'Shop all products');
    byId('shop-heading').textContent = heading;
    document.title = `${heading} · EYNK Store`;
    const chips = {
      q: filters.q,
      category: selected?.name,
      min: filters.min && `From ${kes(filters.min)}`,
      max: filters.max && `To ${kes(filters.max)}`,
      stock: filters.stock && 'In stock',
      sale: filters.sale && 'On sale',
    };
    byId('active-filters').innerHTML = Object.entries(chips)
      .filter(([, value]) => value)
      .map(
        ([key, value]) =>
          `<button class="pill filter-pill" data-remove-filter="${key}" aria-label="Remove ${esc(value)}">${esc(value)} ${icon('x')}</button>`,
      )
      .join('');
    more.hidden = true;
    byId('shop-count').textContent = 'Checking products…';
    if (filters.max && +filters.min > +filters.max) {
      list.innerHTML = notice('Maximum price should be at least the minimum price.', 'warning');
      byId('shop-count').textContent = '';
      return;
    }
    const { sale, stock, ...criteria } = filters;
    try {
      const found = await catalogue(criteria);
      if (id !== request) return;
      items = found.filter((p) => (!sale || p.onSale) && (!stock || p.inStock));
      shown = 12;
      draw();
    } catch (error) {
      if (id !== request) return;
      byId('shop-count').textContent = '';
      list.innerHTML =
        notice(error.message, 'error') + '<button class="btn btn-outline" data-action="refresh">Try again</button>';
    }
  }
  const schedule = debounce(load);
  form.addEventListener('input', (e) => (['number', 'search'].includes(e.target.type) ? schedule() : load()));
  sort.addEventListener('change', load);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    collapse();
    load();
  });
  form.addEventListener('reset', () =>
    setTimeout(() => {
      field(form, 'category').value = '';
      sort.value = 'featured';
      load();
    }, 0),
  );
  byId('active-filters').addEventListener('click', (e) => {
    const key = e.target.closest('button')?.dataset.removeFilter;
    if (!key) return;
    if (key === 'sale' || key === 'stock') field(form, key).checked = false;
    else field(form, key).value = '';
    load();
  });
  function collapse() {
    form.classList.remove('expanded');
    toggle.setAttribute('aria-expanded', 'false');
  }
  toggle.addEventListener('click', () =>
    toggle.setAttribute('aria-expanded', String(form.classList.toggle('expanded'))),
  );
  more.addEventListener('click', () => {
    shown += 12;
    draw();
  });
  return load();
}
function itemId() {
  const id = Number(params.get('id'));
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('No item selected. Open this page using a valid link.');
  return id;
}
async function initProduct() {
  const area = byId('product-detail');
  let p;
  try {
    p = (await api(`products/${itemId()}`)).product;
  } catch (error) {
    area.innerHTML = empty('Item unavailable', error.message, 'shop.html', 'Back to shop');
    return;
  }
  cacheProducts([p]);
  document.title = `${p.name} · EYNK Store`;
  byId('product-category').textContent = p.categoryName;
  byId('product-category').href = shopLink({ slug: p.categorySlug });
  byId('product-code').textContent = p.code;
  byId('product-name').textContent = p.name;
  byId('product-price').innerHTML = priceMarkup(p);
  byId('product-stock').innerHTML =
    stockMarkup(p) + (p.inStock && !p.lowStock ? ` <small class="muted"> · ${p.availableStock} available</small>` : '');
  byId('product-description').textContent = p.description;
  byId('payment-terms').innerHTML = icon('wallet') + esc(paymentTerms());
  function gallery(index) {
    byId('product-photo').innerHTML = photo(p.images[index], p.name, true) + saleTag(p);
    $$('#thumbnails button').forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === index)));
  }
  if (p.images.length > 1) {
    byId('thumbnails').innerHTML = p.images
      .map((path, i) => `<button type="button" aria-label="View photo ${i + 1}">${photo(path, '')}</button>`)
      .join('');
    $$('#thumbnails button').forEach((btn, i) => btn.addEventListener('click', () => gallery(i)));
  }
  gallery(0);
  const input = byId('quantity');
  const limit = Math.min(999, p.availableStock);
  input.max = limit;
  input.disabled = !p.inStock;
  function clamp(value) {
    input.value = Math.max(1, Math.min(limit, parseInt(value, 10) || 1));
    byId('qty-less').disabled = +input.value <= 1;
    byId('qty-more').disabled = +input.value >= limit;
  }
  clamp(1);
  byId('qty-less').onclick = () => clamp(+input.value - 1);
  byId('qty-more').onclick = () => clamp(+input.value + 1);
  input.addEventListener('change', () => clamp(input.value));
  for (const id of ['add-cart', 'buy-now']) {
    const btn = byId(id);
    btn.disabled = !p.inStock;
    btn.onclick = () => {
      clamp(input.value);
      addToCart(p.id, +input.value, id === 'buy-now');
    };
  }
  const related = (await catalogue({ category: p.categorySlug })).filter((x) => x.id !== p.id).slice(0, 4);
  if (related.length) {
    byId('related-section').hidden = false;
    byId('related-title').textContent = p.categoryName;
    byId('related-products').innerHTML = related.map(productCard).join('');
  }
}

// -------- Persistent cart. Only IDs and quantities live in localStorage. ----------
let basket = loadCart();
let cartVersion = 0;
let cartSnapshot;
function loadCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    return Array.isArray(saved)
      ? saved.filter(
          (line) =>
            Number.isInteger(line?.productId) &&
            line.productId > 0 &&
            Number.isInteger(line.quantity) &&
            line.quantity > 0,
        )
      : [];
  } catch {
    return [];
  }
}
function cartCount() {
  return basket.reduce((sum, line) => sum + line.quantity, 0);
}
function saveCart(lines) {
  basket = lines;
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(lines));
  } catch {
    toast('Your browser could not save the cart. Enable site storage to keep it when you leave this page.', 'warning');
  }
  $$('[data-cart-count]').forEach((el) => (el.textContent = cartCount()));
}
function addToCart(id, qty = 1, buy = false) {
  const p = productsById.get(id);
  if (!p) return;
  const current = basket.find((line) => line.productId === id)?.quantity || 0;
  if (current + qty > Math.min(999, p.availableStock)) {
    const message = `Only ${p.availableStock} available. You already have ${current} in your cart.`;
    const pop = $('dialog[open] .popup-content');
    if (pop) {
      $('.notice', pop)?.remove();
      pop.insertAdjacentHTML('beforeend', notice(message, 'warning'));
    } else toast(message, 'warning');
    return;
  }
  saveCart([...basket.filter((line) => line.productId !== id), { productId: id, quantity: current + qty }]);
  if (buy) location.assign('checkout.html');
  else openCart();
}
function cartLine(line) {
  return `<article class="cart-line" data-line="${line.productId}">
    <a class="line-img" href="product.html?id=${line.productId}">${photo(line.image, line.name, true)}</a>
    <div class="line-info">
      <div class="spread align-items-start"><a href="product.html?id=${line.productId}">${esc(line.name)}</a><strong>${kes(line.lineTotal)}</strong></div>
      <p>${kes(line.unitPrice)} each ${line.regularPrice > line.unitPrice ? `<s>${kes(line.regularPrice)}</s>` : ''}</p>
      <div class="line-actions">
        <div class="stepper">
          <button type="button" data-change="-1" aria-label="Decrease quantity" ${line.quantity === 1 ? 'disabled' : ''}>${icon('minus')}</button>
          <span>${line.quantity}</span>
          <button type="button" data-change="1" aria-label="Increase quantity" ${line.quantity >= Math.min(999, line.availableStock) ? 'disabled' : ''}>${icon('plus')}</button>
        </div>
        <button type="button" class="text-link" data-change="0">${icon('trash-2')} Remove</button>
      </div>
    </div>
  </article>`;
}
function drawCart() {
  const snap = cartSnapshot;
  const short = snap.minimumOrder - snap.itemsSubtotal;
  const warnings = snap.warnings.map((w) => notice(w, 'warning')).join('');
  const lines =
    warnings +
    (snap.lines.length
      ? snap.lines.map(cartLine).join('')
      : empty(
          'Your cart is empty',
          'Add something for your kitchen to get started.',
          'shop.html',
          'Shop all products',
          'shopping-bag',
        ));
  const minimum =
    short > 0
      ? notice(`Minimum order: ${kes(snap.minimumOrder)}. Add ${kes(short)} more to check out.`, 'warning')
      : '';
  if (PAGE === 'cart') {
    byId('cart-lines').innerHTML = lines;
    byId('cart-summary').hidden = !snap.lines.length;
    byId('cart-subtotal').textContent = kes(snap.itemsSubtotal);
    byId('cart-minimum').innerHTML = minimum;
    byId('go-checkout').classList.toggle('disabled', short > 0);
    byId('go-checkout').href = short > 0 ? 'shop.html' : 'checkout.html';
    byId('cart-content').classList.toggle('empty-layout', !snap.lines.length);
  }
  const drawer = $('dialog.cart-drawer[open] .popup-content');
  if (drawer) {
    drawer.innerHTML =
      `<div class="drawer-lines">${lines}</div>` +
      (snap.lines.length
        ? `<div class="drawer-summary"><div class="spread"><b>Items subtotal</b><strong>${kes(snap.itemsSubtotal)}</strong></div>
        <p class="hint">Delivery is calculated at checkout.</p>${minimum}
        <div class="d-flex gap-2 mt-3"><a class="btn btn-outline flex-fill" href="cart.html">View cart</a>
        <a class="btn btn-primary flex-fill" href="${short > 0 ? 'shop.html' : 'checkout.html'}">${short > 0 ? 'Shop more' : 'Checkout'} ${icon('arrow-right')}</a></div></div>`
        : '');
    $('#popup-title', drawer.parentElement).textContent = `Your cart (${cartCount()})`;
  }
}
async function refreshCart() {
  const request = ++cartVersion;
  try {
    const snap = basket.length
      ? await post('cart/validate', { items: basket })
      : { lines: [], itemsSubtotal: 0, minimumOrder: 0, warnings: [] };
    if (request !== cartVersion) return;
    cartSnapshot = snap;
    saveCart(snap.lines.map(({ productId, quantity }) => ({ productId, quantity })));
    drawCart();
  } catch (error) {
    if (request !== cartVersion) return;
    const message =
      notice(error.message, 'error') +
      '<button type="button" data-retry-cart class="btn btn-outline mt-3">Try again</button>';
    if (PAGE === 'cart') {
      byId('cart-summary').hidden = true;
      byId('cart-lines').innerHTML = message;
    }
    const drawer = $('dialog.cart-drawer[open] .popup-content');
    if (drawer) drawer.innerHTML = message;
  }
}
function openCart() {
  if (PAGE === 'cart') {
    byId('main').scrollIntoView();
    refreshCart();
    return;
  }
  openDialog(`Your cart (${cartCount()})`, '<p class="loading">Checking prices…</p>', 'drawer cart-drawer');
  refreshCart();
}
document.addEventListener('click', (event) => {
  const add = event.target.closest('[data-add]');
  if (add) return addToCart(Number(add.dataset.add));
  if (event.target.closest('[data-retry-cart]')) return refreshCart();
  const btn = event.target.closest('button[data-change]');
  if (!btn) return;
  const id = Number(btn.closest('[data-line]').dataset.line);
  const change = Number(btn.dataset.change);
  const item = basket.find((line) => line.productId === id);
  if (!item) return;
  const max = cartSnapshot?.lines.find((l) => l.productId === id)?.availableStock || 999;
  item.quantity = change === 0 ? 0 : Math.max(1, Math.min(999, max, item.quantity + change));
  saveCart(basket.filter((line) => line.quantity > 0));
  refreshCart();
});
window.addEventListener('storage', (event) => {
  if (event.key !== CART_KEY || JSON.stringify(basket) === event.newValue) return;
  basket = loadCart();
  $$('[data-cart-count]').forEach((el) => (el.textContent = cartCount()));
  if (PAGE === 'cart' || $('.cart-drawer[open]')) refreshCart();
  if (PAGE === 'checkout') location.reload();
});

// -------- checkout.html -------------------------------------------------------
function totalsMarkup(order) {
  return `<div class="totals"><div><span>Items subtotal</span><span>${kes(order.itemsSubtotal)}</span></div>
    <div><span>Delivery</span><span>${order.deliveryFee ? kes(order.deliveryFee) : 'Free'}</span></div>
    <div class="total"><b>Order total</b><strong>${kes(order.total)}</strong></div></div>`;
}
function initCheckout() {
  const form = byId('checkout-form');
  if (!basket.length) {
    form.className = '';
    form.innerHTML = empty(
      'Your cart is empty',
      'Add a product before checking out.',
      'shop.html',
      'Shop all products',
      'shopping-bag',
    );
    return;
  }
  if (!state.settings) throw new Error('Could not load payment options. Please refresh this page.');
  const settings = state.settings;
  const area = byId('co-zone');
  const confirm = byId('place-order');
  const totals = byId('checkout-totals');
  const warn = byId('checkout-warning');
  const phone = byId('co-phone');
  const mpesaPhone = byId('co-mpesa');
  const percent = settings.depositPercent;
  const hasTill = Boolean(settings.tillNumber);
  const method = settings.mpesaReady ? 'mpesa' : hasTill ? 'till' : !percent ? 'cod' : '';
  let latest = null;
  let zones = [];
  let generation = 0;
  let usingContact = true;
  phone.value = state.user.phone;
  mpesaPhone.value = state.user.phone;
  byId('co-name').value = state.user.name;
  byId('co-date').min = dayKey(Date.now());
  byId('pay-prompt').hidden = !settings.mpesaReady;
  byId('pay-till').hidden = !hasTill;
  byId('pay-cod').hidden = percent !== 0;
  byId('checkout-till').textContent = settings.tillNumber;
  byId('payment-title').textContent = percent > 0 && percent < 100 ? 'Pay your deposit' : 'Payment';
  if (method) field(form, 'paymentMethod').value = method;
  else byId('payment-options').innerHTML = notice('No payment method is available. Please contact the store.', 'error');
  const chosen = () => field(form, 'paymentMethod')?.value;
  function renderChoice() {
    const show = chosen() === 'mpesa';
    byId('prompt-details').hidden = !show;
    mpesaPhone.required = show;
    mpesaPhone.disabled = !show;
    if (!latest || !area.value) return;
    const amount = latest.depositAmount || latest.total;
    confirm.textContent =
      chosen() === 'cod' ? `Place order · ${kes(latest.total)}` : `Place order and pay ${kes(amount)}`;
  }
  phone.addEventListener('input', () => {
    if (usingContact) mpesaPhone.value = phone.value;
  });
  mpesaPhone.addEventListener('input', () => (usingContact = false));
  $$('[name=paymentMethod]', form).forEach((radio) => radio.addEventListener('change', renderChoice));
  if (method) renderChoice();

  async function quote() {
    const ticket = ++generation;
    confirm.disabled = true;
    confirm.textContent = 'Calculating…';
    latest = null;
    const zone = zones.find((z) => String(z.id) === area.value);
    byId('zone-hint').textContent = zone?.eta || '';
    warn.replaceChildren();
    totals.setAttribute('aria-busy', 'true');
    try {
      const result = await post('checkout/quote', { items: basket, zoneId: area.value || null });
      if (ticket !== generation) return;
      latest = result;
      const { depositAmount, depositPercent, total, itemsSubtotal, deliveryFee, lines, minimumOrderMet, warnings } =
        result;
      let summary = lines
        .map((line) =>
          miniProduct(
            line.name,
            line.image,
            `${line.quantity} × ${kes(line.unitPrice)}`,
            `<b>${kes(line.lineTotal)}</b>`,
          ),
        )
        .join('');
      summary += result.zone
        ? totalsMarkup(result)
        : `<div class="totals"><div><b>Items subtotal</b><b>${kes(itemsSubtotal)}</b></div><p class="hint">Choose an area to see the delivery fee and total.</p></div>`;
      if (result.zone && lines.length) {
        const pay = depositAmount || (chosen() === 'cod' ? 0 : total);
        if (depositAmount > 0)
          summary += `<div class="deposit-box">
          <div><b>Pay now (${depositPercent}% deposit)</b><b>${kes(pay)}</b></div>
          <div><span>Pay on delivery</span><span>${kes(total - pay)}</span></div></div>`;
        if (result.freeDeliveryApplied && !deliveryFee)
          summary += '<p class="sage small mt-2">Your order qualifies for free delivery.</p>';
      }
      totals.innerHTML = summary;
      if (!minimumOrderMet)
        warnings.push(`Add ${kes(result.minimumOrder - itemsSubtotal)} more to reach the minimum order.`);
      warn.innerHTML = warnings.map((message) => notice(message, 'warning')).join('');
      if (!zones.length)
        warn.innerHTML += notice('There are no active delivery areas. Contact the store for help.', 'warning');
      confirm.textContent = warnings.length ? 'Review your cart' : 'Choose your delivery area';
      if (method) renderChoice();
      confirm.disabled = !method || !lines.length || !result.zone || warnings.length > 0 || !minimumOrderMet;
    } catch (error) {
      if (ticket !== generation) return;
      totals.innerHTML =
        notice(error.message, 'error') +
        '<button class="text-link mt-2" type="button" data-action="refresh">Retry</button>';
      confirm.textContent = 'Unable to calculate total';
    } finally {
      if (ticket === generation) totals.removeAttribute('aria-busy');
    }
  }
  area.addEventListener('change', quote);
  bindForm(form, async (body) => {
    if (!latest?.zone || latest.warnings.length || !method || !latest.minimumOrderMet || !latest.lines.length)
      throw new Error('Review your cart and choose a delivery area.');
    const { order, stk } = await post('orders', {
      ...body,
      items: basket,
      zoneId: Number(body.zoneId),
      mpesaPhone: body.paymentMethod === 'mpesa' ? body.mpesaPhone.trim() : undefined,
    });
    if (stk && !stk.sent) {
      try {
        sessionStorage.setItem(`eynk-prompt-${order.id}`, stk.message);
      } catch {
        /* payment state remains on the order */
      }
    }
    saveCart([]);
    form.inert = true;
    location.replace(`order-success.html?id=${order.id}`);
  });
  return api('delivery-zones').then(async (data) => {
    zones = data.zones;
    area.innerHTML = selectOptions(
      zones.map((z) => {
        const threshold = z.freeAbove || settings.freeDeliveryAbove;
        const note = z.fee && threshold ? ` (free from ${kes(threshold)})` : '';
        return { id: z.id, name: `${z.name} — ${z.fee ? kes(z.fee) : 'Free'}${note}` };
      }),
      'Choose your delivery area…',
    );
    await quote();
  });
}

// -------- Sign-in, registration and account management --------------------------
function returnUrl() {
  const raw = params.get('next') || '';
  const match = raw.match(/^\/?([a-z][a-z0-9-]*)(?:\.html)?(\?[^#]*)?$/);
  if (!match || ['sign-in', 'register', 'forgot-password', 'change-password', 'password-reset'].includes(match[1]))
    return '';
  return `${match[1]}.html${match[2] || ''}`;
}
function signedIn(user) {
  state.user = user;
  const next = returnUrl();
  const customerOnly = /^(myorders|order|cart|checkout|shop|product)\.html/.test(next);
  const storeOnly = consoleLinks.some(([slug]) => next.startsWith(`${slug}.html`));
  const target = next && (!customerOnly || isCustomer()) && (!storeOnly || isTeam()) ? next : roleHome();
  location.replace(user.mustChangePassword ? pageLink('change-password', target) : target);
}
function checkConfirmation(password, confirmation) {
  if (password !== confirmation) throw new Error('The two passwords do not match.');
}
async function initSignIn() {
  const form = byId('sign-in-form');
  bindForm(form, async (body) => {
    const { user } = await post('auth/login', body);
    signedIn(user);
  });
  const { available } = await api('demo-info');
  if (!available) return;
  byId('demo-logins').hidden = false;
  $$('[data-demo]').forEach((button) =>
    button.addEventListener('click', () =>
      working(
        button,
        async () => {
          const { user } = await post('demo-info', { role: button.dataset.demo });
          signedIn(user);
        },
        $('.form-feedback', form),
      ),
    ),
  );
}
function initRegister() {
  bindForm(byId('register-form'), async ({ name, email, phone, password, confirm }) => {
    checkConfirmation(password, confirm);
    const { user } = await post('auth/register', { name, email, phone, password });
    signedIn(user);
  });
}
function initRecovery() {
  if (PAGE === 'forgot-password') {
    bindForm(byId('forgot-form'), async (body, btn, form) => {
      const result = await post('auth/forgot', body);
      $('.form-feedback', form).innerHTML = notice(result.message, result.emailSent ? 'success' : 'warning');
      if (result.emailSent) btn.textContent = 'Send another link';
    });
  } else if (PAGE === 'password-reset') {
    const form = byId('reset-form');
    const token = params.get('token');
    if (!token) {
      form.innerHTML = notice('Please open the full reset link in your email or request a new one.', 'warning');
      return;
    }
    bindForm(form, async ({ password, confirm }) => {
      checkConfirmation(password, confirm);
      const result = await post('auth/reset', { token, password });
      form.innerHTML = notice(result.message, 'success') + '<a href="sign-in.html" class="btn btn-primary">Sign in</a>';
      history.replaceState(null, '', location.pathname);
    });
  } else {
    byId('temporary-notice').hidden = !state.user.mustChangePassword;
    bindForm(byId('change-password-form'), async ({ currentPassword, newPassword, confirm }) => {
      checkConfirmation(newPassword, confirm);
      const result = await post('auth/change-password', { currentPassword, newPassword });
      toast(result.message);
      location.replace(returnUrl() || (isCustomer() ? 'account.html' : roleHome()));
    });
  }
}
async function initAccount() {
  const form = byId('account-form');
  setFields(form, state.user);
  byId('member-since').textContent = `Member since ${dateText(state.user.createdAt, false)}`;
  bindForm(form, async ({ name, phone }) => {
    const { user } = await patch('auth/me', { name, phone });
    state.user = user;
    setFields(form, user);
    renderHeader();
    setSuccess(form, 'Profile saved.');
  });
  if (isCustomer()) {
    const { orders } = await api('orders?limit=500');
    byId('account-stats').hidden = false;
    byId('account-total').textContent = orders.length;
    byId('account-active').textContent = orders.filter((o) => !['delivered', 'cancelled'].includes(o.status)).length;
  } else {
    byId('account-orders').href = roleHome();
    byId('account-orders').innerHTML = isTeam()
      ? `${icon('layout-grid')} Dashboard ${icon('chevron-right')}`
      : `${icon('truck')} My deliveries ${icon('chevron-right')}`;
  }
}
async function initNotifications() {
  const box = byId('notifications');
  const readAll = byId('mark-read');
  const { notifications, unread } = await api('notifications');
  updateUnread(unread);
  readAll.hidden = !unread;
  box.replaceChildren();
  if (!notifications.length)
    box.innerHTML = empty(
      'No notifications yet',
      'Order, delivery and payment updates will appear here.',
      '',
      '',
      'bell',
    );
  for (const n of notifications) {
    const row = clone('notification-template');
    row.classList.toggle('unread', !n.readAt);
    $('strong', row).textContent = n.title;
    $('.muted', row).textContent = n.body;
    $('time', row).textContent = dateText(n.createdAt);
    row.addEventListener('click', () =>
      working(row, async () => {
        if (row.classList.contains('unread')) {
          await patch('notifications', { ids: [n.id] });
          row.classList.remove('unread');
          updateUnread(Math.max(0, state.unread - 1));
          readAll.hidden = !state.unread;
        }
        if (n.orderId)
          location.href = isTeam()
            ? `order-detail.html?id=${n.orderId}`
            : isCustomer()
              ? `order.html?id=${n.orderId}`
              : `my-deliveries.html?focus=${n.orderId}`;
      }),
    );
    box.append(row);
  }
  readAll.onclick = () =>
    working(readAll, async () => {
      await patch('notifications', { all: true });
      $$('.unread', box).forEach((row) => row.classList.remove('unread'));
      updateUnread(0);
      readAll.hidden = true;
    });
}

// -------- Payment panels shared by order, order-success, order-detail and riders --
// These values are for display only. The server locks the order and computes the
// amount for every STK request, receipt and refund from completed payments.
function due(o) {
  const deposit = Math.max(0, o.depositAmount - o.amountPaid);
  const balance = Math.max(0, o.total - o.amountPaid);
  const refund = o.status === 'cancelled' ? o.amountPaid : Math.max(0, o.amountPaid - o.total);
  return { deposit, balance, now: deposit || balance, refund };
}
function paymentBadge(o) {
  const names = {
    paid: 'Paid in full',
    deposit_paid: 'Deposit paid',
    part_paid: 'Part paid',
    pending: 'Payment pending',
    unpaid: 'Not paid',
  };
  if (due(o).refund) return '<span class="pill warning">Refund due</span>';
  if (o.status === 'cancelled')
    return o.payments.some((p) => p.purpose === 'refund') ? '<span class="pill success">Refunded</span>' : '';
  const kind = ['paid', 'deposit_paid'].includes(o.paymentStatus)
    ? 'success'
    : o.paymentStatus === 'unpaid'
      ? ''
      : 'warning';
  return `<span class="pill ${kind}">${names[o.paymentStatus] || 'Not paid'}</span>`;
}
function moneySummary(o) {
  const { balance, refund } = due(o);
  return `<div class="spread"><h2 class="mb-0">Payment</h2>${paymentBadge(o)}</div>
    <div class="money-rows">
      <div><span>Order total</span><b>${kes(o.total)}</b></div>
      ${o.depositAmount ? `<div><span>Required deposit</span><b>${kes(o.depositAmount)}</b></div>` : ''}
      <div><span>Paid so far</span><b>${kes(o.amountPaid)}</b></div>
      ${
        refund
          ? `<div><strong>Refund due</strong><strong>${kes(refund)}</strong></div>`
          : `<div><strong>Balance left</strong><strong>${kes(o.status === 'cancelled' ? 0 : balance)}</strong></div>`
      }
    </div>`;
}
function paymentHistory(o) {
  const method = { mpesa: 'M-Pesa prompt', till: 'Till', cash: 'Cash', cod: 'Delivery' };
  const status = { pending: 'Pending', completed: 'Received', cancelled: 'Cancelled', failed: 'Not completed' };
  return o.payments
    .map((p) => {
      const isRefund = p.purpose === 'refund';
      const label = isRefund
        ? 'Refund'
        : `${p.purpose === 'deposit' ? 'Deposit' : 'Payment'} · ${method[p.method] || 'M-Pesa'}`;
      const code = p.reference ? ` · Code ${esc(p.reference)}` : '';
      const amount = kes(Math.abs(p.amount));
      const verify = p.method === 'till' && p.status === 'pending' && !isRefund;
      return `<div class="transaction">
      <div class="spread"><strong>${label} · ${amount}</strong><span>${isRefund ? 'Sent' : status[p.status] || ''}</span></div>
      <p class="hint">${dateText(p.createdAt)}${code}${p.method === 'mpesa' ? ' · ' + esc(p.phone) : ''}${p.confirmedByName ? ' · ' + esc(p.confirmedByName) : ''}</p>
      <p class="small mb-0">${esc(p.resultDesc)}</p>
      ${
        verify
          ? `<div class="actions mt-2">
          <button type="button" class="btn btn-success btn-sm" data-decision="confirm_code" data-id="${p.id}">I received ${amount}</button>
          <button type="button" class="btn btn-danger-soft btn-sm" data-decision="reject_code" data-id="${p.id}">Code not found</button>
        </div>`
          : ''
      }
    </div>`;
    })
    .join('');
}
function promptMarkup(order, latest, active) {
  if (active)
    return `<div class="notice warning"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
    <div><b>Check the phone ${esc(latest.phone)}</b><p class="small mb-0">Enter the M-Pesa PIN on that phone to pay ${kes(latest.amount)}. We’ll check the payment automatically.</p></div></div>
    <button type="button" class="text-link mt-2" data-check-payment>Check payment status</button>`;
  const retry = latest && latest.status !== 'completed';
  const waiting = latest?.status === 'pending';
  const error = latest?.status === 'failed' ? notice(latest.resultDesc, 'error') : '';
  return `${waiting ? notice('M-Pesa has not confirmed your last prompt yet. If you already paid, do not pay again. Check the payment status instead.', 'warning') : error}
    <form class="prompt-form stack-sm">
      <label>M-Pesa number that will pay<input class="form-control" type="tel" required name="phone" value="${esc(latest?.phone || order.customerPhone)}" placeholder="07XX XXX XXX"></label>
      <div class="form-feedback" role="alert"></div>
      <button class="btn btn-primary">${icon('smartphone')} ${retry ? 'Send again' : 'Send M-Pesa prompt'} · ${kes(due(order).now)}</button>
    </form>${waiting ? '<button type="button" data-check-payment class="text-link mt-2">Check payment status</button>' : ''}`;
}
function tillMarkup(o, latest) {
  const settings = state.settings;
  const waiting = latest?.status === 'pending';
  const failed = latest?.status === 'failed';
  return `<div class="till-info">
      <span>Lipa na M-Pesa · Buy Goods Till</span>
      <div class="spread"><strong>${esc(settings.tillNumber)}</strong><button type="button" data-copy="${esc(settings.tillNumber)}" class="btn btn-outline btn-sm">${icon('copy')} Copy</button></div>
      <p class="small mb-0">Pay <b>${kes(due(o).now)}</b> to ${esc(settings.storeName)}, then enter the code from your M-Pesa SMS.</p>
    </div>
    ${waiting ? notice(`The store is checking code ${latest.reference}. We’ll notify you once it’s verified.`, 'warning') : ''}
    ${failed ? notice(`${latest.resultDesc}: ${latest.reference}`, 'error') : ''}
    <form class="till-form stack-sm">
      <label>M-Pesa code from your SMS<input class="form-control text-uppercase" name="reference" placeholder="Confirmation code" minlength="6" maxlength="20" autocomplete="off" required></label>
      <div class="form-feedback" role="alert"></div>
      <button class="btn btn-primary">${waiting ? 'Replace code' : 'Submit code'}</button>
    </form>`;
}
function customerPayment(o, mode, latest, till, active) {
  const { balance, deposit, refund } = due(o);
  const settings = state.settings;
  if (refund)
    return notice(
      `The store needs to refund ${kes(refund)}. Please contact the store${settings?.phone ? ` on ${settings.phone}` : ''}.`,
      'warning',
    );
  if (o.status === 'cancelled') return '';
  if (!balance) return notice('Paid in full. Nothing to pay on delivery.', 'success');
  const depositNote =
    !deposit && !active
      ? notice(
          `${o.depositAmount ? 'Deposit received. ' : ''}Pay ${kes(balance)} when your order is delivered.`,
          'success',
        )
      : '';
  if (!mode && !deposit && !active && till?.status !== 'pending' && latest?.status !== 'pending') {
    return `${depositNote}<button type="button" class="btn btn-outline btn-sm mt-2" data-pay="open">Pay the balance now instead</button>`;
  }
  if (!settings) return notice('Could not load payment options. Refresh this page to try again.', 'error');
  const canPrompt = settings.mpesaReady || active;
  const canTill = settings.tillNumber && !active;
  const kind = active
    ? 'mpesa'
    : mode && mode !== 'open'
      ? mode
      : (o.paymentMethod === 'till' && canTill) || !canPrompt
        ? 'till'
        : 'mpesa';
  const tabs =
    canPrompt && canTill
      ? `<div class="tabs">
    <button type="button" data-pay="mpesa" aria-pressed="${kind === 'mpesa'}">M-Pesa prompt</button>
    <button type="button" data-pay="till" aria-pressed="${kind === 'till'}">Pay to Till</button></div>`
      : '';
  if (!(canPrompt || canTill)) return notice('No payment method is available. Contact the store to pay.', 'warning');
  return `${depositNote}${deposit ? `<p class="small fw-semibold mb-2">Pay ${kes(deposit)} so the store can confirm your order.</p>` : ''}${tabs}
    ${kind === 'mpesa' ? promptMarkup(o, latest, active) : tillMarkup(o, till)}`;
}
function storePayment(o, mode, latest, active) {
  const { balance, now, refund } = due(o);
  const history = paymentHistory(o);
  if (refund)
    return `${history}<div class="notice warning">Refund ${kes(refund)} to the customer first. Recording a refund here does not send money.</div>
    ${
      isOwner()
        ? `<form class="refund-form stack-sm"><label>Refund reference<input name="reference" class="form-control" placeholder="M-Pesa code or cash receipt"></label>
      <div class="form-feedback" role="alert"></div><button class="btn btn-outline">I have refunded ${kes(refund)}</button></form>`
        : '<p class="muted small">Only the owner can record a refund.</p>'
    }`;
  if (!balance || o.status === 'cancelled') return history;
  const prompt =
    active || mode === 'mpesa'
      ? promptMarkup(o, latest, active)
      : state.settings?.mpesaReady
        ? `<button type="button" class="btn btn-outline btn-sm" data-pay="mpesa">${icon('smartphone')} Send the customer an M-Pesa prompt</button>`
        : '';
  return `${history}${prompt}
    <form class="manual-form stack-sm border-top pt-3">
      <b>Record money received</b>
      <div class="form-grid three">
        <label>Amount (KES)<input type="number" name="amount" class="form-control" min="1" max="${balance}" step="1" required value="${now}"></label>
        <label>Method<select class="form-select" name="method"><option value="till">Till</option><option value="cash">Cash</option></select></label>
        <label>Reference<input name="reference" class="form-control" placeholder="M-Pesa code" required></label>
      </div>
      <div class="form-feedback" role="alert"></div><button class="btn btn-success align-self-start">Record payment</button>
    </form>`;
}
async function copyText(btn) {
  try {
    await navigator.clipboard.writeText(btn.dataset.copy);
    btn.textContent = 'Copied';
  } catch {
    const value = document.createElement('input');
    value.className = 'form-control';
    value.value = btn.dataset.copy;
    value.readOnly = true;
    btn.replaceWith(value);
    value.select();
  }
}
function paymentPanel(panel, o, audience, update) {
  // Each panel has its own polling cycle, including each individual rider card.
  clearTimeout(panel.paymentTimer);
  const version = (panel.version = (panel.version || 0) + 1);
  const endpoint = `orders/${o.id}`;
  const attempts = o.payments.filter((p) => p.purpose !== 'refund');
  const latest = attempts.filter((p) => p.method === 'mpesa').at(-1);
  const till = attempts.filter((p) => p.method === 'till').at(-1);
  const waiting = latest?.status === 'pending';
  const active = waiting && latest.ageSeconds < 180;
  const valid = () => panel.isConnected && panel.version === version;
  async function paymentAction(body) {
    const result = await post(`${endpoint}/payment`, body);
    update(result.order);
    toast(result.message);
  }
  async function check(manual) {
    if (!valid()) return;
    try {
      const { order } = waiting ? await patch(`${endpoint}/mpesa`) : await api(endpoint);
      if (!valid()) return;
      const changed =
        order.paymentStatus !== o.paymentStatus ||
        order.amountPaid !== o.amountPaid ||
        order.status !== o.status ||
        order.payments.length !== o.payments.length ||
        order.payments.some((p, i) => p.status !== o.payments[i]?.status || p.reference !== o.payments[i]?.reference);
      const expired = active && order.payments.find((p) => p.id === latest.id)?.ageSeconds >= 180;
      if (changed || expired) return update(order);
      if (manual) toast('No new payment confirmation yet.', 'info');
    } catch (error) {
      if (valid()) $('.payment-feedback', panel).innerHTML = notice(error.message, 'error');
    }
    if (!manual && valid()) panel.paymentTimer = setTimeout(() => check(false), active ? 4500 : 15000);
  }
  function draw(mode = '') {
    const body =
      audience === 'customer'
        ? customerPayment(o, mode, latest, till, active)
        : audience === 'team'
          ? storePayment(o, mode, latest, active)
          : promptMarkup(o, latest, active);
    panel.innerHTML =
      (audience === 'rider' ? '' : moneySummary(o)) + '<div class="payment-feedback" role="alert"></div>' + body;
    $$('[data-copy]', panel).forEach((btn) => (btn.onclick = () => copyText(btn)));
    $$('[data-pay]', panel).forEach((btn) => (btn.onclick = () => draw(btn.dataset.pay)));
    $$('[data-check-payment]', panel).forEach((btn) => (btn.onclick = () => working(btn, () => check(true))));
    $$('[data-decision]', panel).forEach(
      (btn) =>
        (btn.onclick = () =>
          working(
            btn,
            () =>
              paymentAction({
                action: btn.dataset.decision,
                paymentId: Number(btn.dataset.id),
              }),
            $('.payment-feedback', panel),
          )),
    );
    const promptForm = $('.prompt-form', panel);
    if (promptForm)
      bindForm(promptForm, async (body) => {
        const { stk, order } = await post(`${endpoint}/mpesa`, body);
        update(order);
        if (!stk.sent) toast(stk.message, 'warning');
      });
    const tillForm = $('.till-form', panel);
    if (tillForm) bindForm(tillForm, (body) => paymentAction({ action: 'submit_reference', ...body }));
    const manual = $('.manual-form', panel);
    if (manual) {
      field(manual, 'method').onchange = (event) => {
        const cash = event.target.value === 'cash';
        field(manual, 'reference').required = !cash;
        field(manual, 'reference').placeholder = cash ? 'Optional' : 'M-Pesa code';
      };
      bindForm(manual, (body) => paymentAction({ action: 'record', ...body }));
    }
    const refundForm = $('.refund-form', panel);
    if (refundForm)
      bindForm(refundForm, (body) =>
        confirmAction(
          'Confirm refund record',
          `Only continue if ${kes(due(o).refund)} has already been returned to the customer.`,
          'Record refund',
          () => paymentAction({ action: 'refund', ...body }),
        ),
      );
  }
  draw();
  if (waiting || (till?.status === 'pending' && audience === 'customer')) {
    panel.paymentTimer = setTimeout(() => check(false), active ? 4000 : 15000);
  }
}

// -------- Shared order information and customer tracking -------------------------
const statuses = Object.keys(statusNames);
function statusBadge(status) {
  return `<span class="pill status-${esc(status)}">${esc(statusNames[status] || status)}</span>`;
}
function timeline(o) {
  const root = byId('timeline');
  const steps = o.status === 'cancelled' ? o.events.map((e) => e.status) : statuses.slice(0, -1);
  const current = steps.indexOf(o.status);
  root.style.setProperty('--steps', steps.length);
  root.innerHTML = steps
    .map((step, i) => {
      const evt = o.events.find((e) => e.status === step);
      const completed = i < current || (step === 'delivered' && i === current);
      const cancelled = step === 'cancelled';
      return `<li class="${cancelled ? 'stopped' : completed ? 'done' : current === i ? 'current' : ''}" ${i === current ? 'aria-current="step"' : ''}>
      <b>${cancelled ? icon('x') : completed ? icon('check') : i + 1}</b>
      <div><strong>${esc(statusNames[step])}</strong><small>${evt ? dateText(evt.createdAt) : 'Pending'}</small></div></li>`;
    })
    .join('');
}
function addressMarkup(o) {
  return `<strong>${esc(o.customerName)}</strong>
    <a href="tel:${esc(o.customerPhone)}">${icon('phone')} ${esc(o.customerPhone)}</a>
    <p>${esc(o.deliveryAddress)}<br>${esc(o.zoneName)}</p>
    ${o.landmark ? `<p><b>Landmark:</b> ${esc(o.landmark)}</p>` : ''}
    ${o.preferredTime || o.preferredDate ? `<p><b>Preferred:</b> ${esc(o.preferredDate)} ${esc(o.preferredTime)}</p>` : ''}
    ${o.notes ? `<p class="customer-note preserve"><b>Note:</b> ${esc(o.notes)}</p>` : ''}`;
}
function orderItems(o) {
  return o.items
    .map((item) =>
      miniProduct(
        item.productName,
        item.imagePath,
        `${item.quantity} × ${kes(item.unitPrice)}`,
        `<b>${kes(item.lineTotal)}</b>`,
      ),
    )
    .join('');
}
function fillOrder(o, team = false) {
  document.title = `${o.orderNumber} · EYNK Store`;
  if (byId('order-number')) byId('order-number').textContent = o.orderNumber;
  if (byId('order-info'))
    byId('order-info').innerHTML =
      `<div class="order-labels">${statusBadge(o.status)} ${paymentBadge(o)} <small>Placed ${dateText(o.createdAt)}</small></div>`;
  byId('address').innerHTML = addressMarkup(o);
  if (byId('order-items')) byId('order-items').innerHTML = orderItems(o);
  byId('order-totals').innerHTML = totalsMarkup(o);
  if (byId('events'))
    byId('events').innerHTML = o.events
      .slice()
      .reverse()
      .map(
        (e) =>
          `<div class="event-row"><div><strong>${esc(statusNames[e.status])}</strong><p>${esc(e.note)}</p></div><small>${team ? `${esc(e.actorName)} · ` : ''}${dateText(e.createdAt)}</small></div>`,
      )
      .join('');
  timeline(o);
}
function statusTabs(onChange) {
  const container = byId('order-tabs');
  const value = statuses.includes(params.get('status')) ? params.get('status') : '';
  container.innerHTML = ['', ...statuses]
    .map(
      (status) =>
        `<button type="button" data-tab="${status}" aria-pressed="${status === value}">${statusNames[status] || 'All orders'}</button>`,
    )
    .join('');
  tabBar(container, onChange);
  return value;
}
function initMyOrders() {
  const list = byId('my-orders');
  let request = 0;
  async function load(status) {
    const id = ++request;
    rememberQuery({ status });
    try {
      const { orders } = await api('orders?limit=500&status=' + url(status));
      if (id !== request) return;
      list.replaceChildren();
      if (!orders.length)
        list.innerHTML = status
          ? empty('No orders at this stage', 'Try a different status.', 'myorders.html', 'Show all orders')
          : empty(
              'No orders yet',
              'Your purchases and delivery updates will appear here.',
              'shop.html',
              'Start shopping',
            );
      for (const o of orders) {
        const row = clone('my-order-template');
        row.href = `order.html?id=${o.id}`;
        $('.order-cover', row).innerHTML = photo(o.items[0]?.imagePath, o.items[0]?.productName);
        $('.order-labels', row).innerHTML =
          `<strong>${esc(o.orderNumber)}</strong>${statusBadge(o.status)}${paymentBadge(o)}`;
        $('.order-description', row).textContent = o.items.map((it) => `${it.quantity} × ${it.productName}`).join(', ');
        $('.order-date', row).textContent = `${dateText(o.createdAt, false)} · ${o.zoneName}`;
        $('.order-cost', row).innerHTML =
          `<b>${kes(o.total)}</b>${o.status !== 'cancelled' && due(o).balance ? `<small>${kes(due(o).balance)} left</small>` : ''}`;
        list.append(row);
      }
    } catch (error) {
      if (id === request) report(error, list);
    }
  }
  return load(statusTabs(load));
}
async function initCustomerOrder() {
  const id = itemId();
  const { order } = await api(`orders/${id}`);
  const successPage = PAGE === 'order-success';
  function render(o) {
    fillOrder(o);
    paymentPanel(byId('payment'), o, 'customer', render);
    if (successPage) {
      const cancelled = o.status === 'cancelled';
      byId('receipt-heading').textContent = cancelled
        ? 'Order cancelled'
        : `Thank you, ${o.customerName.split(' ')[0]}.`;
      byId('order-status-line').textContent =
        `Order ${o.orderNumber} ${cancelled ? 'was cancelled.' : due(o).deposit ? `is saved. Pay the ${kes(due(o).deposit)} deposit for the store to confirm it.` : 'is with the store. We’ll notify you at every step.'}`;
      byId('view-order').href = `order.html?id=${o.id}`;
      try {
        const key = `eynk-prompt-${id}`;
        const initialMessage = sessionStorage.getItem(key);
        if (initialMessage && due(o).balance) $('.payment-feedback').innerHTML = notice(initialMessage, 'warning');
        sessionStorage.removeItem(key);
      } catch {
        /* the current payment is still shown */
      }
    } else {
      byId('cancel-hint').hidden = byId('cancel-order').hidden = !o.canCustomerCancel;
      byId('cancel-order').onclick = () => {
        const dialog = openDialog(`Cancel ${o.orderNumber}?`, byId('cancel-template').innerHTML);
        bindForm($('form', dialog), async (body) => {
          const result = await post(`orders/${id}/cancel`, body);
          dialog.close();
          render(result.order);
          toast(result.refundWarning || 'Order cancelled.', result.refundWarning ? 'info' : 'success');
        });
      };
    }
  }
  render(order);
}

// -------- Store: inventory, Quick Add and categories ----------------------------
const inventoryData = () => catalogue({ includeHidden: '1' });
const lowStock = (p) => !p.inStock || p.lowStock;
async function getCategories(all = false) {
  return (await api('categories' + (all ? '?all=1' : ''))).categories;
}
function newCategoryDialog() {
  const dialog = openDialog(
    'New category',
    `<form class="stack">
    <label>Category name<input name="name" class="form-control" required minlength="2"></label>
    <div class="form-feedback" role="alert"></div><button class="btn btn-primary">Add category</button>
  </form>`,
  );
  bindForm($('form', dialog), async (data) => {
    const { category } = await post('categories', data);
    const select = $('[name=categoryId]', byId('main'));
    select.add(new Option(category.name, category.id, true, true));
    select.value = category.id;
    dialog.close();
    toast('Category added.');
  });
}
async function compressPhoto(file) {
  const src = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    const ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
    if (!blob) throw new Error();
    return {
      file: new File([blob], 'quick-add.jpg', { type: 'image/jpeg' }),
      width: canvas.width,
      height: canvas.height,
    };
  } catch {
    throw new Error('This photo could not be read. Take a new photo or choose a JPG, PNG or WebP image.');
  } finally {
    URL.revokeObjectURL(src);
  }
}
async function initQuickAdd() {
  const form = byId('quick-form');
  const preview = byId('quick-preview');
  const cameraBtn = byId('open-camera');
  const galleryBtn = byId('open-files');
  const publish = byId('publish');
  const summary = byId('compression');
  const saved = byId('quick-saved');
  const categories = await getCategories();
  byId('qa-cat').innerHTML = selectOptions(categories, 'Pick a category…');
  if (categories.length) byId('qa-cat').value = categories[0].id;
  let photoFile;
  function clearImage() {
    photoFile = null;
    if (preview.src) URL.revokeObjectURL(preview.src);
    preview.removeAttribute('src');
    preview.hidden = true;
    byId('photo-empty').hidden = false;
    summary.textContent = '';
    cameraBtn.innerHTML = icon('camera') + ' Open camera';
  }
  cameraBtn.onclick = () => byId('camera').click();
  galleryBtn.onclick = () => byId('gallery').click();
  $$('input[type=file]', form).forEach((input) =>
    input.addEventListener('change', async () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      clearImage();
      summary.textContent = 'Preparing your photo…';
      publish.disabled = cameraBtn.disabled = galleryBtn.disabled = true;
      try {
        const compressed = await compressPhoto(file);
        photoFile = compressed.file;
        preview.src = URL.createObjectURL(photoFile);
        byId('photo-empty').hidden = true;
        preview.hidden = false;
        summary.textContent = `${Math.ceil(file.size / 1024)} KB → ${Math.ceil(photoFile.size / 1024)} KB · ${compressed.width}×${compressed.height}px JPEG`;
        cameraBtn.innerHTML = icon('rotate-ccw') + ' Retake photo';
      } catch (error) {
        report(error, summary);
      } finally {
        publish.disabled = cameraBtn.disabled = galleryBtn.disabled = false;
      }
    }),
  );
  bindForm(form, async () => {
    if (!photoFile) throw new Error('Take or choose a photo first.');
    const body = new FormData(form);
    body.append('photo', photoFile);
    const { product: p } = await post('products/quick-add', body);
    byId('saved-summary').innerHTML = miniProduct(
      p.name,
      p.image,
      `${p.categoryName} · ${p.stock} in stock`,
      `<b>${kes(p.price)}</b>`,
    );
    byId('edit-saved').href = `product-edit.html?id=${p.id}`;
    byId('view-saved').href = `product.html?id=${p.id}`;
    saved.hidden = false;
    form.hidden = true;
    clearImage();
    window.scrollTo(0, 0);
  });
  byId('add-another').onclick = () => {
    const selected = byId('qa-cat').value;
    form.reset();
    byId('qa-cat').value = selected;
    form.hidden = false;
    saved.hidden = true;
    byId('camera').click();
  };
}
async function initProductEditor() {
  const form = byId('product-form');
  const picker = byId('editor-upload');
  const photos = byId('editor-photos');
  const save = byId('save-product');
  const uploadStatus = byId('upload-status');
  const id = params.has('id') ? itemId() : 0;
  save.disabled = picker.disabled = true;
  let images = [];
  const [categories, data] = await Promise.all([getCategories(true), id ? api(`products/${id}`) : null]);
  byId('pe-cat').innerHTML = selectOptions(
    categories.map((c) => ({ ...c, name: c.name + (c.active ? '' : ' (hidden)') })),
    'Choose a category…',
  );
  if (data) {
    const product = data.product;
    byId('editor-title').textContent = 'Edit ' + product.code;
    setFields(form, product);
    images = product.images.slice();
  }
  function renderPhotos() {
    photos.innerHTML = images
      .map(
        (src, i) => `<div class="photo-tile">
      ${photo(src, `Photo ${i + 1}`)}
      <div class="spread">
        <button type="button" data-cover="${i}" class="icon-btn" aria-label="Make cover photo ${i + 1}" aria-pressed="${!i}">${icon('star')}</button>
        <button type="button" data-delete="${i}" class="icon-btn" aria-label="Remove photo ${i + 1}">${icon('trash-2')}</button>
      </div></div>`,
      )
      .join('');
    picker.parentElement.hidden = images.length >= 12;
  }
  renderPhotos();
  save.disabled = picker.disabled = false;
  photos.addEventListener('click', (event) => {
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-cover')) images.unshift(...images.splice(+btn.dataset.cover, 1));
    if (btn.hasAttribute('data-delete')) images.splice(+btn.dataset.delete, 1);
    renderPhotos();
  });
  picker.onchange = async () => {
    const files = Array.from(picker.files);
    picker.value = '';
    if (!files.length) return;
    if (files.length + images.length > 12) return report(new Error('Choose up to 12 photos in total.'), uploadStatus);
    if (files.some((f) => f.size > 10 * 1024 * 1024))
      return report(new Error('Each photo must be under 10 MB.'), uploadStatus);
    save.disabled = picker.disabled = true;
    try {
      for (const [i, file] of files.entries()) {
        const body = new FormData();
        body.append('file', file);
        uploadStatus.textContent = `Uploading photo ${i + 1} of ${files.length}…`;
        const { paths } = await post('uploads', body);
        images.push(...paths);
        renderPhotos();
      }
      uploadStatus.textContent = 'Photos uploaded. Save the product to keep your changes.';
    } catch (error) {
      report(error, uploadStatus);
    } finally {
      save.disabled = picker.disabled = false;
    }
  };
  bindForm(form, async (body) => {
    const payload = {
      ...body,
      price: Number(body.price),
      salePrice: body.salePrice || null,
      stock: Number(body.stock),
      categoryId: Number(body.categoryId),
      visible: field(form, 'visible').checked,
      featured: field(form, 'featured').checked,
      images,
    };
    const result = id ? await patch(`products/${id}`, payload) : await post('products', payload);
    if (!result.product) throw new Error('The server did not return a saved product.');
    location.replace(`products.html?updated=${result.product.id}`);
  });
}
async function initInventory() {
  const form = byId('product-filters');
  const box = byId('inventory');
  const [products, categories] = await Promise.all([inventoryData(), getCategories(true)]);
  field(form, 'category').innerHTML = selectOptions(categories, 'All categories');
  setFields(form, Object.fromEntries(params));
  if (params.has('updated')) toast('Product saved.');
  function render() {
    const filters = dataOf(form);
    rememberQuery(filters);
    const text = filters.q.toLowerCase().trim();
    const selected = products.filter((p) => {
      if (text && !`${p.name} ${p.code} ${p.description}`.toLowerCase().includes(text)) return false;
      if (filters.category && p.categoryId !== Number(filters.category)) return false;
      if (filters.visibility && p.visible !== (filters.visibility === 'visible')) return false;
      if (filters.stock === 'low' && !lowStock(p)) return false;
      if (filters.stock === 'out' && p.inStock) return false;
      return true;
    });
    byId('inventory-summary').textContent =
      `${countText(selected.length, 'product')} shown · ${products.filter((p) => !p.visible).length} hidden · ${products.filter(lowStock).length} low or out of stock`;
    if (!selected.length) {
      box.innerHTML = !products.length
        ? empty('No products yet', 'Add an item to get started.', 'quick-add.html', 'Quick add')
        : empty('No matches', 'Try clearing a filter.');
      return;
    }
    const grid = clone('inventory-table');
    $('tbody', grid).innerHTML = selected
      .map((p) => {
        const inactive = !categories.find((c) => c.id === p.categoryId)?.active;
        return `<tr data-prod="${p.id}">
        <td><a href="product-edit.html?id=${p.id}">${miniProduct(p.name, p.image, p.code)}</a></td>
        <td>${esc(p.categoryName)}${inactive ? '<small class="d-block">Category hidden</small>' : ''}</td>
        <td class="price-cell">${priceMarkup(p)}</td>
        <td><div class="stock-tools">
          <div class="stepper">
            <button type="button" data-stock="-1" ${p.stock < 1 ? 'disabled' : ''} aria-label="Reduce stock for ${esc(p.name)}">${icon('minus')}</button>
            <input type="number" min="0" step="1" value="${p.stock}" aria-label="Stock for ${esc(p.name)}">
            <button type="button" data-stock="1" aria-label="Increase stock for ${esc(p.name)}">${icon('plus')}</button>
          </div><button class="text-link" data-save-stock type="button" hidden>Save</button>
        </div>${p.reserved ? `<small class="muted">${p.reserved} reserved</small>` : ''}</td>
        <td><span class="pill ${!p.inStock ? 'danger' : p.lowStock ? 'warning' : 'success'}">${p.availableStock} available</span></td>
        <td><button type="button" data-visibility class="btn btn-outline btn-sm" title="${p.visible ? 'Hide product' : 'Show product'}">${icon(p.visible ? 'eye' : 'eye-off')} ${p.visible ? 'Live' : 'Hidden'}</button></td>
        <td><a class="text-link" href="product-edit.html?id=${p.id}">Edit</a></td></tr>`;
      })
      .join('');
    box.replaceChildren(labeledTable(grid));
  }
  box.addEventListener('input', (e) => {
    const row = e.target.closest('tr');
    if (row) $('[data-save-stock]', row).hidden = e.target.value === e.target.defaultValue;
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input')) $('[data-save-stock]', e.target.closest('tr')).click();
  });
  box.addEventListener('click', (event) => {
    const btn = event.target.closest('button');
    const row = btn?.closest('[data-prod]');
    if (!row || row.hasAttribute('inert')) return;
    const p = products.find((p) => p.id === +row.dataset.prod);
    const patchBody = {};
    if (btn.hasAttribute('data-visibility')) patchBody.visible = !p.visible;
    else {
      const input = $('input', row);
      const stock = btn.dataset.stock ? p.stock + Number(btn.dataset.stock) : Number(input.value);
      if (input.value === '' || !Number.isInteger(stock) || stock < 0)
        return toast('Stock must be a whole number, 0 or more.', 'error');
      patchBody.stock = stock;
    }
    working(btn, async () => {
      row.inert = true;
      try {
        const { product } = await patch(`products/${p.id}`, patchBody);
        Object.assign(p, product);
        toast('Product updated.');
        render();
      } finally {
        row.inert = false;
      }
    });
  });
  form.addEventListener('input', render);
  form.addEventListener('reset', () => setTimeout(render, 0));
  form.onsubmit = (event) => {
    event.preventDefault();
    render();
  };
  render();
}
async function initCategories() {
  const addForm = byId('add-category');
  const box = byId('category-list');
  async function load() {
    const categories = await getCategories(true);
    box.replaceChildren();
    if (!categories.length)
      box.innerHTML = empty('No categories yet', 'Create a category above to start adding products.');
    for (const c of categories) {
      const form = clone('category-editor');
      setFields(form, c);
      $('h2', form).textContent = c.name;
      $('.pill', form).textContent = countText(c.productCount, 'item');
      bindForm(form, async (data) => {
        await patch(`categories/${c.id}`, { ...data, active: field(form, 'active').checked });
        toast('Category saved.');
        await load();
      });
      box.append(form);
    }
  }
  bindForm(addForm, async (data) => {
    await post('categories', data);
    addForm.reset();
    toast('Category created.');
    await load();
  });
  await load();
}

// -------- pricing.html --------------------------------------------------------
async function initPricing() {
  const selector = byId('pricing-category');
  const bulk = byId('bulk-pricing');
  const apply = byId('apply-prices');
  const preview = byId('preview-prices');
  const container = byId('price-list');
  const categories = await getCategories(true);
  selector.innerHTML = field(bulk, 'categoryId').innerHTML = selectOptions(categories, 'All categories', 'id', 'all');
  let products = [];
  function render() {
    const shown = products.filter((p) => selector.value === 'all' || +selector.value === p.categoryId);
    container.innerHTML = shown.length
      ? table(
          ['Product', 'Regular price (KES)', 'Sale price (KES)', 'Customer pays', ''],
          shown.map(
            (p) =>
              `<tr data-prod="${p.id}"><td>${esc(p.name)}<small class="muted d-block">${esc(p.code)}</small></td>
      <td><input aria-label="Regular price for ${esc(p.name)}" type="number" min="1" name="price" required value="${p.price}" class="form-control"></td>
      <td><input aria-label="Sale price for ${esc(p.name)}" type="number" min="1" name="sale" value="${p.salePrice || ''}" placeholder="None" class="form-control"></td>
      <td><b class="effective">${kes(p.unitPrice)}</b></td><td><button type="button" class="btn btn-sm btn-primary" disabled>Save</button></td></tr>`,
          ),
        )
      : empty(
          'No products in this selection',
          'Add products to edit their prices.',
          'product-edit.html',
          'Add product',
        );
  }
  async function loadHistory() {
    const { history } = await api('price-history');
    byId('price-history').innerHTML = history.length
      ? table(
          ['When', 'Product', 'Regular price', 'Sale price', 'Changed by', 'Note'],
          history.map(
            (row) =>
              `<tr><td>${dateText(row.createdAt)}</td><td><strong>${esc(row.productName)}</strong><br>${esc(row.productCode)}</td>
       <td>${row.oldPrice ? kes(row.oldPrice) : 'New'} → <b>${kes(row.newPrice)}</b></td><td>${row.oldSalePrice ? kes(row.oldSalePrice) : '—'} → ${row.newSalePrice ? kes(row.newSalePrice) : '—'}</td>
       <td>${esc(row.changedByName)}</td><td>${esc(row.note)}</td></tr>`,
          ),
        )
      : empty('No price changes yet');
  }
  function invalidate() {
    preview.hidden = apply.hidden = true;
    preview.replaceChildren();
  }
  async function load() {
    products = await inventoryData();
    render();
    await loadHistory();
  }
  selector.onchange = render;
  container.addEventListener('input', (e) => {
    const row = e.target.closest('[data-prod]');
    const price = +$('[name=price]', row).value;
    const sale = +$('[name=sale]', row).value;
    $('.effective', row).textContent = kes(sale > 0 && sale < price ? sale : price);
    $('button', row).disabled = !$$('input', row).some((input) => input.value !== input.defaultValue);
  });
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const row = btn.closest('[data-prod]');
    const id = Number(row.dataset.prod);
    if (!$$('input', row).every((el) => el.reportValidity())) return;
    working(btn, async () => {
      const price = Number($('[name=price]', row).value);
      const salePrice = Number($('[name=sale]', row).value) || null;
      const { product } = await patch(`products/${id}`, { price, salePrice });
      Object.assign(
        products.find((p) => p.id === id),
        product,
      );
      $$('input', row).forEach((input) => (input.defaultValue = input.value));
      invalidate();
      toast('Price saved.');
      await loadHistory();
    }).then(() => {
      btn.disabled = !$$('input', row).some((input) => input.value !== input.defaultValue);
    });
  });
  const payload = () => ({ ...dataOf(bulk), includeSale: field(bulk, 'includeSale').checked });
  bulk.addEventListener('input', invalidate);
  bindForm(bulk, async () => {
    const body = payload();
    const result = await post('pricing/bulk', { ...body, dryRun: true });
    if (JSON.stringify(body) !== JSON.stringify(payload())) return;
    preview.hidden = false;
    apply.hidden = !result.count;
    apply.textContent = `Apply to ${countText(result.count, 'product')}`;
    preview.innerHTML = result.count
      ? table(
          ['Product', 'Old price', 'New price', 'Old sale → New sale'],
          result.preview.map(
            (item) =>
              `<tr><td>${esc(item.name)}</td><td>${kes(item.oldPrice)}</td><td><b>${kes(item.newPrice)}</b></td>
       <td>${item.oldSalePrice ? kes(item.oldSalePrice) : '—'} → ${item.newSalePrice ? kes(item.newSalePrice) : '—'}</td></tr>`,
          ),
        )
      : notice('There are no products in that category.');
  });
  apply.onclick = () =>
    working(
      apply,
      async () => {
        if (apply.hidden) return;
        const { count } = await post('pricing/bulk', { ...payload(), dryRun: false });
        invalidate();
        toast(`${countText(count, 'price')} updated.`);
        await load();
      },
      $('.form-feedback', bulk),
    );
  await load();
}

// -------- Store: dashboard, orders and dispatch --------------------------------
const nextSteps = {
  received: ['confirmed', 'Confirm order'],
  confirmed: ['packed', 'Mark packed'],
  packed: ['out_for_delivery', 'Mark out for delivery'],
  out_for_delivery: ['delivered', 'Mark delivered'],
};
const stepLabels = { confirmed: 'Confirm', packed: 'Pack', out_for_delivery: 'Send out', delivered: 'Delivered' };
const terminal = (o) => ['delivered', 'cancelled'].includes(o.status);
const detailLink = (o) => `order-detail.html?id=${o.id}`;
const allOrders = () => api('orders?limit=500').then((d) => d.orders);
const ridersList = () => api('users?role=rider').then((d) => d.users);
function chart(container, buckets) {
  if (!buckets.length) {
    container.innerHTML = '<p class="muted">No orders for this period.</p>';
    return;
  }
  const max = Math.max(1, ...buckets.map((b) => b.revenue));
  container.innerHTML = buckets
    .map(({ label, revenue }) => {
      const amount = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(revenue);
      return `<div class="chart-bar" title="${esc(label)}: ${kes(revenue)}"><span>${amount}</span>
      <i style="height:${revenue ? Math.max((revenue / max) * 76, 1) : 0}%"></i><small>${esc(label)}</small></div>`;
    })
    .join('');
}
function progressButton(o) {
  const next = nextSteps[o.status]?.[0];
  if (!next) return '';
  if (next === 'confirmed' && due(o).deposit) return '<small class="muted">Awaiting deposit</small>';
  if (next === 'delivered' && due(o).balance) return `<small class="muted">Collect ${kes(due(o).balance)}</small>`;
  return `<button class="btn btn-primary btn-sm" data-advance="${o.id}" data-status="${next}" type="button">${stepLabels[next]}</button>`;
}
function attachProgress(container, reload) {
  container.onclick = (event) => {
    const btn = event.target.closest('[data-advance]');
    if (!btn) return;
    working(btn, async () => {
      const { order } = await post(`orders/${btn.dataset.advance}/status`, { status: btn.dataset.status });
      toast(`${order.orderNumber} · ${statusNames[order.status]}`);
      await reload();
    });
  };
}
function orderTable(orders, short = false) {
  if (!orders.length)
    return empty(
      'No orders in this view',
      short ? 'New orders will appear here.' : 'Try a different filter or date range.',
    );
  const headers = ['Order', 'Customer', 'Area', 'Total', ...(short ? [] : ['Payment']), 'Status', 'Next step'];
  return table(
    headers,
    orders.map(
      (o) => `<tr>
    <td><a class="text-link" href="${detailLink(o)}">${esc(o.orderNumber)}</a><small class="muted d-block">${dateText(o.createdAt, false)}</small></td>
    <td><b>${esc(o.customerName)}</b><small class="muted d-block">${esc(o.customerPhone)}</small></td>
    <td class="area-cell">${esc(o.zoneName)}</td>
    <td class="price-cell">${kes(o.total)}<small>${countText(o.itemCount, 'item')}</small></td>
    ${short ? '' : `<td>${paymentBadge(o)}${due(o).balance && o.status !== 'cancelled' ? `<small class="muted d-block">${kes(due(o).balance)} left</small>` : ''}</td>`}
    <td>${statusBadge(o.status)}${o.riderName ? `<small class="muted d-block">${esc(o.riderName)}</small>` : ''}</td>
    <td><div class="actions">${progressButton(o)}<a class="text-link" href="${detailLink(o)}">Manage</a></div></td>
  </tr>`,
    ),
  );
}
async function initDashboard() {
  byId('greeting').textContent = `Karibu, ${state.user.name.split(' ')[0]}`;
  const [orders, products] = await Promise.all([allOrders(), inventoryData()]);
  const today = dayKey(Date.now());
  const notCancelled = orders.filter((o) => o.status !== 'cancelled');
  byId('today-count').textContent = orders.filter((o) => dayKey(o.createdAt) === today).length;
  byId('today-link').href = `orders.html?from=${today}&to=${today}`;
  byId('awaiting-count').textContent = orders.filter((o) => o.status === 'received').length;
  byId('preparing-count').textContent = orders.filter((o) => ['confirmed', 'packed'].includes(o.status)).length;
  byId('out-count').textContent = orders.filter((o) => o.status === 'out_for_delivery').length;
  byId('order-value').textContent = kes(notCancelled.reduce((total, o) => total + o.total, 0));
  const buckets = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(Date.now() - (6 - i) * 86400000);
    const rows = notCancelled.filter((o) => dayKey(o.createdAt) === dayKey(date));
    return {
      label: date.toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', weekday: 'short' }),
      revenue: rows.reduce((n, o) => n + o.total, 0),
    };
  });
  chart(byId('weekly-chart'), buckets);
  const low = products.filter((p) => p.visible && lowStock(p)).sort((a, b) => a.availableStock - b.availableStock);
  byId('low-stock-count').textContent = `(${low.length})`;
  byId('low-stock').innerHTML =
    low
      .map(
        (p) =>
          `<a href="product-edit.html?id=${p.id}">${miniProduct(p.name, p.image, p.code, `<span class="pill ${p.inStock ? 'warning' : 'danger'}">${p.availableStock} left</span>`)}</a>`,
      )
      .join('') || '<p class="muted">No low-stock products.</p>';
  const orderList = byId('order-list');
  orderList.innerHTML = orderTable(orders.slice(0, 8), true);
  attachProgress(orderList, initDashboard);
}
async function initStoreOrders() {
  const form = byId('order-filters');
  const list = byId('order-list');
  const { zones } = await api('delivery-zones?all=1');
  field(form, 'zoneId').innerHTML = selectOptions(zones, 'All delivery areas');
  setFields(form, Object.fromEntries(params));
  let request = 0;
  let status = statusTabs((value) => {
    status = value;
    load();
  });
  async function load() {
    const ticket = ++request;
    const data = { ...dataOf(form), status };
    rememberQuery(data);
    try {
      if (data.from && data.to && data.from > data.to)
        throw new Error('Choose a start date on or before the end date.');
      const { orders } = await api('store/orders?' + new URLSearchParams(data));
      if (ticket !== request) return;
      byId('order-count').textContent = countText(orders.length, 'order');
      list.innerHTML = orderTable(orders);
    } catch (error) {
      byId('order-count').textContent = '';
      report(error, list);
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    load();
  };
  form.oninput = debounce(load);
  form.onreset = () =>
    setTimeout(() => {
      status = '';
      markTab(byId('order-tabs'), '');
      load();
    }, 0);
  attachProgress(list, load);
  await load();
}
function riderOptions(select, riders, current) {
  select.innerHTML =
    '<option value="">Unassigned</option>' +
    riders
      .map(
        (r) =>
          `<option value="${r.id}" ${r.active ? '' : 'disabled'}>${esc(r.name)}${r.phone ? ` (${esc(r.phone)})` : ''}${r.active ? '' : ' · Inactive'}</option>`,
      )
      .join('');
  select.value = current || '';
}
function printNote(o) {
  const s = state.settings;
  const include = byId('include-prices').checked;
  byId('print-store').textContent = s?.storeName || 'EYNK Store';
  byId('print-order').innerHTML = `<p>${esc(s?.phone)} · ${esc(o.orderNumber)} · ${dateText(o.createdAt)}</p>`;
  byId('print-address').innerHTML = `<div>${addressMarkup(o)}</div>`;
  byId('print-parcel').innerHTML = table(
    ['Item', 'Code', 'Qty', ...(include ? ['Price', 'Total'] : [])],
    o.items.map(
      (item) =>
        `<tr><td>${esc(item.productName)}</td><td>${esc(item.productCode)}</td><td>${item.quantity}</td>${include ? `<td>${kes(item.unitPrice)}</td><td>${kes(item.lineTotal)}</td>` : ''}</tr>`,
    ),
  );
  const collect =
    o.status === 'cancelled'
      ? 'CANCELLED'
      : due(o).balance
        ? `Collect on delivery: ${kes(due(o).balance)}`
        : 'Paid in full';
  byId('print-payment').innerHTML =
    `${include ? totalsMarkup(o) : ''}<p>Paid: ${kes(o.amountPaid)} · <strong>${collect}</strong></p><p>Rider: ${esc(o.riderName || '_____________________')}</p>`;
}
async function initStoreOrder() {
  const id = itemId();
  const [data, riders] = await Promise.all([api(`orders/${id}`), ridersList()]);
  let order = data.order;
  const actions = byId('store-actions');
  const collection = byId('store-collection');
  const check = field(actions, 'collected');
  const riderForm = byId('assign-rider');
  const select = field(riderForm, 'riderId');
  const steps = byId('next-steps');
  const hint = byId('status-hint');
  function render(o) {
    order = o;
    fillOrder(o, true);
    const next = nextSteps[o.status];
    const { balance, deposit } = due(o);
    const needsCash = o.status === 'out_for_delivery' && balance > 0;
    const needsDeposit = o.status === 'received' && deposit > 0;
    check.checked = false;
    collection.hidden = !needsCash;
    $('span', collection).textContent = `The balance of ${kes(balance)} has been collected in cash`;
    actions.hidden = !next;
    if (next) {
      hint.hidden = !needsDeposit;
      hint.innerHTML = needsDeposit
        ? notice(`Waiting for a deposit of ${kes(deposit)}. Verify payment before confirming the order.`, 'warning')
        : '';
      steps.innerHTML = `<button class="btn btn-primary" value="${next[0]}" ${needsCash || needsDeposit ? 'disabled' : ''}>${next[1]}</button>
        <button class="btn btn-danger-soft" value="cancelled">Cancel order</button>`;
      check.onchange = () => ($('button', steps).disabled = needsCash && !check.checked);
    }
    riderForm.hidden = terminal(o);
    riderOptions(select, riders, o.riderId);
    byId('assignment-hint').textContent = riders.length
      ? `Current rider: ${o.riderName || 'None'}. Assigned riders receive a notification.`
      : 'No riders yet. The owner can create an account on the Staff page.';
    paymentPanel(byId('payment'), o, 'team', render);
    printNote(o);
  }
  byId('include-prices').onchange = () => printNote(order);
  bindForm(actions, async (body, btn) => {
    const status = btn?.value || nextSteps[order.status]?.[0];
    const apply = async () => {
      const result = await post(`orders/${id}/status`, {
        status,
        note: body.note,
        collectedPayment: status === 'delivered' && check.checked,
      });
      field(actions, 'note').value = '';
      render(result.order);
      toast(
        result.refundWarning || `${order.orderNumber} · ${statusNames[status]}`,
        result.refundWarning ? 'warning' : 'success',
      );
    };
    if (status === 'cancelled')
      confirmAction(
        `Cancel ${order.orderNumber}?`,
        `Stock will be released.${order.amountPaid ? ` You must arrange a refund of ${kes(order.amountPaid)}.` : ''}`,
        'Cancel order',
        apply,
        true,
      );
    else await apply();
  });
  bindForm(riderForm, async ({ riderId }) => {
    const { order } = await post(`orders/${id}/assign`, { riderId: riderId || null });
    render(order);
    toast(riderId ? 'Rider assigned and notified.' : 'Rider unassigned.');
  });
  render(order);
}
function collectionNote(o, rider = false) {
  const { balance, deposit } = due(o);
  if (deposit) return notice(`Awaiting a ${kes(deposit)} deposit. Do not dispatch yet.`, 'warning');
  if (!balance) return notice('Already paid in full. Nothing to collect.', 'success');
  return `<div class="notice warning"><div><strong>Collect ${kes(balance)} on delivery</strong>
    <p class="small mb-0">${o.amountPaid ? `Already paid: ${kes(o.amountPaid)}. ` : ''}${rider ? (state.settings?.mpesaReady ? 'Take cash or send a prompt.' : 'Take cash or verify payment with the store.') : `Total: ${kes(o.total)}`}</p></div></div>`;
}
async function initDispatch() {
  const box = byId('dispatch-board');
  const bar = byId('delivery-filters');
  const riders = await ridersList();
  let orders = [];
  let selected = ['active', 'delivered', 'all'].includes(params.get('tab')) ? params.get('tab') : 'unassigned';
  markTab(bar, selected);
  function render() {
    const pending = orders.filter((o) => !terminal(o));
    const unassigned = pending.filter((o) => !o.riderId);
    byId('workload').innerHTML = riders
      .map(
        (r) => `<div class="stat">${esc(r.name)}<strong>${pending.filter((o) => o.riderId === r.id).length}</strong>
      <small>${r.active ? 'Active deliveries' : 'Inactive rider'}</small></div>`,
      )
      .join('');
    $('[data-tab=unassigned]', bar).textContent = `Unassigned (${unassigned.length})`;
    const list = {
      unassigned,
      active: pending.filter((o) => o.riderId),
      all: pending,
      delivered: orders.filter((o) => o.status === 'delivered'),
    }[selected];
    box.replaceChildren();
    if (!list.length)
      box.innerHTML = empty('No deliveries in this view', 'Choose a different delivery stage.', '', '', 'truck');
    list.forEach((o) => {
      const card = clone('dispatch-card');
      $('.order-labels', card).innerHTML =
        `<a href="${detailLink(o)}" class="text-link">${esc(o.orderNumber)}</a>${statusBadge(o.status)}${paymentBadge(o)}`;
      $('.address', card).innerHTML = addressMarkup(o);
      $('.collection-note', card).innerHTML = collectionNote(o);
      $('.text-link:last-child', $('.actions', card)).href = detailLink(o);
      const select = $('select', card);
      riderOptions(select, riders, o.riderId);
      select.disabled = terminal(o) || !riders.length;
      select.onchange = () =>
        working(select, async () => {
          try {
            await post(`orders/${o.id}/assign`, { riderId: select.value || null });
            toast(select.value ? 'Rider assigned.' : 'Rider removed.');
            await load();
          } catch (error) {
            select.value = o.riderId || '';
            throw error;
          }
        });
      $('.next-action', card).innerHTML = progressButton(o);
      box.append(card);
    });
  }
  async function load() {
    orders = await allOrders();
    render();
  }
  attachProgress(box, load);
  tabBar(bar, (tab) => {
    selected = tab;
    rememberQuery({ tab });
    render();
  });
  await load();
}
async function initRider() {
  // /orders is scoped to the current rider on the server. No other route's deliveries are sent here.
  const orders = await allOrders();
  const bar = byId('rider-tabs');
  const box = byId('rider-orders');
  const focus = Number(params.get('focus'));
  let selected = orders.find((o) => o.id === focus)?.status === 'delivered' ? 'delivered' : 'active';
  markTab(bar, selected);
  function render() {
    const active = orders.filter((o) => !terminal(o));
    const delivered = orders.filter((o) => o.status === 'delivered');
    const shown = selected === 'active' ? active : delivered;
    $('[data-tab=active]', bar).textContent = `Active (${active.length})`;
    $('[data-tab=delivered]', bar).textContent = `Delivered (${delivered.length})`;
    box.replaceChildren();
    if (!shown.length)
      box.innerHTML = empty(
        'No deliveries here',
        selected === 'active' ? 'New assignments will appear here.' : 'Your completed deliveries will appear here.',
        '',
        '',
        'truck',
      );
    for (const o of shown) {
      const card = clone('rider-card');
      const form = $('form', card);
      const submit = $('button', form);
      const collection = $('.check-row', form);
      const checkbox = field(form, 'collected');
      const panel = $('.rider-payment', card);
      card.id = `parcel-${o.id}`;
      card.classList.toggle('focused', o.id === focus);
      $('.order-labels', card).innerHTML = `<b>${esc(o.orderNumber)}</b>${statusBadge(o.status)}`;
      $('.address', card).innerHTML = addressMarkup(o);
      $('.call-customer', card).href = `tel:${o.customerPhone}`;
      $('.open-map', card).href =
        `https://www.google.com/maps/search/?api=1&query=${url(`${o.deliveryAddress}, ${o.zoneName}, Kenya`)}`;
      $('.parcel', card).innerHTML = o.items
        .map((item) => miniProduct(item.productName, item.imagePath, `Quantity: ${item.quantity}`))
        .join('');
      const leaving = o.status === 'packed';
      function update(next) {
        Object.assign(o, next);
        const cash = o.status === 'out_for_delivery' && due(o).balance > 0;
        const pending = o.payments.some((p) => p.method === 'mpesa' && p.status === 'pending' && p.ageSeconds < 180);
        $('.collection-note', card).innerHTML = collectionNote(o, true);
        form.hidden = !leaving && o.status !== 'out_for_delivery';
        if (form.hidden && !terminal(o))
          $('.collection-note', card).insertAdjacentHTML(
            'beforeend',
            '<p class="hint">Wait for the store to pack the parcel before leaving.</p>',
          );
        collection.hidden = !cash;
        checkbox.disabled = pending;
        checkbox.checked = false;
        $('span', collection).textContent = `The customer paid me ${kes(due(o).balance)} in cash`;
        submit.textContent = leaving ? 'Start delivery' : 'Mark delivered';
        submit.disabled = cash;
        checkbox.onchange = () => (submit.disabled = cash && !checkbox.checked);
        panel.hidden = !(cash && (state.settings?.mpesaReady || pending));
        if (!panel.hidden) paymentPanel(panel, o, 'rider', update);
        else {
          clearTimeout(panel.paymentTimer);
          panel.replaceChildren();
        }
      }
      bindForm(form, async (body) => {
        const { order } = await post(`orders/${o.id}/status`, {
          status: leaving ? 'out_for_delivery' : 'delivered',
          note: body.note,
          collectedPayment: !leaving && checkbox.checked,
        });
        Object.assign(o, order);
        toast(`${o.orderNumber} · ${statusNames[o.status]}`);
        render();
      });
      update(o);
      box.append(card);
    }
  }
  tabBar(bar, (tab) => {
    selected = tab;
    render();
  });
  render();
  if (focus) byId(`parcel-${focus}`)?.scrollIntoView({ block: 'center' });
}

// -------- Owner: customer and team accounts -----------------------------------
function showTemporaryPassword(person, password) {
  const dialog = openDialog(
    'Temporary password',
    `<p>Give this password to <strong>${esc(person.name)}</strong> (${esc(person.email)}) privately. It’s shown only once.</p>
    <div class="password-display">${esc(password)}</div><p class="small muted mt-3">They must choose their own password when they next sign in.</p>
    <div class="actions mt-4"><button class="btn btn-primary" type="button" data-copy="${esc(password)}">${icon('copy')} Copy password</button>
    ${person.phone ? `<a class="btn btn-outline" target="_blank" rel="noreferrer" href="https://wa.me/${url(person.phone)}?text=${url(`EYNK Store sign-in: ${person.email}. Temporary password: ${password}. Please change it when you sign in.`)}">Share on WhatsApp</a>` : ''}</div>`,
  );
  const btn = $('[data-copy]', dialog);
  btn.onclick = () => copyText(btn);
}
function accountResetButton(u) {
  return `<button type="button" class="btn btn-outline btn-sm" data-reset="${u.id}">${icon('key-round')} Reset password</button>`;
}
async function initPeople() {
  const team = PAGE === 'staff';
  const box = byId(team ? 'team-list' : 'customer-list');
  let users = [];
  let tab = 'staff';
  function render() {
    if (team) {
      const list = users.filter((u) => u.role === tab);
      for (const button of $$('#team-tabs button')) {
        const role = button.dataset.tab;
        button.textContent = `${role === 'staff' ? 'Staff' : 'Riders'} (${users.filter((u) => u.role === role).length})`;
      }
      byId('owner-list').innerHTML = users
        .filter((u) => u.role === 'owner')
        .map((u) => `<p>${esc(u.name)} · ${esc(u.email)}</p>`)
        .join('');
      box.innerHTML = list.length
        ? table(
            ['Name', 'Email', 'Phone', 'Status', 'Actions'],
            list.map(
              (u) => `<tr>
        <td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td>${esc(u.phone || '—')}</td>
        <td><span class="pill ${u.active ? 'success' : 'danger'}">${u.active ? 'Active' : 'Deactivated'}</span> ${u.mustChangePassword ? '<span class="pill warning">Must set password</span>' : ''}</td>
        <td><div class="actions">${accountResetButton(u)}<button type="button" data-toggle-user="${u.id}" class="btn btn-sm ${u.active ? 'btn-danger-soft' : 'btn-outline'}">${u.active ? 'Deactivate' : 'Reactivate'}</button></div></td></tr>`,
            ),
          )
        : empty(`No ${tab} accounts yet`, 'Use the form above to add a team member.', '', '', 'users-round');
    } else {
      const term = byId('customer-search').value.toLowerCase().trim();
      const list = users.filter((u) => `${u.name} ${u.email} ${u.phone}`.toLowerCase().includes(term));
      byId('customer-count').textContent = countText(list.length, 'customer');
      if (!list.length) {
        box.innerHTML = term
          ? empty('No matches', 'Try another name or phone number.', '', '', 'search')
          : empty('No customer accounts yet', 'Customers will appear here after registering.', '', '', 'users-round');
        return;
      }
      const grid = clone('customer-table');
      $('tbody', grid).innerHTML = list
        .map(
          (u) => `<tr>
        <td><b>${esc(u.name)}</b><small class="muted d-block">${esc(u.email)}</small></td>
        <td>${esc(u.phone || '—')}</td><td>${dateText(u.createdAt, false)}</td><td>${u.orderCount}</td><td>${kes(u.totalSpent)}</td>
        <td><div class="actions"><a class="text-link" href="orders.html?q=${url(u.phone || u.name)}">Orders</a>${accountResetButton(u)}</div></td>
      </tr>`,
        )
        .join('');
      box.replaceChildren(labeledTable(grid));
    }
  }
  async function load() {
    users = (await api(team ? 'users' : 'users?role=customer')).users;
    render();
  }
  if (team) {
    const tabs = byId('team-tabs');
    tabBar(tabs, (value) => {
      tab = value;
      render();
    });
    bindForm(byId('create-team'), async (data, button, form) => {
      const result = await post('users', data);
      showTemporaryPassword(result.user, result.temporaryPassword);
      tab = result.user.role;
      markTab(tabs, tab);
      form.reset();
      await load();
    });
  } else byId('customer-search').oninput = render;
  box.onclick = (event) => {
    const btn = event.target.closest('button');
    if (!btn) return;
    const user = users.find((u) => u.id === Number(btn.dataset.reset || btn.dataset.toggleUser));
    if (!user) return;
    if (btn.dataset.reset) {
      confirmAction(
        'Reset password?',
        `Verify ${user.name}’s identity first. This signs them out and replaces their current password with a temporary one.`,
        'Reset password',
        async () => {
          const result = await patch(`users/${user.id}`, { action: 'reset_password' });
          showTemporaryPassword(user, result.temporaryPassword);
          user.mustChangePassword = true;
          user.active = true;
          render();
        },
        true,
      );
    } else {
      const title = user.active ? 'Deactivate' : 'Reactivate';
      confirmAction(
        `${title} ${user.name}?`,
        user.active ? 'This signs them out and prevents future sign-in.' : 'This will allow them to sign in again.',
        title,
        async () => {
          const result = await patch(`users/${user.id}`, { active: !user.active });
          Object.assign(user, result.user);
          render();
          toast('Account updated.');
        },
        user.active,
      );
    }
  };
  await load();
}

// -------- reports.html --------------------------------------------------------
function initReports() {
  const form = byId('report-dates');
  let period = 'day';
  let request = 0;
  const box = byId('report-data');
  async function load(range = {}) {
    const ticket = ++request;
    if (range.from && range.to < range.from) return toast('Start date must not be after the end date.', 'error');
    box.setAttribute('aria-busy', 'true');
    try {
      const data = await api('reports?' + new URLSearchParams({ period, ...range }));
      if (ticket !== request) return;
      const totals = data.totals;
      byId('page-status').hidden = true;
      byId('date-range').textContent = `${range.from || data.from} to ${range.to || data.to}`;
      for (const key of ['revenue', 'collected', 'outstanding']) byId(key).textContent = kes(totals[key]);
      byId('order-count').textContent = totals.orders;
      byId('sales-hint').textContent =
        `Excludes cancelled orders · Average ${kes(totals.averageOrder)} · Delivered ${kes(totals.deliveredRevenue)}`;
      chart(
        byId('sales-chart'),
        data.buckets.map((b) => ({ ...b, label: b.label.slice(5) })),
      );
      byId('best-sellers').innerHTML =
        data.bestSellers
          .map((product) =>
            miniProduct(product.name, product.image, `${product.qty} sold`, `<b>${kes(product.revenue)}</b>`),
          )
          .join('') || '<p class="muted">No items sold in this period.</p>';
      const max = Math.max(1, ...data.byStatus.map((s) => s.count));
      byId('by-status').innerHTML = data.byStatus
        .map(
          (
            s,
          ) => `<div class="bar-row"><div class="spread"><span>${esc(statusNames[s.status])}</span><strong>${s.count}</strong></div>
        <progress value="${s.count}" max="${max}" aria-label="${esc(statusNames[s.status])}"></progress></div>`,
        )
        .join('');
    } catch (error) {
      report(error);
    } finally {
      if (request === ticket) box.removeAttribute('aria-busy');
    }
  }
  tabBar(byId('report-period'), (value) => {
    period = value;
    form.reset();
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    load(dataOf(form));
  };
  form.onreset = () => load();
  return load();
}

// -------- settings.html -------------------------------------------------------
async function initSettings() {
  const tabs = byId('setting-tabs');
  function showTab(value) {
    markTab(tabs, value);
    $$('[data-panel]').forEach((panel) => (panel.hidden = panel.dataset.panel !== value));
    rememberQuery({ tab: value });
  }
  tabBar(tabs, showTab);
  if (['store', 'zones', 'mpesa', 'email'].includes(params.get('tab'))) showTab(params.get('tab'));
  const store = byId('settings-form');
  const deposit = byId('deposit-form');
  const mpesa = byId('mpesa-form');
  const test = byId('test-prompt');
  const email = byId('email-check');
  if (!state.settings || !state.readiness)
    throw new Error('Could not open store settings. Sign in as the owner or refresh.');
  function hint() {
    const till = field(mpesa, 'mpesaType').value === 'till';
    byId('shortcode-label').textContent = till ? 'Store / head office number' : 'Paybill number';
    byId('shortcode-hint').textContent = till
      ? `The store number signs the request. Payments go to Till ${state.settings.tillNumber || '(not set)'}.`
      : 'Enter your business shortcode. Test Paybill: 174379.';
  }
  function readiness() {
    const s = state.settings;
    const ready = state.readiness;
    byId('mpesa-state').innerHTML =
      `<span class="pill ${ready.configured ? 'success' : 'warning'}">${ready.configured ? 'Configured' : 'Off'}</span>`;
    let note = !ready.configured ? notice('Still needed: ' + ready.missing.join(', ') + '.', 'warning') : '';
    if (ready.configured && ready.env === 'sandbox')
      note += notice('Test mode uses simulated payments, not real money.', 'warning');
    if (ready.envOverrides.length) note += notice(`Server settings take priority: ${ready.envOverrides.join(', ')}.`);
    byId('mpesa-hint').innerHTML = note;
    for (const [key, has] of [
      ['mpesaConsumerKey', s.hasConsumerKey],
      ['mpesaConsumerSecret', s.hasConsumerSecret],
      ['mpesaPasskey', s.hasPasskey],
    ]) {
      field(mpesa, key).placeholder = has ? 'Saved. Leave blank to keep it' : '';
    }
    hint();
  }
  [store, deposit, mpesa].forEach((form) => {
    setFields(form, state.settings);
    bindForm(form, async (body) => {
      const result = await patch('settings', body);
      state.settings = { ...result.settings, mpesaReady: result.mpesaReadiness.configured };
      state.readiness = result.mpesaReadiness;
      setFields(form, state.settings);
      $$('input[type=password]', form).forEach((input) => (input.value = ''));
      setSuccess(form, result.message);
      readiness();
      renderFooter();
    });
  });
  field(mpesa, 'mpesaType').onchange = hint;
  byId('use-site').onclick = () => (field(mpesa, 'mpesaCallbackUrl').value = SERVER || location.origin);
  readiness();
  field(test, 'phone').value = state.user.phone;
  bindForm(test, async (body) => {
    const result = await post('settings/mpesa-test', body);
    $('.form-feedback', test).innerHTML = notice(result.message, result.sent ? 'success' : 'error');
  });
  bindForm(email, async (body, button) => {
    const send = button?.value === 'send';
    byId('check-results').replaceChildren();
    if (send && !body.to) throw new Error('Enter the email address for your test.');
    const data = await post('admin/email-check', send ? body : {});
    byId('check-results').innerHTML = data.steps
      .map((step) => notice(`${step.step}: ${step.detail}`, step.ok ? 'success' : 'error'))
      .join('');
  });
  const list = byId('zone-list');
  async function zones() {
    const result = await api('delivery-zones?all=1');
    list.replaceChildren();
    if (!result.zones.length) list.innerHTML = empty('No delivery zones', 'Add the first area above.');
    for (const zone of result.zones) {
      const form = clone('zone-editor');
      $('h2', form).textContent = zone.name;
      setFields(form, zone);
      bindForm(form, async (data) => {
        const { zone: next } = await patch(`delivery-zones/${zone.id}`, {
          ...data,
          active: field(form, 'active').checked,
        });
        setFields(form, next);
        $('h2', form).textContent = next.name;
        setSuccess(form, 'Delivery zone updated.');
      });
      list.append(form);
    }
  }
  bindForm(byId('add-zone'), async (body, button, form) => {
    await post('delivery-zones', body);
    form.reset();
    toast('Delivery zone added.');
    await zones();
  });
  await zones();

  // Convenience for the project owner during the demo, not a live shop feature.
  const demo = await api('demo-info');
  if (demo.available) {
    const download = byId('frontend-export');
    download.href = `${SERVER}/eynk-frontend.zip`;
    download.hidden = false;
  }
}

// -------- One document = one entry. No client-side router. ---------------------
const pages = {
  index: initHome,
  shop: initShop,
  product: initProduct,
  cart: refreshCart,
  checkout: initCheckout,
  'order-success': initCustomerOrder,
  order: initCustomerOrder,
  myorders: initMyOrders,
  'sign-in': initSignIn,
  register: initRegister,
  'forgot-password': initRecovery,
  'password-reset': initRecovery,
  'change-password': initRecovery,
  account: initAccount,
  notifications: initNotifications,
  dashboard: initDashboard,
  products: initInventory,
  'product-edit': initProductEditor,
  'quick-add': initQuickAdd,
  categories: initCategories,
  pricing: initPricing,
  orders: initStoreOrders,
  'order-detail': initStoreOrder,
  deliveries: initDispatch,
  'my-deliveries': initRider,
  customers: initPeople,
  staff: initPeople,
  reports: initReports,
  settings: initSettings,
};
async function start() {
  const [auth, settings, categories] = await Promise.allSettled([api('auth/me'), api('settings'), getCategories()]);
  state.user = auth.value?.user || null;
  state.settings = settings.value?.settings || null;
  state.readiness = settings.value?.mpesaReadiness || null;
  state.categories = categories.value || [];
  renderHeader();
  renderFooter();
  if (auth.status === 'rejected' && document.body.dataset.roles) throw auth.reason;
  if (!routeAllowed()) return;
  $$('[data-owner]').forEach((el) => (el.hidden = !isOwner()));
  $$('[data-keep-next]').forEach((link) => {
    if (returnUrl()) link.href = `${link.getAttribute('href')}?next=${url(returnUrl())}`;
  });
  if (byId('payment-terms')) byId('payment-terms').textContent = paymentTerms();
  const issue = [auth, settings, categories].find((result) => result.status === 'rejected');
  if (issue) report(issue.reason);
  if (state.user && !state.user.mustChangePassword && PAGE !== 'notifications') {
    const sync = () => {
      if (!document.hidden)
        api('notifications')
          .then((d) => updateUnread(d.unread))
          .catch((error) => report(error));
    };
    sync();
    setInterval(sync, 45000);
  }
  await pages[PAGE]?.();
}
start().catch((error) => {
  // Remove stale loading messages; an error always leaves a visible retry action.
  $$('.loading').forEach((el) => el.remove());
  report(error);
});
