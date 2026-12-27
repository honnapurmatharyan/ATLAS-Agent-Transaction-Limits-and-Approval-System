// ATLAS Cart Capture: content script. It runs on the trusted India stores listed in
// manifest.json (mirroring backend/atlas/seller_trust.py) and on any other site only
// after you turn capture on for that site in the extension popup.
//
// When you click Add to cart / Add to bag / Buy now, this script stops the store's
// own action, reads what the page shows (product, price, selected options) and,
// after you confirm, sends it to your local ATLAS. The store's real cart is not used.
// Page content is untrusted: it is only displayed with textContent and the backend
// re-checks the seller (look-alike and unsafe sites are refused).
(() => {
  if (window.__atlasCaptureLoaded) return
  window.__atlasCaptureLoaded = true
  const ADD_TO_CART_TEXT = /\b(add to (cart|bag|basket)|add to my bag|buy now|buy it now)\b/i
  // Some stores (Flipkart, Myntra) draw the button as a plain box. Only a box that says nothing else counts.
  const ONLY_ADD_TO_CART = /^\W*(add to (cart|bag|basket)|add to my bag|buy now|buy it now|buy at (₹|rs\.?) ?[\d,.]+)\W*$/i
  const ADD_TO_CART_ATTR = /(add[-_ ]?to[-_ ]?(cart|bag|basket)|addtocart|addtobag|buy[-_ ]?now)/i
  let captureEnabled = true
  let overlayOpen = false

  chrome.storage.local.get('captureEnabled', ({ captureEnabled: value }) => { captureEnabled = value !== false })
  chrome.storage.onChanged.addListener(changes => {
    if (changes.captureEnabled) captureEnabled = changes.captureEnabled.newValue !== false
  })

  const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

  function controlLabel(el) {
    return clean([el.innerText || el.textContent, el.value, el.getAttribute('aria-label'), el.getAttribute('title')].filter(Boolean).join(' '), 200)
  }

  function addToCartControl(target) {
    const el = target instanceof Element ? target.closest('button, a, input[type="submit"], input[type="button"], [role="button"]') : null
    if (!el) return addToCartBox(target)
    if (ADD_TO_CART_TEXT.test(controlLabel(el))) return el
    const attrs = ['id', 'name', 'class', 'data-testid', 'data-test', 'data-qa', 'data-auto-id', 'data-action']
      .map(name => el.getAttribute(name) || '').join(' ')
    return ADD_TO_CART_ATTR.test(attrs) ? el : addToCartBox(target)
  }

  function addToCartBox(target) {
    let el = target instanceof Element ? target : null
    for (let up = 0; el && el !== document.body && up < 5; up += 1, el = el.parentElement) {
      if (ONLY_ADD_TO_CART.test(clean(el.innerText || el.textContent, 60))) return el
    }
    return null
  }

  // Price strings like "11,795.00" -> integer paise, without floating point.
  function rupeesToPaise(value) {
    const match = String(value ?? '').replace(/[,\s]/g, '').match(/^(\d{1,7})(?:\.(\d{1,2}))?$/)
    if (!match) return null
    const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || 0)
    return paise > 0 ? paise : null
  }

  function* walk(value) {
    if (Array.isArray(value)) { for (const item of value) yield* walk(item); return }
    if (value && typeof value === 'object') {
      yield value
      for (const key of ['@graph', 'mainEntity', 'itemListElement']) if (value[key]) yield* walk(value[key])
    }
  }

  function fromJsonLd() {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data
      try { data = JSON.parse(script.textContent || '') } catch { continue }
      for (const node of walk(data)) {
        const types = [].concat(node['@type'] || [])
        if (!types.includes('Product') && !types.includes('ProductGroup')) continue
        for (const offer of walk(node.offers || [])) {
          const currency = String(offer.priceCurrency || '').toUpperCase()
          if (currency && currency !== 'INR') continue
          const paise = rupeesToPaise(offer.price ?? offer.lowPrice)
          if (paise) return { title: clean(node.name, 240), paise }
        }
        if (node.name) return { title: clean(node.name, 240), paise: null }
      }
    }
    return null
  }

  function fromMeta() {
    const amount = document.querySelector('meta[property="product:price:amount"], meta[itemprop="price"]')
    const currency = document.querySelector('meta[property="product:price:currency"], meta[itemprop="priceCurrency"]')
    if (!amount) return null
    if (currency && String(currency.getAttribute('content')).toUpperCase() !== 'INR') return null
    return rupeesToPaise(amount.getAttribute('content'))
  }

  function priceTextNear() {
    const nodes = document.querySelectorAll('[itemprop="price"], [class*="price" i], [data-testid*="price" i], [id*="price" i]')
    for (const node of nodes) {
      const text = clean(node.innerText || node.textContent, 120)
      if (/₹|\bRs\.?|\bINR\b/i.test(text) && node.getClientRects().length > 0) return text
    }
    return ''
  }

  function labelFor(el) {
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
      if (label) return clean(label.textContent, 30)
    }
    return clean(el.getAttribute('aria-label') || el.getAttribute('name') || '', 30)
  }

  function selectedOptions() {
    const root = document.querySelector('main') || document.body
    const parts = []
    for (const select of root.querySelectorAll('select')) {
      const option = select.selectedOptions[0]
      const text = clean(option?.textContent, 40)
      if (option && option.value && text && !/^(select|choose|sort|most |newest|highest|lowest)/i.test(text)) parts.push(`${labelFor(select) || 'Option'}: ${text}`)
    }
    for (const radio of root.querySelectorAll('input[type="radio"]:checked')) {
      const label = clean(radio.closest('label')?.textContent || labelFor(radio) || radio.value, 40)
      if (label) parts.push(label)
    }
    for (const el of root.querySelectorAll('[aria-checked="true"], [aria-pressed="true"], [aria-selected="true"]')) {
      if (el.closest('nav, header, footer, [role="tablist"]') || el.getAttribute('role') === 'tab') continue
      const text = clean(el.getAttribute('aria-label') || el.textContent, 40)
      if (text) parts.push(text)
    }
    return clean([...new Set(parts)].join(' · '), 160)
  }

  function readProduct() {
    const ld = fromJsonLd()
    const metaPaise = ld?.paise ? null : fromMeta()
    const title = ld?.title
      || clean(document.querySelector('meta[property="og:title"]')?.getAttribute('content'), 240)
      || clean(document.querySelector('h1')?.textContent, 240)
      || clean(document.title, 240)
    const paise = ld?.paise ?? metaPaise ?? null
    const priceOrigin = ld?.paise ? 'json-ld' : metaPaise ? 'meta' : 'page-text'
    const url = location.href.split('#')[0]
    return { url, title, paise, priceText: paise ? '' : priceTextNear(), priceOrigin, options: selectedOptions() }
  }

  function showOverlay(product) {
    overlayOpen = true
    const host = document.createElement('div')
    host.style.cssText = 'all: initial; position: fixed; top: 16px; right: 16px; z-index: 2147483647;'
    const shadow = host.attachShadow({ mode: 'closed' })
    shadow.innerHTML = `
      <style>
        .card { font: 14px system-ui, sans-serif; width: 340px; background: #fff; color: #1d2433; border-radius: 14px;
                box-shadow: 0 12px 40px rgba(16,24,40,.25); padding: 16px; border: 1px solid #d0d5dd; }
        .tag { font-size: 11px; font-weight: 700; letter-spacing: .06em; color: #1d4ed8; }
        h2 { font-size: 15px; margin: 6px 0 12px; line-height: 1.3; }
        label { display: block; font-size: 11px; font-weight: 600; color: #475467; margin: 10px 0 4px; text-transform: uppercase; }
        input { box-sizing: border-box; width: 100%; padding: 8px; border: 1px solid #d0d5dd; border-radius: 8px; font: inherit; }
        .note { font-size: 12px; color: #475467; margin: 10px 0 0; line-height: 1.4; }
        .row { display: flex; gap: 8px; margin-top: 14px; }
        button { flex: 1; padding: 9px; border-radius: 8px; border: 0; font: inherit; font-weight: 600; cursor: pointer; }
        .primary { background: #1d4ed8; color: #fff; } .secondary { background: #f2f4f7; color: #1d2433; }
        .msg { font-size: 13px; margin-top: 10px; } .err { color: #b42318; } .ok { color: #067647; }
      </style>
      <div class="card" role="dialog" aria-label="ATLAS simulation cart">
        <div class="tag">ATLAS SIMULATION · NO REAL ORDER</div>
        <h2 id="title"></h2>
        <label for="price">Price shown on this page (₹)</label>
        <input id="price" readonly />
        <label for="options">Your selected colour, size, model</label>
        <input id="options" maxlength="160" placeholder="e.g. Black · UK 8" />
        <p class="note">The store's real cart was not used. ATLAS will show this item for your review; fake money moves only if you approve it there.</p>
        <div class="msg" id="msg"></div>
        <div class="row"><button class="secondary" id="cancel" type="button">Cancel</button><button class="primary" id="add" type="button">Add to ATLAS cart</button></div>
      </div>`
    const $ = id => shadow.getElementById(id)
    $('title').textContent = product.title || 'Product on this page'
    const initialPrice = product.paise ? (product.paise / 100).toFixed(2) : ''
    $('price').value = initialPrice
    if (!initialPrice) $('price').placeholder = product.priceText ? `Page shows: ${product.priceText}` : 'Not found, so ATLAS cannot pay for it'
    $('options').value = product.options
    const close = () => { host.remove(); overlayOpen = false }
    $('cancel').addEventListener('click', close)
    $('add').addEventListener('click', () => {
      const paise = product.paise // only what the page itself says; nobody can type a price
      $('add').disabled = true
      $('msg').className = 'msg'; $('msg').textContent = 'Sending to ATLAS…'
      chrome.runtime.sendMessage({ type: 'capture', payload: {
        url: product.url, title: product.title || document.title, page_price_paise: paise,
        price_text: paise ? '' : product.priceText, price_origin: paise ? product.priceOrigin : (product.priceText ? 'page-text' : 'none'),
        selected_options: clean($('options').value, 160),
      } }, response => {
        if (response?.ok) {
          const unknown = response.capture?.seller_trust === 'unknown'
          $('msg').className = 'msg ok'
          $('msg').textContent = unknown ? 'Added. ⚠ This seller is not on the ATLAS trusted list; it can be paid only if you add it to your mandate in ATLAS.' : 'Added. ATLAS is open for your review.'
          setTimeout(close, unknown ? 3500 : 1800)
        }
        else { $('add').disabled = false; $('msg').className = 'msg err'; $('msg').textContent = response?.detail || 'ATLAS could not add this item.' }
      })
    })
    document.documentElement.appendChild(host)
    $('options').focus()
  }

  function intercept(event) {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!overlayOpen) showOverlay(readProduct())
  }

  window.addEventListener('click', event => {
    if (!captureEnabled || !event.isTrusted) return
    const control = addToCartControl(event.target)
    if (control) intercept(event)
  }, true)

  window.addEventListener('submit', event => {
    if (!captureEnabled || !event.isTrusted) return
    const submitter = event.submitter && addToCartControl(event.submitter)
    const action = event.target instanceof HTMLFormElement ? event.target.getAttribute('action') || '' : ''
    if (submitter || /\/(cart|bag|basket)(\/|\?|$)/i.test(action)) intercept(event)
  }, true)
})()
