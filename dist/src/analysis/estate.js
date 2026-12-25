"use strict";
function schemaEstate(schema) {
    var _a, _b, _c;
    const members = [], links = [];
    const relationships = new Map(schema.relationships.map(r => [r.span.start, r]));
    const entities = new Map(schema.entities.map(e => [e.id, e]));
    for (const child of schema.entities) {
        if (child.unresolved)
            continue;
        members.push({ id: child.id, name: child.name, kind: child.kind, parts: child.nameParts || child.name.split('.') });
        const grouped = new Map();
        for (const key of child.keys.concat(child.additionalForeignKeys || [])) {
            const ref = key.referenced;
            if (key.kind !== 'fk' || !ref)
                continue;
            const parent = entities.get(ref.norm);
            const remote = ref.columns.length ? ref.columns : ((_a = parent === null || parent === void 0 ? void 0 : parent.keys.find(k => k.kind === 'pk')) === null || _a === void 0 ? void 0 : _a.columns) || [];
            // The renderer can collapse keys with different remote columns.
            // Only share evidence when the entire ordered pairing agrees.
            const signature = JSON.stringify([ref.norm, key.columns.map(schemaNormColumn), remote.map(schemaNormColumn)]);
            const same = grouped.get(signature);
            if (same) {
                same.declarations.push(key);
                continue;
            }
            const rel = relationships.get(key.span.start);
            const link = { from: child.id, target: ref.name, role: 'references', declarations: [key] };
            if (rel && rel.toId === child.id && rel.resolution === 'exact' && parent && !parent.unresolved &&
                rel.fromId === parent.id && parent.kind === 'table' && child.kind === 'table') {
                link.to = parent.id;
                link.pairs = rel.toColumns.map((name, i) => name + ' → ' + rel.fromColumns[i]);
            }
            else if ((rel === null || rel === void 0 ? void 0 : rel.resolution) === 'heuristic') {
                link.issue = 'Name only · possible match ' + ((_b = entities.get(rel.fromId)) === null || _b === void 0 ? void 0 : _b.name);
            }
            else if ((_c = entities.get(ref.entityId)) === null || _c === void 0 ? void 0 : _c.unresolved) {
                link.issue = 'Missing definition';
            }
            else if (!ref.entityId && !parent) {
                link.issue = 'Ambiguous or unresolved reference';
            }
            else {
                link.issue = 'No exact relationship with a complete column pairing';
            }
            grouped.set(signature, link);
            links.push(link);
        }
    }
    return { members, links };
}
function dependencyEstate(graph, objects) {
    var _a;
    const definitions = new Map(objects.map(o => [o.id, o]));
    const nodes = new Map(graph.nodes.map(node => [node.id, node]));
    const members = [], links = [];
    const local = new Set();
    const occurrences = new Map();
    function useKey(id, role, name) {
        return JSON.stringify([id, role, name.toUpperCase()]);
    }
    for (const node of graph.nodes) {
        const object = node.provenance === 'source' && definitions.get(node.objectId);
        if (!object)
            continue;
        local.add(node.id);
        for (const statement of object.statements) {
            const span = statement.span;
            if (!span || span.start < 0 || span.end <= span.start || span.end > object.source.length)
                continue;
            for (const role of ['reads', 'writes', 'calls']) {
                for (const name of new Set(statement[role])) {
                    const key = useKey(node.id, role, name);
                    if (!occurrences.has(key))
                        occurrences.set(key, []);
                    occurrences.get(key).push(span);
                }
            }
        }
        members.push({ id: node.id, name: object.name, kind: object.kind, origin: object.file + ' · ' + object.id,
            parts: object.kind === 'SCRIPT' ? [object.name] : displayNameParts(object.name) });
    }
    for (const edge of graph.edges) {
        const role = edge.label;
        if (!local.has(edge.from) || (role !== 'reads' && role !== 'writes' && role !== 'calls'))
            continue;
        const target = nodes.get(edge.to);
        const link = { from: edge.from, target: ((_a = target.lines) === null || _a === void 0 ? void 0 : _a[0]) || target.text, role, declarations: [] };
        const original = target.provenance === 'external' && target.objectId || link.target;
        link.uses = occurrences.get(useKey(edge.from, role, original)) || [];
        if (local.has(edge.to))
            link.to = edge.to;
        else
            link.issue = target.reason || (target.resolution === 'verified' ?
                'Catalogue identity only · definition outside this workspace' : 'External · definition unavailable');
        links.push(link);
    }
    return { members, links };
}
function indexEstate(model) {
    const members = model.members.slice().sort((a, b) => {
        for (const field of ['name', 'kind', 'origin', 'id']) {
            if (a[field] !== b[field])
                return a[field] < b[field] ? -1 : 1;
        }
        return 0;
    });
    const byId = new Map(members.map(m => [m.id, m]));
    const incident = new Map(), neighbours = new Map();
    for (const member of members) {
        incident.set(member.id, []);
        neighbours.set(member.id, new Set());
    }
    let confirmed = 0, uncertain = 0, declarations = 0;
    for (const link of model.links) {
        declarations += link.declarations.length;
        incident.get(link.from).push(link);
        if (!link.to) {
            uncertain++;
            continue;
        }
        confirmed++;
        if (link.to === link.from)
            continue;
        incident.get(link.to).push(link);
        neighbours.get(link.from).add(link.to);
        neighbours.get(link.to).add(link.from);
    }
    // Start at the first sorted member, so input order and grouping do not
    // determine the component labels. A singleton remains a component.
    const component = new Map();
    let components = 0;
    for (const member of members) {
        if (component.has(member.id))
            continue;
        const label = 'Component ' + (++components) + ' · ' + member.name;
        const pending = [member.id];
        component.set(member.id, label);
        while (pending.length) {
            for (const next of neighbours.get(pending.pop())) {
                if (component.has(next))
                    continue;
                component.set(next, label);
                pending.push(next);
            }
        }
    }
    function groupBy(mode) {
        const groups = new Map(), membership = new Map();
        for (const member of members) {
            const parts = member.parts.slice(0, mode === 'database' ? -2 : -1);
            const key = mode === 'component' ? component.get(member.id) : JSON.stringify(parts);
            const name = mode === 'component' ? key : parts.length ?
                parts.map(p => p.includes('.') ? '[' + p.replace(/\]/g, ']]') + ']' : p || 'Unspecified').join('.') :
                'Unspecified ' + mode;
            if (!groups.has(key))
                groups.set(key, { key, name, ids: [], inside: 0, outgoing: 0, incoming: 0, uncertain: 0 });
            const group = groups.get(key);
            group.ids.push(member.id);
            membership.set(member.id, group);
        }
        let bridges = 0;
        for (const link of model.links) {
            const source = membership.get(link.from);
            if (!link.to) {
                source.uncertain++;
                continue;
            }
            const target = membership.get(link.to);
            if (source === target)
                source.inside++;
            else {
                source.outgoing++;
                target.incoming++;
                bridges++;
            }
        }
        return { groups: Array.from(groups.values()), membership, bridges };
    }
    return { members, byId, incident, neighbours, confirmed, uncertain, declarations, components, groupBy };
}
//# sourceMappingURL=estate.js.map