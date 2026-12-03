const entities = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
const clockFormat = {timeZone:'Asia/Shanghai', hour12:false};

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => entities[char]);
export const fmtTime = seconds => new Date(seconds * 1000).toLocaleString('zh-CN', clockFormat);
export const shortTime = seconds => new Date(seconds * 1000).toLocaleTimeString('zh-CN', clockFormat);

export function inlineError(target, message) {
  target.textContent = message;
  target.hidden = !message;
  target.setAttribute('role', 'alert');
}

export function validRawNumericForm(form) {
  let firstInvalid;
  for (const input of form.querySelectorAll('[data-raw-number]')) {
    input.setCustomValidity('');
    if (input.disabled) continue;

    const raw = input.value.trim();
    const value = Number(raw);
    const min = input.getAttribute('min');
    const max = input.getAttribute('max');
    const step = input.getAttribute('step') || '1';
    const complete = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw);
    const steps = (value - Number(min)) / Number(step);
    const offStep = step !== 'any' && Math.abs(steps - Math.round(steps)) > 1e-8;
    const outside = (min !== null && value < Number(min)) || (max !== null && value > Number(max));
    if (raw === '' ? input.required : !complete || !Number.isFinite(value) || outside || offStep) {
      input.setCustomValidity('请填写范围内的完整数值；整数参数不能含小数。');
      firstInvalid ??= input;
    }
  }
  if (firstInvalid) {
    firstInvalid.reportValidity();
    firstInvalid.focus();
    return false;
  }
  return form.reportValidity();
}

export function createDom(env) {
  let timer;
  const dom = {
    $: selector => $(selector, env.document),
    $$: selector => $$(selector, env.document),
    escapeHTML, fmtTime, shortTime, inlineError, validRawNumericForm,
    toast(message, error = false) {
      const target = dom.$('#toast');
      target.textContent = message;
      target.classList.toggle('error', error);
      target.hidden = false;
      env.clearTimeout(timer);
      if (!error) timer = env.setTimeout(() => { target.hidden = true; }, 5000);
    },
  };
  return dom;
}
