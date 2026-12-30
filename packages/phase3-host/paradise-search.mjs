// Pure local palette contract. This module never reads a workspace, launches
// tools, opens network connections, or grants authority. A trusted caller
// builds a short-lived visible snapshot and dispatches a navigation intent.
export const SEARCH_LIMITS = Object.freeze({ candidates: 200, displayed: 25, query: 256, title: 256, context: 384, opaque: 160, scopes: 8 });
// Only typed navigation intents that the primary shell actually handles.
export const SEARCH_ACTIONS = Object.freeze(['openRoute', 'openItem']);
export const SEARCH_ROUTES = Object.freeze(['canvas','community','agent','tools','templates','feed','profile','repositories','rooms','connections','settings']);
export const SEARCH_SCOPE_KINDS = Object.freeze({
  canvas: Object.freeze(['widget','tool']),
  community: Object.freeze(['post','creation','profile']),
  agent: Object.freeze(['conversation']),
});
const routes = new Set(SEARCH_ROUTES);
const entryKeys = ['id','kind','title','context','action','scope','actor','revision'];
const opaque = (v) => typeof v === 'string' && v.length > 0 && v.length <= SEARCH_LIMITS.opaque && /^[A-Za-z0-9._:-]+$/.test(v);
const unacceptable = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const bounded = (v, limit, empty = false) => typeof v === 'string' && (empty || v.trim().length > 0) && Buffer.byteLength(v) <= limit && !unacceptable.test(v);
const keys = (value, allowed, required = allowed) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const names = Object.keys(value);
  return names.every((name) => allowed.includes(name)) && required.every((name) => Object.hasOwn(value,name));
};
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
  if (!keys(value, entryKeys, ['id','kind','title','action'])) return null;
  const {id, kind, title, action} = value;
  const context = value.context === undefined ? '' : value.context;
  if (!opaque(id) || !bounded(title, SEARCH_LIMITS.title) ||
      !bounded(context, SEARCH_LIMITS.context, true) || !SEARCH_ACTIONS.includes(action)) return null;
  const scope = value.scope ?? null, actor = value.actor ?? null, revision = value.revision ?? null;
  const isStatic = scope === null && actor === null && revision === null;
  if (isStatic) {
    // A static route/tool is an inert shell navigation choice, never execution.
    if (action !== 'openRoute' || kind !== 'route' || !routes.has(id)) return null;
  } else {
    if (!opaque(scope) || !opaque(actor) || !opaque(revision) ||
        !Object.hasOwn(scopes, scope) || scopes[scope].actor !== actor ||
        scopes[scope].revision !== revision) return null;
    // Scoped content can only be selected for inspection/opening. Never a
    // generic route payload, mutation, or command inferred from user text.
    if (action !== 'openItem' || routes.has(id) ||
        !Object.hasOwn(SEARCH_SCOPE_KINDS,scope) ||
        !SEARCH_SCOPE_KINDS[scope].includes(kind)) return null;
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
    if (Object.hasOwn(SEARCH_SCOPE_KINDS,name) && keys(pair,['actor','revision']) && opaque(pair.actor) && opaque(pair.revision))
      scopes[name] = pair;
  }
  const valid = new Map(), duplicates = new Set();
  for (const raw of snapshot.entries) {
    // Reserve an ID before authority filtering: a malformed or stale duplicate
    // must not silently disambiguate an otherwise valid result.
    if (raw && typeof raw === 'object' && Object.hasOwn(raw,'id') && opaque(raw.id)) {
      if (valid.has(raw.id)) duplicates.add(raw.id);
      else valid.set(raw.id,safeEntry(raw,scopes));
    }
  }
  return [...valid.values()].filter(row => row && !duplicates.has(row.id));
}

function score(row, title, q) {
  if (!q) return 8;
  if (title === q) return 0;
  if (normalize(row.id) === q) return 1;
  if (title.startsWith(q)) return 2;
  if (title.split(' ').some(w => w.startsWith(q))) return 3;
  if (title.includes(q)) return 4;
  if (normalize(row.context).includes(q)) return 5;
  if (row.kind.includes(q)) return 6;
  if (subsequence(q,title)) return 7;
  return null;
}

/** Snapshot is per invocation; results must never be persisted or cached. */
export function rankParadiseSearch(snapshot, query = '') {
  if (!bounded(query, SEARCH_LIMITS.query, true)) return [];
  const q = normalize(query);
  const hits = [];
  for (const row of safeSnapshot(snapshot)) {
    const title = normalize(row.title), match = score(row,title,q);
    if (match === null) continue;
    // Encode ordering keys once per hit rather than allocating per sort comparison.
    // Opaque IDs are ASCII; the byte buffers preserve Unicode tie ordering.
    hits.push({row, score:match, titleBytes:Buffer.from(title), idBytes:Buffer.from(row.id)});
  }
  return hits.sort((a,b) => a.score-b.score || Buffer.compare(a.titleBytes,b.titleBytes) || Buffer.compare(a.idBytes,b.idBytes))
    .slice(0,SEARCH_LIMITS.displayed).map(({row})=>row);
}

/** Only returns the exact still-present result. The host must still authorize
 * the selected navigation/preview intent at its existing action boundary. */
export function resolveParadiseSearchSelection(previous, currentSnapshot, query = '') {
  if (!keys(previous,entryKeys) || !opaque(previous.id)) return null;
  const current = rankParadiseSearch(currentSnapshot, query).find(row => row.id === previous.id);
  if (!current) return null;
  return entryKeys.every(k=> current[k] === previous[k]) ? current : null;
}
