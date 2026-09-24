// Declarative body validation. Every mutating route declares a schema and the
// handler only ever sees values that already passed it.
import { badRequest } from './errors.js';

export function validate(body, schema) {
  const out = {};
  const fields = {};
  for (const [key, rule] of Object.entries(schema)) {
    const raw = body?.[key];
    const missing = raw === undefined || raw === null || raw === '';

    if (missing) {
      if (rule.required) { fields[key] = 'Required.'; continue; }
      if ('default' in rule) out[key] = rule.default;
      continue;
    }

    let value = raw;
    switch (rule.type) {
      case 'string':
        if (typeof value !== 'string') { fields[key] = 'Must be text.'; continue; }
        value = rule.trim === false ? value : value.trim();
        if (rule.min && value.length < rule.min) { fields[key] = `Must be at least ${rule.min} characters.`; continue; }
        if (rule.max && value.length > rule.max) { fields[key] = `Must be at most ${rule.max} characters.`; continue; }
        if (rule.pattern && !rule.pattern.test(value)) { fields[key] = rule.message || 'Invalid format.'; continue; }
        break;
      case 'int':
        value = typeof value === 'number' ? value : Number(value);
        if (!Number.isInteger(value)) { fields[key] = 'Must be a whole number.'; continue; }
        if (rule.min !== undefined && value < rule.min) { fields[key] = `Must be at least ${rule.min}.`; continue; }
        if (rule.max !== undefined && value > rule.max) { fields[key] = `Must be at most ${rule.max}.`; continue; }
        break;
      case 'bool':
        value = value === true || value === 'true' || value === 1 || value === '1';
        break;
      case 'enum':
        if (!rule.values.includes(value)) { fields[key] = `Must be one of: ${rule.values.join(', ')}.`; continue; }
        break;
      case 'date':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
          fields[key] = 'Must be a date (YYYY-MM-DD).'; continue;
        }
        break;
      case 'object':
        if (typeof value !== 'object' || Array.isArray(value)) {
          fields[key] = 'Must be an object.'; continue;
        }
        if (rule.maxKeys && Object.keys(value).length > rule.maxKeys) {
          fields[key] = `At most ${rule.maxKeys} entries.`; continue;
        }
        break;
      case 'array':
        if (!Array.isArray(value)) { fields[key] = 'Must be a list.'; continue; }
        if (rule.max && value.length > rule.max) { fields[key] = `At most ${rule.max} items.`; continue; }
        if (rule.values) {
          const bad = value.filter((v) => !rule.values.includes(v));
          if (bad.length) { fields[key] = `Unknown values: ${bad.join(', ')}.`; continue; }
        }
        break;
      default:
        break;
    }
    out[key] = value;
  }

  if (Object.keys(fields).length) throw badRequest('Check the highlighted fields.', fields);
  return out;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PHONE_RE = /^\+?[0-9]{10,15}$/;

export function normalizePhone(phone) {
  const digits = phone.replace(/[^0-9]/g, '');
  return digits.length === 10 ? `+1${digits}` : `+${digits}`;
}
