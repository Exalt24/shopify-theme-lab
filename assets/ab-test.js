/*
  <ab-test>: a small A/B test harness that lives in the theme, with no third party tool.

  Bucketing. A visitor gets a random id in a first party cookie (_tl_vid, one year, SameSite=Lax). The variant is a
  stable function of that id and the experiment's name: the hash of "<experiment>:<visitor>" picks one of 10000 buckets,
  and a bucket below split * 100 is variant B, the rest is A (the control). The same visitor in two experiments gets
  two unrelated draws, and the same visitor in the same experiment always gets the same one.
  The result is also written to a second cookie (_tl_ab), and that stored result wins over the hash. So changing the split
  in the middle of a test does not move anyone who has already been placed.
  If the cookie cannot be written, the visitor is shown the control and is not counted: a visitor who would get a new id
  on every page would be re-rolled on every page and would poison the numbers.

  Rendering. The section prints both variants. CSS hides both until this element has chosen one, and the element chooses in
  connectedCallback, which runs when the parser reaches the tag (this file is a plain blocking script before it, on purpose:
  a deferred one would paint the control first). With no JavaScript, or if this file never loads, the control is shown.

  Events, pushed to window.dataLayer with flat snake_case parameters, the shape a GA4 event has in Google Tag Manager:
    { event: 'experiment_exposure',  experiment_id, variant_id }
    { event: 'experiment_conversion', experiment_id, variant_id, conversion_name }
  One exposure per experiment per page load, and one conversion per experiment, per conversion name, per page load, and
  never before the exposure. A conversion is the DOM event named in data-conversion-event (default cart:added, which
  <bundle-add-to-cart> dispatches) or a click on an element with the data-ab-convert attribute.

  data-mode: "running" (split and count), "control_only" (everyone sees A, nothing counted), "variant_only" (everyone sees B,
  nothing counted: the winner has been shipped). data-preview (set in the theme editor) shows both variants and counts nothing.
*/
(function (root) {
  'use strict';

  const VISITOR_COOKIE = '_tl_vid';
  const ASSIGN_COOKIE = '_tl_ab';
  const ONE_YEAR = 31536000;
  const BUCKETS = 10000;
  const NAME_RE = /^[a-z0-9-]{1,40}$/;

  // FNV-1a over the UTF-16 units, then the murmur3 finaliser so that near-identical inputs land far apart.
  function hash32(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  }

  function bucket(visitor, experiment) {
    return hash32(`${experiment}:${visitor}`) % BUCKETS;
  }

  // split is the percentage of traffic that sees B. Anything that is not a number from 0 to 100 means nobody sees B.
  function clampSplit(split) {
    const n = Number(split);
    if (!Number.isFinite(n)) return 0;
    return Math.min(100, Math.max(0, n));
  }

  function pick(visitor, experiment, split) {
    return bucket(visitor, experiment) < clampSplit(split) * (BUCKETS / 100) ? 'b' : 'a';
  }

  function readCookie(name) {
    const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
    return hit ? hit.slice(name.length + 1) : '';
  }

  function writeCookie(name, value) {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${value}; path=/; max-age=${ONE_YEAR}; SameSite=Lax${secure}`;
  }

  function newVisitorId() {
    const bytes = new Uint8Array(16);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // The visitor id, or '' when the browser will not keep a cookie.
  function visitorId() {
    const have = readCookie(VISITOR_COOKIE);
    if (/^[0-9a-f]{32}$/.test(have)) return have;
    const fresh = newVisitorId();
    writeCookie(VISITOR_COOKIE, fresh);
    return readCookie(VISITOR_COOKIE) === fresh ? fresh : '';
  }

  // "name.b~other.a" -> { name: 'b', other: 'a' }; anything malformed is dropped, never thrown.
  function readAssignments() {
    const out = {};
    for (const pair of readCookie(ASSIGN_COOKIE).split('~')) {
      const [name, variant] = pair.split('.');
      if (NAME_RE.test(name || '') && (variant === 'a' || variant === 'b')) out[name] = variant;
    }
    return out;
  }

  function writeAssignment(name, variant) {
    const all = readAssignments();
    all[name] = variant;
    // Newest last, at most 20: a cookie has a size limit and old experiments do not matter.
    const pairs = Object.keys(all).slice(-20).map((key) => `${key}.${all[key]}`);
    writeCookie(ASSIGN_COOKIE, pairs.join('~'));
  }

  // The decision for one experiment: { variant, counted }.
  function enroll(name, split, mode) {
    if (!NAME_RE.test(name || '')) return { variant: 'a', counted: false };
    if (mode === 'control_only') return { variant: 'a', counted: false };
    if (mode === 'variant_only') return { variant: 'b', counted: false };
    const visitor = visitorId();
    if (!visitor) return { variant: 'a', counted: false };
    const stored = readAssignments()[name];
    const variant = stored || pick(visitor, name, split);
    if (!stored) writeAssignment(name, variant);
    return { variant, counted: true };
  }

  const seen = (root.__tlAb = root.__tlAb || { exposed: {}, converted: {} });
  function push(payload) {
    root.dataLayer = root.dataLayer || [];
    root.dataLayer.push(payload);
  }

  if (typeof customElements !== 'undefined' && !customElements.get('ab-test')) {
    class AbTest extends HTMLElement {
      connectedCallback() {
        this.name = this.dataset.experiment || '';
        const result = this.hasAttribute('data-preview')
          ? { variant: 'a', counted: false }
          : enroll(this.name, this.dataset.split, this.dataset.mode || 'running');
        this.dataset.variant = result.variant;
        this.counted = result.counted;
        if (!this.counted) return;
        if (!seen.exposed[this.name]) {
          seen.exposed[this.name] = true;
          push({ event: 'experiment_exposure', experiment_id: this.name, variant_id: result.variant });
        }
        this.eventName = this.dataset.conversionEvent || 'cart:added';
        this.onEvent = () => this.convert(this.eventName);
        this.onClick = (event) => {
          if (event.target.closest && event.target.closest('[data-ab-convert]')) this.convert('click');
        };
        document.addEventListener(this.eventName, this.onEvent);
        this.addEventListener('click', this.onClick);
      }

      disconnectedCallback() {
        if (this.onEvent) document.removeEventListener(this.eventName, this.onEvent);
        if (this.onClick) this.removeEventListener('click', this.onClick);
        this.onEvent = null;
        this.onClick = null;
      }

      convert(conversionName) {
        const key = `${this.name}:${conversionName}`;
        if (!seen.exposed[this.name] || seen.converted[key]) return;
        seen.converted[key] = true;
        push({ event: 'experiment_conversion', experiment_id: this.name, variant_id: this.dataset.variant, conversion_name: conversionName });
      }
    }
    customElements.define('ab-test', AbTest);
  }

  const api = { hash32, bucket, pick, clampSplit, enroll, BUCKETS };
  root.ThemeLabAB = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
