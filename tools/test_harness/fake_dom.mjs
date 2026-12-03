const datasetKey = name => name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
export const descendants = node => (node.children || []).flatMap(child => [child, ...descendants(child)]);

export class FakeNode {
  constructor(tag = 'div', ownerDocument = null) {
    this.ownerDocument = ownerDocument;
    this.tagName = tag.toUpperCase();
    this.nodeType = tag === '#text' ? 3 : 1;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this.handlers = new Map();
    this.id = this.className = this._text = this._html = this._value = '';
    this.hidden = this.disabled = this.checked = this.open = false;
    this.isConnected = true;
    this.selectionStart = this.selectionEnd = 0;
    this.selectionDirection = 'none';
    this.validationMessage = '';
    this.validity = {valid: true};
    const classes = () => new Set(this.className.split(/\s+/).filter(Boolean));
    this.classList = {
      contains: value => classes().has(value),
      toggle: (value, enabled = !classes().has(value)) => {
        const names = classes();
        if (enabled) names.add(value); else names.delete(value);
        this.className = [...names].join(' ');
        return enabled;
      },
      add: (...values) => values.forEach(value => this.classList.toggle(value, true)),
      remove: (...values) => values.forEach(value => this.classList.toggle(value, false)),
    };
  }

  get value() { return this._value; }
  set value(value) { this._value = String(value); }
  get textContent() { return this._text + this.children.map(row => row.textContent || '').join(''); }
  set textContent(value) { this.replaceChildren(); this._text = String(value); }
  get nodeValue() { return this.textContent; }
  set nodeValue(value) { this.textContent = value; }
  get innerHTML() { return this._html; }
  set innerHTML(html) {
    this.replaceChildren();
    this._html = String(html);
    const stack = [this];
    const decode = text => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, key) =>
      ({amp:'&',lt:'<',gt:'>',quot:'"', '#39':"'"})[key]);
    if (!this.parseMarkup) {
      this._text = decode(this._html.replace(/<[^>]+>/g, ''));
      return;
    }
    for (const part of this._html.match(/<!--[\s\S]*?-->|<\/?[\w-]+(?:\s+(?:"[^"]*"|'[^']*'|[^'">])*)?\s*\/?>|[^<]+|</g) || []) {
      if (part.startsWith('<!--')) continue;
      if (part.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
      const tag = part.match(/^<([\w-]+)/);
      if (!tag) {
        const row = new FakeNode('#text', this.ownerDocument);
        row._text = decode(part);
        stack.at(-1).append(row);
        continue;
      }
      const child = new FakeNode(tag[1], this.ownerDocument);
      for (const [,name,double,single,bare] of part.slice(tag[0].length,-1).matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        const value = decode(double ?? single ?? bare ?? '');
        child.setAttribute(name, value);
        if (['checked','selected','disabled','required','hidden','open'].includes(name)) child[name] = true;
      }
      stack.at(-1).append(child);
      if (!['img','input','br','hr','meta','link','source','wbr','area','col'].includes(tag[1]) && !part.endsWith('/>')) stack.push(child);
    }
  }
  get childElementCount() { return this.children.length; }
  set childElementCount(value) { this.children.length = value; }
  get elements() {
    if (this._elements || this.tagName !== 'FORM') return this._elements;
    const controls = this.querySelectorAll('input,select,textarea,button');
    controls.namedItem = name => controls.find(node => node.name === name || node.id === name) || null;
    return controls;
  }
  set elements(controls) { this._elements = controls; }
  get firstChild() { return this.children[0] || null; }
  get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; }

  before(row) { this.parentNode.insertBefore(row, this); }
  insertBefore(row, next) {
    if (typeof row === 'string') {
      const text = new FakeNode('#text', this.ownerDocument);
      text.textContent = row;
      row = text;
    }
    row.remove?.();
    const index = next ? this.children.indexOf(next) : this.children.length;
    if (index < 0) throw new Error('insertBefore requires a direct child');
    this.children.splice(index, 0, row);
    row.parentNode = this;
    row.isConnected = this.isConnected;
  }
  append(...rows) { for (const row of rows) this.insertBefore(row, null); }
  prepend(...rows) { for (const row of rows.reverse()) this.insertBefore(row, this.firstChild); }
  remove() {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
    this.isConnected = false;
  }
  replaceChildren(...rows) {
    for (const child of this.children) { child.parentNode = null; child.isConnected = false; }
    this.children = [];
    this._html = this._text = '';
    if (rows.length) this.append(...rows);
  }
  contains(row) { return row === this || descendants(this).includes(row); }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name.startsWith('data-')) this.dataset[datasetKey(name)] = String(value);
    else if (name === 'class') this.className = String(value);
    else if (['hidden','disabled','required','open','multiple'].includes(name)) this[name] = true;
    else if (!['style','classList','value'].includes(name)) this[name] = value;
    else if (name === 'value') this.value = value;
  }
  getAttribute(name) {
    if (name.startsWith('data-')) return this.dataset[datasetKey(name)] ?? null;
    return this.attributes[name] ?? null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
    if (name.startsWith('data-')) delete this.dataset[datasetKey(name)];
    else if (name === 'class') this.className = '';
    else if (name === 'id') this.id = '';
    else if (['hidden','disabled','required','open','multiple'].includes(name)) this[name] = false;
  }
  matches(selector) {
    if (selector.includes(',')) return selector.split(',').some(part => this.matches(part.trim()));
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    const match = selector.match(/^([\w-]*)\[([\w-]+)(?:="([^"]*)")?\]$/);
    if (match) {
      const [,tag,name,value] = match;
      if (tag && tag.toUpperCase() !== this.tagName) return false;
      const attr = this.getAttribute(name) ?? this[name];
      return value === undefined ? attr != null && attr !== false : String(attr) === value;
    }
    return selector.toUpperCase() === this.tagName;
  }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest?.(selector) || null; }
  querySelectorAll(selector) { return descendants(this).filter(node => node.matches?.(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }

  addEventListener(name, callback, options = {}) {
    if (typeof options === 'boolean') options = {capture:options};
    if (options.signal?.aborted) return;
    if (!this.handlers.has(name)) this.handlers.set(name, new Set());
    const callbacks = this.handlers.get(name);
    const capture = !!options.capture;
    if ([...callbacks].some(row => row.callback === callback && row.capture === capture)) return;
    const registration = {callback, capture, once:!!options.once};
    callbacks.add(registration);
    options.signal?.addEventListener('abort', () => callbacks.delete(registration), {once:true});
    this.listeners[name] = (event = {}, phase) => {
      event.target ??= this;
      event.preventDefault ??= () => { event.defaultPrevented = true; };
      const results = [];
      for (const row of [...callbacks]) {
        if (!callbacks.has(row) || (phase !== undefined && row.capture !== phase)) continue;
        if (row.once) callbacks.delete(row);
        results.push(row.callback.call(this, event));
        if (event.immediatePropagationStopped) break;
      }
      return results.length === 1 ? results[0] : Promise.all(results);
    };
  }
  removeEventListener(name, callback, options = {}) {
    const callbacks = this.handlers.get(name);
    const capture = typeof options === 'boolean' ? options : !!options.capture;
    for (const row of callbacks || []) if (row.callback === callback && row.capture === capture) callbacks.delete(row);
  }
  dispatchEvent(event) { return this._dispatch(event, []); }
  _dispatch(event, results) {
    const ancestors = [];
    for (let node = this.parentNode; node; node = node.parentNode) ancestors.push(node);
    let stopped = false;
    const fields = {
      ...event, type:event.type, target:this, bubbles:!!event.bubbles, cancelable:!!event.cancelable,
      defaultPrevented:!!event.defaultPrevented,
      key:event.key, ctrlKey:event.ctrlKey, altKey:event.altKey,
      shiftKey:event.shiftKey, metaKey:event.metaKey,
      preventDefault() { if (this.cancelable) { this.defaultPrevented = true; event.preventDefault?.(); } },
      stopPropagation() { stopped = true; },
      stopImmediatePropagation() { stopped = this.immediatePropagationStopped = true; },
    };
    const invoke = (node, phase, capture) => {
      if (stopped) return;
      fields.currentTarget = node;
      fields.eventPhase = phase;
      results.push(node.listeners?.[event.type]?.(fields, capture));
      if (!capture && !fields.immediatePropagationStopped && typeof node['on'+event.type] === 'function') {
        const result = node['on'+event.type](fields);
        results.push(result);
        if (result === false) fields.preventDefault();
      }
    };
    for (const node of [...ancestors].reverse()) invoke(node, 1, true);
    invoke(this, 2, true);
    invoke(this, 2, false);
    if (fields.bubbles) for (const node of ancestors) invoke(node, 3, false);
    fields.currentTarget = null;
    fields.eventPhase = 0;
    return !fields.defaultPrevented;
  }
  fire(name, fields = {}) { return this.listeners[name]?.({type:name, target:this, ...fields}); }
  click() {
    if (this.disabled) return;
    const results = [];
    this._dispatch({type:'click', bubbles:true, cancelable:true}, results);
    return Promise.all(results);  // Fixtures may await async click handlers.
  }
  requestSubmit() {
    const results = [];
    this._dispatch({type:'submit', bubbles:true, cancelable:true}, results);
    return Promise.all(results);
  }
  showModal() { this.open = true; }
  close() { const wasOpen = this.open; this.open = false; if (wasOpen) this.fire('close'); }
  focus() { this.focused = true; if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  select() { this.setSelectionRange(0, this.value.length, 'none'); }
  setSelectionRange(start,end,direction) { Object.assign(this,{selectionStart:start,selectionEnd:end,selectionDirection:direction}); }
  setCustomValidity(text) { this.validationMessage = text; this.validity.valid = !text; }
  reportValidity() { return this.validity.valid && this.querySelectorAll('input').every(input => input.disabled || input.validity.valid); }
  scrollIntoView() {}
  insertAdjacentHTML(_position, html) { this._html += html; }
  getBoundingClientRect() { return {left:0,top:0,width:600,height:380,right:600,bottom:380}; }
}

export function element(id = '') {
  const node = new FakeNode();
  node.id = id;
  return node;
}

export function fakeDocument() {
  const document = new FakeNode('#document');
  document.createElement = tag => new FakeNode(tag, document);
  document.createTextNode = text => { const row = document.createElement('#text'); row.textContent = text; return row; };
  document.body = document.createElement('body');
  document.append(document.body);
  document.activeElement = document.body;
  return document;
}

export function fakeClock() {
  const timers = new Map();
  let next = 0, now = 0;
  return {
    now: () => now,
    setTimeout(fn, delay = 0) { timers.set(++next, {fn, at:now + delay}); return next; },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers].filter(([,timer]) => timer.at <= until).sort((a,b) => a[1].at-b[1].at)[0];
        if (!due) break;
        const [id, timer] = due;
        timers.delete(id); now = timer.at; timer.fn();
      }
      now = until;
    },
  };
}

// Each fixture owns a real panel and an isolated browser platform. Accessors
// also let a test replace a single transport or presenter while requests are pending.
export function createFixture(createPanel, overrides = {}) {
  const document = fakeDocument();
  const window = new FakeNode('window');
  Object.assign(window, {matchMedia:() => ({matches:false}), scrollY:0, scrollTo(){}, focus(){}});
  const env = {document, window, console, location:{hash:'',search:''}, history:{replaceState(){},pushState(){}},
    navigator:{}, crypto, AbortController, Event, Date, URL, URLSearchParams, FormData, Blob, WebAssembly,
    setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame:fn => fn(),
    fetch:async url => { throw new Error('Unexpected fixture request ' + url); }};
  const panel = createPanel(env);
  const context = {panel};
  for (const group of Object.values(panel)) {
    for (const key of Object.keys(group)) Object.defineProperty(context, key, {
      configurable:true, enumerable:true, get:() => group[key], set:value => { group[key] = value; },
    });
  }
  for (const key of ['Worker','ResizeObserver','Image','confirm']) Object.defineProperty(context,key,{
    get:() => env[key], set:value => { env[key] = value; },
  });
  Object.assign(context, overrides);
  if (overrides.document) {
    env.document.createTextNode ??= document.createTextNode;
    env.document.querySelector ??= overrides.$ || (() => null);
    env.document.querySelectorAll ??= overrides.$$ || (() => []);
  }
  return context;
}

