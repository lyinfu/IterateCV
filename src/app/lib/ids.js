import crypto from 'node:crypto';
import path from 'node:path';

// No i, l, o or u: suffixes stay readable and never spell much.
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const utf8 = new TextEncoder();

/**
 * A file-name-safe slug in any script: letters, combining marks and digits
 * are kept (`核心技能`, `café`, `हिन्दी`), everything else becomes "-".
 * Normalised to NFC, so the same title always gives the same bytes (macOS
 * and git otherwise may store one name in two forms). Capped at `maxBytes`
 * of UTF-8, not characters, since file names are limited in bytes and a CJK
 * character takes three; it is cut between whole characters.
 */
export function slugify(text, maxBytes = 60) {
    const slug = String(text ?? '')
        .normalize('NFC')
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '');
    let out = '';
    let bytes = 0;
    for (const { segment } of graphemes.segment(slug)) {
        bytes += utf8.encode(segment).length;
        if (bytes > maxBytes) {
            break;
        }
        out += segment;
    }
    return out.replace(/-+$/, '');
}

export function randomSuffix(length = 6) {
    const bytes = crypto.randomBytes(length);
    return Array.from(bytes, b => ALPHABET[b % ALPHABET.length]).join('');
}

/**
 * A new id such as `speedwagon-7q2k9d`: a slug of the hint plus a random
 * suffix. When the hint gives no slug (empty, or only punctuation and
 * emoji), the fallback is used, e.g. the record's type: `employment-7q2k9d`.
 * `exists` is checked here; the store's exclusive create is what finally
 * guarantees uniqueness.
 */
export function generateId(hint, fallback = 'rec', exists = () => false) {
    const prefix = slugify(hint) || slugify(fallback) || 'rec';
    for (let i = 0; i < 20; i++) {
        const id = `${prefix}-${randomSuffix()}`;
        if (!exists(id)) {
            return id;
        }
    }
    throw new Error('could not generate a free id');
}

/** Ids come from file names; this rejects anything that could escape a collection directory. */
export function isSafeName(name) {
    return typeof name === 'string'
        && name.length > 0
        && name.length <= 200
        && !name.startsWith('.')
        && !/[\\/\0]/.test(name)
        && path.basename(name) === name;
}
