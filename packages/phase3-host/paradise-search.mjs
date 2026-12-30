// Pure local palette contract. This module never reads a workspace, launches
// tools, opens network connections, or grants authority. A trusted caller
// builds a short-lived visible snapshot and dispatches a navigation intent.
export const SEARCH_LIMITS = Object.freeze({ candidates: 200, displayed: 25, query: 256, title: 256, context: 384, opaque: 160, scopes: 8 });
export const SEARCH_ACTIONS = Object.freeze(['openRoute', 'openItem', 'previewItem', 'openTool']);
const kinds = new Set(['route', 'tool', 'widget', 'creation', 'profile', 'post', 'agent', 'conversation']);
const opaque = (v) => typeof v === 'string' && v.length > 0 && v.length <= SEARCH_LIMITS.opaque && /^[A-Za-z0-9._:-]+$/.test(v);
const unacceptable = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const bounded = (v, limit, empty = false) => typeof v === 'string' && (empty || v.trim().length > 0) && Buffer.byteLength(v) <= limit && !unacceptable.test(v);
const keys = (value, allowed, required = allowed) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const names = Object.keys(value);
  return names.every((name) => allowed.includes(name)) && required.every((name) => Object.hasOwn(value,name));
};
const compare = (a,b) => Buffer.compare(Buffer.from(a),Buffer.from(b));
// Deliberately locale-independent. Fold ASCII only, keep NFC Unicode so the
// same query ranks identically in Swift and Node, independent of user locale.
const normalize = (v) => v.normalize('NFC').replace(/[A-Z]/g, ch => ch.toLowerCase()).replace(/ +/g,' ').replace(/^ | $/g,'');
const subsequence = (q,t) => {
  const needle = [...q];
  if (needle.length < 2) return false;
  let i = 0;
  for (const ch of t) if (ch === needle[i] && ++i === needle.length) return true;
  return false;
};

function safeEntry(value, scopes) {
  if (!keys(value, ['id','kind','title','context','action','scope','actor','revision'], ['id','kind','title','action'])) return null;
  const {id, kind, title, action} = value;
  const context = value.context === undefined ? '' : value.context;
  if (!opaque(id) || !kinds.has(kind) || !bounded(title, SEARCH_LIMITS.title) ||
      !bounded(context, SEARCH_LIMITS.context, true) || !SEARCH_ACTIONS.includes(action)) return null;
  const scope = value.scope ?? null, actor = value.actor ?? null, revision = value.revision ?? null;
  const isStatic = scope === null && actor === null && revision === null;
  if (isStatic) {
    // A static route/tool is an inert shell navigation choice, never execution.
    if (action !== 'openRoute' || !['route','tool'].includes(kind)) return null;
  } else {
    if (!opaque(scope) || !opaque(actor) || !opaque(revision) ||
        !Object.hasOwn(scopes, scope) || scopes[scope].actor !== actor ||
        scopes[scope].revision !== revision) return null;
    // Scoped content can only be selected for inspection/opening. Never a
    // generic route payload, mutation, or command inferred from user text.
    if (action === 'openRoute') return null;
  }
  return {id, kind, title, context, action, scope, actor, revision};
}

function safeSnapshot(snapshot) {
  if (!keys(snapshot,['entries','scopes'],['entries']) || !Array.isArray(snapshot.entries) ||
      snapshot.entries.length > SEARCH_LIMITS.candidates) return [];
  const rawScopes = snapshot.scopes === undefined ? {} : snapshot.scopes;
  if (!rawScopes || typeof rawScopes !== 'object' || Array.isArray(rawScopes) ||
      Object.getPrototypeOf(rawScopes) !== Object.prototype) return [];
  const scopes = Object.create(null);
  const scopeNames = Object.keys(rawScopes);
  if (scopeNames.length > SEARCH_LIMITS.scopes) return [];
  for (const name of scopeNames) {
    const pair = rawScopes[name];
    // Reject unsafe scope entries independently. They cannot authorize rows.
    if (opaque(name) && keys(pair,['actor','revision']) && opaque(pair.actor) && opaque(pair.revision))
      scopes[name] = pair;
  }
  const valid = new Map(), duplicates = new Set();
  for (const raw of snapshot.entries) {
    const row = safeEntry(raw, scopes);
    if (!row) continue;
    if (valid.has(row.id)) duplicates.add(row.id);
    else valid.set(row.id, row);
  }
  return [...valid.values()].filter(row => !duplicates.has(row.id));
}

function score(row, q) {
  if (!q) return 8;
  const title = normalize(row.title), context = normalize(row.context);
  if (title === q) return 0;
  if (normalize(row.id) === q) return 1;
  if (title.startsWith(q)) return 2;
  if (title.split(' ').some(w => w.startsWith(q))) return 3;
  if (title.includes(q)) return 4;
  if (context.includes(q)) return 5;
  if (row.kind.includes(q)) return 6;
  if (subsequence(q,title)) return 7;
  return null;
}

/** Snapshot is per invocation; results must never be persisted or cached. */
export function rankParadiseSearch(snapshot, query = '') {
  if (!bounded(query, SEARCH_LIMITS.query, true)) return [];
  const q = normalize(query);
  return safeSnapshot(snapshot).map(row => ({row, score:score(row,q), title:normalize(row.title)}))
    .filter(row => row.score !== null)
    .sort((a,b) => a.score-b.score || compare(a.title,b.title) || compare(a.row.id,b.row.id))
    .slice(0,SEARCH_LIMITS.displayed).map(({row})=>row);
}

/** Only returns the exact still-present result. The host must still authorize
 * the selected navigation/preview intent at its existing action boundary. */
export function resolveParadiseSearchSelection(previous, currentSnapshot, query = '') {
  if (!previous) return null;
  const current = rankParadiseSearch(currentSnapshot, query).find(row => row.id === previous.id);
  if (!current) return null;
  return Object.keys(current).every(k=> current[k] === previous[k]) ? current : null;
}
