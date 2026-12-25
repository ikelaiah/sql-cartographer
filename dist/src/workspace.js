"use strict";
/* sql-cartographer v3.1.0 — usable local workspace and presentation filters.
   (Role introduced v2.5.0; storage access consolidated v3.1.0.)

   Optional local workspace persistence and dependency filtering.

   Persistence is opt-in: nothing is ever written to storage automatically.
   Save, Restore, Export, Import, and Forget all require an explicit user
   action. A saved snapshot is versioned (WORKSPACE_SCHEMA_VERSION) so a future
   release can migrate it, and exportable so it never becomes locked to a
   browser. Corrupt or malformed stored data is recovered rather than crashing
   the app. A workspace made by a newer schema is rejected without being
   rewritten or deleted; treating it as old data could lose unknown fields.

   Dependency filtering is presentation-only: filterDependencyGraph derives a
   filtered copy at render time and never mutates the underlying estate graph.
   Disabling a filter changes the view only — never the analysis result.
*/
/* v1.8.0 schema was version 1. v1.9.0 adds the optional catalogue text (an
   analysis input) as a top-level snapshot field, so a saved workspace still
   reproduces an identical analysis when a catalogue was in use. v1.12.0 adds
   the optional report definition text (also an analysis input) the same way,
   without a schema bump: the field is optional and older snapshots simply lack
   it. */
var WORKSPACE_SCHEMA_VERSION = 2;
var WORKSPACE_STORAGE_KEY = 'sql-cartographer.workspace'; /* schema base key; versioned payload */
var WORKSPACE_LAST_ERROR = null;
var DIALECT_SELECT_ORDER = ['auto', 'tsql', 'db2', 'plpgsql', 'sqlite'];
function defaultWorkspaceOptions() {
    return {
        dialect: 'auto',
        scope: 'internal',
        view: 'auto',
        detail: 'summary',
        dir: 'TD',
        group: true,
        number: false,
        fanIn: false,
        sources: true
    };
}
/* Serialize the current in-memory workspace into a plain, JSON-safe, versioned
   snapshot. The files array carries every source the estate needs, and options
   carry every control that influences analysis, so an identical analysis is
   guaranteed on Restore. */
function buildWorkspaceSnapshot(state) {
    var opt = {
        dialect: String(state.options.dialect == null ? 'auto' : state.options.dialect),
        scope: String(state.options.scope == null ? 'internal' : state.options.scope),
        view: String(state.options.view == null ? 'auto' : state.options.view),
        detail: String(state.options.detail == null ? 'summary' : state.options.detail),
        dir: String(state.options.dir == null ? 'TD' : state.options.dir),
        group: !!state.options.group,
        number: !!state.options.number,
        fanIn: !!state.options.fanIn,
        sources: !!state.options.sources
    };
    var snap = {
        version: WORKSPACE_SCHEMA_VERSION,
        savedAt: new Date().toISOString(),
        files: (state.files || []).map(function (f) {
            return { name: String(f.name || ''), text: String(f.text == null ? '' : f.text) };
        }),
        options: opt,
        catalogue: state.catalogue == null ? null : String(state.catalogue),
        report: state.report == null ? null : String(state.report),
        activeObjectId: state.activeObjectId || null
    };
    return snap;
}
function serializeWorkspace(snapshot) {
    return JSON.stringify(snapshot);
}
/* Migrate an older-version payload forward to the current schema. Currently
   only the initial schema exists, so migration is structural: repair missing
   or wrong-shaped fields to current defaults. Future schema versions add their
   step here (and bump WORKSPACE_SCHEMA_VERSION). */
function migrateWorkspace(raw) {
    var migrated = {
        version: WORKSPACE_SCHEMA_VERSION,
        savedAt: raw && raw.savedAt ? String(raw.savedAt) : new Date().toISOString(),
        files: Array.isArray(raw && raw.files) ? raw.files.filter(function (f) {
            return f && (typeof f.name === 'string') && f.text !== undefined;
        }).map(function (f) { return { name: String(f.name), text: String(f.text) }; }) : [],
        options: {}
    };
    var d = defaultWorkspaceOptions();
    var src = raw && raw.options ? raw.options : {};
    migrated.options = {
        dialect: DIALECT_SELECT_ORDER.indexOf(String(src.dialect)) >= 0 ? String(src.dialect) : d.dialect,
        scope: ['internal', 'dependencies'].indexOf(String(src.scope)) >= 0 ? String(src.scope) : d.scope,
        view: ['auto', 'flow', 'query'].indexOf(String(src.view)) >= 0 ? String(src.view) : d.view,
        detail: ['summary', 'full'].indexOf(String(src.detail)) >= 0 ? String(src.detail) : d.detail,
        dir: ['TD', 'LR'].indexOf(String(src.dir)) >= 0 ? String(src.dir) : d.dir,
        group: src.group === undefined ? d.group : !!src.group,
        number: src.number === undefined ? d.number : !!src.number,
        fanIn: src.fanIn === undefined ? d.fanIn : !!src.fanIn,
        sources: src.sources === undefined ? d.sources : !!src.sources
    };
    migrated.catalogue = raw && raw.catalogue != null ? String(raw.catalogue) : null;
    migrated.report = raw && raw.report != null ? String(raw.report) : null;
    migrated.activeObjectId = raw && raw.activeObjectId ? String(raw.activeObjectId) : null;
    return migrated;
}
/* Parse a serialized or exported workspace string with corrupt-state recovery.
   Older versions migrate deterministically. A newer version is rejected before
   migration so no field is dropped, coerced, or reinterpreted as schema 2. */
function parseWorkspace(json) {
    var raw;
    try {
        raw = JSON.parse(String(json == null ? '' : json));
    }
    catch (e) {
        return { snapshot: null, migrated: false, error: 'corrupt_json' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return { snapshot: null, migrated: false, error: 'not_workspace' };
    var version = typeof raw.version === 'number' ? raw.version : 0;
    if (version > WORKSPACE_SCHEMA_VERSION)
        return { snapshot: null, migrated: false, error: 'future_workspace_version' };
    var migrated = version !== WORKSPACE_SCHEMA_VERSION;
    var snapshot = migrateWorkspace(raw);
    if (!snapshot.files.length && !snapshot.activeObjectId)
        return { snapshot: null, migrated: false, error: 'empty_workspace' };
    snapshot.version = WORKSPACE_SCHEMA_VERSION;
    return { snapshot: snapshot, migrated: migrated };
}
/* ---- local-only storage (opt-in, versioned) ---- */
function readWorkspace() {
    try {
        var raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
        WORKSPACE_LAST_ERROR = null;
        if (!raw)
            return null;
        var parsed = parseWorkspace(raw);
        if (parsed.error || !parsed.snapshot) {
            WORKSPACE_LAST_ERROR = parsed.error || 'not_workspace';
            /* Any rejected workspace may contain user source or future fields. Keep
               its exact bytes until the user explicitly forgets it or upgrades. */
            return null;
        }
        return parsed.snapshot;
    }
    catch (e) {
        WORKSPACE_LAST_ERROR = 'storage_unavailable';
        return null;
    }
}
function workspaceLastError() {
    return WORKSPACE_LAST_ERROR;
}
/* v2.2.0 — ERD layout persistence. Same opt-in rule as the workspace: an
   explicit Save/Restore/Clear only, under its own key so a layout survives
   independent of the workspace snapshot and can be forgotten separately. */
var ERD_LAYOUT_STORAGE_KEY = 'sql-cartographer.erd.layout';
/* v2.5.0 — ERD query persistence. Same opt-in rule again: one saved query per
   browser, explicit Save/Restore/Forget only, under its own key. Serialization
   and validation live in src/query-store.ts; this module owns storage. */
var ERD_QUERY_STORAGE_KEY = 'sql-cartographer.erd.query';
/* ---- the only four ways this module touches browser storage ----
   `window.localStorage` throws rather than returning a failure: quota
   exceeded, disabled in private browsing, or blocked by policy. None of those
   may break the app or surface a raw exception in the UI, so every access goes
   through one of these four and degrades to its fallback as a returned value.

   `storageClear` returns whether the entry is actually gone. A failed Forget
   is deliberately not surfaced: in the only state where `removeItem` can throw
   (storage unavailable) the matching Save has already failed and reported
   itself, so the entry the user asked to forget was never written. Reporting
   it again would be noise on top of an error the user has already been told
   about. */
function storageRead(key) {
    try {
        return window.localStorage.getItem(key);
    }
    catch (e) {
        return null;
    }
}
function storageWrite(key, text) {
    try {
        window.localStorage.setItem(key, text);
        return true;
    }
    catch (e) {
        return false;
    }
}
function storageHas(key) {
    try {
        return !!window.localStorage.getItem(key);
    }
    catch (e) {
        return false;
    }
}
function storageClear(key) {
    try {
        window.localStorage.removeItem(key);
        return true;
    }
    catch (e) {
        return false;
    }
}
function writeErdLayout(text) {
    return storageWrite(ERD_LAYOUT_STORAGE_KEY, text);
}
function readErdLayout() {
    return storageRead(ERD_LAYOUT_STORAGE_KEY);
}
function hasStoredErdLayout() {
    return storageHas(ERD_LAYOUT_STORAGE_KEY);
}
function clearErdLayout() {
    storageClear(ERD_LAYOUT_STORAGE_KEY);
}
function writeErdQuery(text) {
    return storageWrite(ERD_QUERY_STORAGE_KEY, text);
}
function readErdQuery() {
    return storageRead(ERD_QUERY_STORAGE_KEY);
}
function hasStoredErdQuery() {
    return storageHas(ERD_QUERY_STORAGE_KEY);
}
function clearErdQuery() {
    storageClear(ERD_QUERY_STORAGE_KEY);
}
function hasSavedWorkspace() {
    return storageHas(WORKSPACE_STORAGE_KEY);
}
function writeWorkspace(snapshot) {
    if (!storageWrite(WORKSPACE_STORAGE_KEY, serializeWorkspace(snapshot)))
        return false;
    WORKSPACE_LAST_ERROR = null;
    return true;
}
function clearWorkspace() {
    storageClear(WORKSPACE_STORAGE_KEY);
    WORKSPACE_LAST_ERROR = null;
}
/* ===== v1.8.0 dependency filtering (presentation-only) ===== */
/* Derive a filtered view of the dependency graph. Never mutates the input:
   the returned object contains fresh node/edge arrays (shallow-cloned nodes),
   so toggling a filter cannot change the underlying estate graph or any later
   export. An edge is shown only when its semantic kind passes the matching
   toggle and both endpoints survive node-kind filtering. A non-empty focus
   keeps matching nodes plus their immediate neighbours (one hop). */
function filterDependencyGraph(graph, filter) {
    var f = {
        reads: filter && filter.reads !== undefined ? filter.reads : true,
        writes: filter && filter.writes !== undefined ? filter.writes : true,
        calls: filter && filter.calls !== undefined ? filter.calls : true,
        external: filter && filter.external !== undefined ? filter.external : true,
        temp: filter && filter.temp !== undefined ? filter.temp : true,
        focus: filter && filter.focus ? String(filter.focus) : ''
    };
    if (!graph || !graph.nodes || !graph.nodes.length)
        return { nodes: [], edges: [], stats: graph && graph.stats || {} };
    var keep = {};
    graph.nodes.forEach(function (n) {
        if (n.provenance === 'external' && !f.external)
            return;
        if (n.provenance === 'synthetic' && !n.ambiguous && !f.temp)
            return;
        keep[n.id] = 1;
    });
    var focus = String(f.focus || '').trim();
    if (focus) {
        var narrowed = graphNarrowByFocus(graph, keep, focus);
        /* A focus that matches nothing shows no neighbourhood. */
        if (!narrowed)
            return { nodes: [], edges: [], stats: graph.stats, empty: true };
        keep = narrowed;
    }
    function edgePass(e) {
        if (e.kind === 'data')
            return !!f.writes;
        if (e.kind === 'call')
            return !!f.calls;
        if (e.kind === 'dependency')
            return !!f.reads;
        return true;
    }
    /* Stats are presentation-independent: keep the original estate stats so a
       filter never changes what the analysis reports, only what the view draws. */
    return graphFilteredClone(graph, keep, edgePass);
}
//# sourceMappingURL=workspace.js.map