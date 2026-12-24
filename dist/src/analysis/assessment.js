"use strict";
const IMPACT_ROOT = -1;
const IMPACT_PAGE_SIZE = 12;
function impactIndex(result) {
    var direct = [], downstream = [], constraints = [];
    var children = new Map();
    var references = 0;
    var incoming = result.findings.map(function (f, index) {
        if (f.constraint)
            constraints.push(index);
        else if (f.distance === 1)
            direct.push(index);
        else
            downstream.push(index);
        var links = [];
        function connect(from, refs) {
            var link = { id: 'P' + (index + 1) + '.' + (links.length + 1), from: from, to: index, references: refs };
            links.push(link);
            var edges = children.get(from) || [];
            edges.push(link);
            children.set(from, edges);
            references += refs.length;
        }
        if (f.constraint || f.distance === 1)
            connect(IMPACT_ROOT, f.references);
        for (const p of f.parents || [])
            connect(p.index, p.references);
        return links;
    });
    var order = direct.concat(downstream, constraints);
    return { order: order, incoming: incoming, children: children, counts: {
            direct: direct.length, downstream: downstream.length, constraints: constraints.length,
            unknown: result.gaps.length, references: references, findings: order.length
        } };
}
function impactRoute(index, link) {
    var route = [link];
    while (link.from !== IMPACT_ROOT) {
        link = index.incoming[link.from][0];
        route.push(link);
    }
    return route.reverse();
}
/* The export has its own allowlist. Inputs, filenames, raw diagnostics,
   catalogue values and embedded commands never cross this boundary. */
function assessmentName(value) {
    if (!value)
        return null;
    if (!/^[A-Za-z_][A-Za-z_0-9. ]*$/.test(value) ||
        /\b(password|pwd|secret|token|credentials?|connectionstring|select|insert|update|delete|exec)\b/i.test(value)) {
        return '(omitted)';
    }
    return value;
}
function assessmentGap(reason) {
    if (reason.startsWith('Join proof withheld.'))
        return 'Unverified join guarantee';
    if (/could not be read/i.test(reason))
        return 'Input read failed';
    if (/dynamic|EXEC/i.test(reason))
        return 'Dynamic or unresolved call';
    if (/conflict|ambiguous|duplicate/i.test(reason))
        return 'Ambiguous identity';
    if (/report|dataset|command|data source/i.test(reason))
        return 'Unverified report dependency';
    if (/foreign key|column pairing/i.test(reason))
        return 'Unverified constraint';
    if (/declaration|exact source|named column/i.test(reason))
        return 'Missing or inexact binding';
    return 'Unsupported syntax or scope';
}
function numericWriteReason(change) {
    if (change.rangeReduced && change.scaleReduced)
        return 'Check incoming values for overflow and rounding.';
    if (change.rangeReduced)
        return 'Check incoming values against the smaller range for possible overflow.';
    if (change.scaleReduced)
        return 'Check fractional inputs for possible rounding.';
    return 'Declared capacity increases. Review input conversions separately.';
}
// A resized column still binds. Distinguish value paths from dependencies
// on a definition, including when only an alternate path carries the value.
function capacityReason(f, numeric) {
    var _a;
    if (f.constraint)
        return numeric ? 'Compare the numeric declarations on both sides of this foreign key.' :
            'Check the byte limits on both sides of this foreign key.';
    if (f.kind === 'report')
        return 'Contains a dependent dataset. No report field failure is established.';
    if (f.effect === 'exposure') {
        if (!((_a = f.parents) === null || _a === void 0 ? void 0 : _a.some(p => p.references.some(r => r.mapped)))) {
            return 'Depends on an affected definition. No value mapping to this column is established.';
        }
        return numeric ? 'Uses a mapped output. Check the numeric type expected by this consumer.' :
            'Uses a mapped output of the narrowed column. Review the expected width.';
    }
    const roles = new Set(f.references.map(r => r.role));
    const reasons = [];
    if (roles.has('Insert') || roles.has('Update'))
        reasons.push('Write target · ' +
            (numeric ? numericWriteReason(numeric) : 'Check incoming values for possible truncation or rejection.'));
    if (roles.has('Assignment input'))
        reasons.push('Assignment input · Check the receiving expression.');
    if (roles.has('Projection'))
        reasons.push(f.references.some(r => r.mapped && r.output) ?
            'Mapped output · Review consumers of this field.' : numeric ? 'Projection · Check the receiving numeric type. Expression results are untested.' :
            'Projection · Review the expected output width.');
    if (roles.has('Join') || roles.has('Filter') || roles.has('Having'))
        reasons.push(numeric ?
            'Comparison · Check numeric conversions and matching values.' : 'Comparison · Review assumptions about matching values.');
    if (roles.has('Wildcard') || roles.has('Positional insert'))
        reasons.push('Review column positions. No individual value mapping is assumed.');
    return reasons.join(' ') || 'Review how this reference uses the changed column.';
}
function nullWriteReason(kind, change) {
    const required = change.after.value === 'NOT NULL';
    if (kind === 'Explicit NULL')
        return required ? 'Explicit NULL conflicts with NOT NULL. A default does not replace it.' :
            'Explicit NULL is permitted by the proposed declaration.';
    if (kind === 'Literal')
        return 'A non-null literal is supplied. Conversion is untested.';
    if (kind === 'Unknown value')
        return required ? 'Check this input for NULL. Its value is unknown.' : 'The input value is unknown. NULL would be allowed.';
    const source = kind === 'Omitted' ? 'Column omitted' : 'DEFAULT requested';
    if (change.defaultKind === 'non-null literal')
        return source + ' · A non-null default is declared. Conversion is untested.';
    const detail = change.defaultKind === 'NULL' ? 'The declared default is NULL.' : 'No default is declared.';
    return source + ' · ' + detail + (required ? ' Supply a non-null value.' : ' The column can receive NULL.');
}
function nullabilityReason(f, change) {
    if (f.kind === 'report')
        return 'Contains a dependent dataset. No report field failure is established.';
    const notes = new Set();
    function explain(ref) {
        var _a;
        const kind = (_a = ref.nullUse) === null || _a === void 0 ? void 0 : _a.kind;
        if (ref.outer)
            notes.add('An outer join can supply NULL even for a required column.');
        if (ref.role === 'Insert' || ref.role === 'Update' || ref.role === 'Omitted column') {
            notes.add(nullWriteReason(kind || 'Unknown value', change));
        }
        else if (kind === 'COUNT')
            notes.add('COUNT(column) ignores NULL inputs. COUNT(*) counts rows.');
        else if (kind === 'IS NULL' || kind === 'IS NOT NULL')
            notes.add(kind + ' · Review which rows pass this test.');
        else if (kind === 'Equality join')
            notes.add('Equality join · NULL does not match through equality.');
        else if (ref.role === 'Join' || ref.role === 'Filter' || ref.role === 'Having')
            notes.add('Review the predicate for NULL handling.');
        else if (ref.role === 'Wildcard' || ref.role === 'Positional insert')
            notes.add('No individual value mapping is assumed. Check column positions.');
        else if (ref.role === 'Projection')
            notes.add(ref.mapped && ref.output ?
                'Mapped output · Review consumers of this field.' : 'Review how the projection handles NULL.');
        else
            notes.add('Review how this reference handles NULL.');
    }
    if (f.distance === 1)
        f.references.forEach(explain);
    // Do not attribute a COUNT or predicate on a different view column to this change.
    for (const parent of f.parents || [])
        for (const ref of parent.references)
            if (ref.mapped)
                explain(ref);
    return Array.from(notes).join(' ') || 'Depends on an affected definition. No value mapping to this column is established.';
}
function columnReason(f, assessment) {
    if (assessment.key)
        return keyReason(f);
    if (assessment.nullability)
        return nullabilityReason(f, assessment.nullability);
    return assessment.narrowing || assessment.numeric ? capacityReason(f, assessment.numeric) : '';
}
function assessmentReason(f) {
    if (f.constraint)
        return 'Declared foreign key pair. No cascade assumed.';
    switch (f.effect) {
        case 'comparison': return 'The same reference was checked against both names.';
        case 'exposure': return 'An upstream definition is affected. Availability needs review.';
        case 'retained': return 'The supplied output or object name still resolves.';
        case 'lost': return 'The unchanged consumer loses a binding under the proposed drop.';
        case 'shape': return 'A wildcard or positional insert depends on column shape.';
        default: return 'Direct reference to a supplied declaration.';
    }
}
/* A completed analysis may contain unknowns. A cancelled or blocked job
   has no exportable result. Presentation filters never alter the scope. */
function buildImpactAssessment(result, index, context) {
    var _a;
    if (result.blocked)
        throw new Error('Resolve the blocked investigation before exporting.');
    const checked = context.narrowing || context.nullability || context.numeric || context.key;
    function range(span) { return { start: span.start, end: span.end }; }
    function location(item) {
        var _a;
        return { sourceId: item.sourceId, space: item.command ? 'decoded SQL' : 'source',
            dataset: assessmentName((_a = item.command) === null || _a === void 0 ? void 0 : _a.name), commandXml: item.command ? range(item.command.xml) : null };
    }
    function reference(r) {
        return { role: r.role, span: range(r), column: assessmentName(r.column),
            nullUse: r.nullUse ? { kind: r.nullUse.kind, span: range(r.nullUse) } : undefined, outer: r.outer,
            provenance: r.evidence ? 'catalogue' : 'declaration',
            output: r.output && r.mapped ? { name: assessmentName(r.output.name), span: range(r.output) } : null,
            change: r.change ? { verdict: r.change.verdict, before: assessmentName(r.change.before), after: assessmentName(r.change.after) } : null };
    }
    var findings = index.order.map(function (i) {
        var _a;
        var f = result.findings[i];
        var paths = index.incoming[i].map(function (edge) {
            return { id: edge.id, from: edge.from === IMPACT_ROOT ? 'target' : 'F' + (edge.from + 1),
                references: edge.references.map(reference) };
        });
        return Object.assign(Object.assign({ id: 'F' + (i + 1), name: assessmentName(f.name), joinKey: f.joinKey, keyPairs: (_a = f.keyPairs) === null || _a === void 0 ? void 0 : _a.map(function (p) { return { local: assessmentName(p.local), referenced: assessmentName(p.referenced) }; }), kind: f.kind || (f.constraint ? 'constraint' : 'statement'), group: f.constraint ? 'constraint' : f.distance === 1 ? 'direct' : 'downstream', distance: f.distance || 1, effect: f.effect, reason: columnReason(f, context) || assessmentReason(f) }, location(f)), { paths: paths, alternatePaths: paths.length - 1 });
    });
    return {
        format: 'sql-cartographer-impact', version: checked ? 2 : 1, analysisVersion: 1, scope: 'full',
        narrowing: context.narrowing, nullability: context.nullability, numeric: context.numeric, key: context.key,
        completion: result.gaps.length || (checked === null || checked === void 0 ? void 0 : checked.consumerCoverage) === 'unsupplied' ? 'incomplete' : 'complete',
        operation: context.operation, dialect: context.dialect, database: 'Same database as DDL', catalogue: context.catalogue,
        target: { table: assessmentName(context.table), column: assessmentName(context.column),
            proposed: assessmentName((_a = result.rename) === null || _a === void 0 ? void 0 : _a.after), declaration: result.rename ? range(result.rename.declaration) : null },
        assumptions: ['Only supplied inputs and supported bindings are checked. Consumer SQL stays unchanged.',
            'No execution, cascading changes or report field failures are inferred. Review unresolved uses separately.',
            'Source IDs are local. -1 is DDL, 0 is pasted SQL and positive numbers identify attachments.',
            'Spans are zero-based UTF-16 ranges with exclusive ends. Each path ID denotes one incoming link.',
            'Names and locations may be sensitive. Review before sharing.'],
        coverage: result.coverage.map(function (c) { return { sourceId: c.sourceId, status: c.status }; }),
        counts: index.counts, findings: findings,
        gaps: result.gaps.map(function (g) { return Object.assign(Object.assign({}, location(g)), { span: range(g.span), reason: assessmentGap(g.reason) }); })
    };
}
function impactMarkdown(a) {
    function span(s) { return s.start + '–' + s.end; }
    var c = a.counts;
    var lines = ['# Change impact assessment', '',
        'Format ' + a.version + ' · Analysis ' + a.analysisVersion + ' · ' + a.scope + ' · ' + a.completion, '',
        'Operation **' + a.operation + '** · ' + a.dialect + ' · ' + a.database + ' · Catalogue ' + (a.catalogue ? 'attached' : 'absent'), '',
        'Target `' + a.target.table + (a.target.column ? '.' + a.target.column : '') + '`' +
            (a.target.proposed ? ' → `' + a.target.proposed + '`' : '') + (a.target.declaration ? ' · DDL ' + span(a.target.declaration) : ''), '',
        c.findings + ' findings · ' + c.direct + ' direct · ' + c.downstream + ' downstream · ' + c.constraints + ' constraints · ' +
            c.references + ' references · ' + c.unknown + ' unknown', '',
        '## Assumptions and coverage', '', ...a.assumptions.map(function (s) { return '- ' + s; })];
    for (const source of a.coverage)
        lines.push('- Source ' + source.sourceId + ' · ' + source.status);
    if (a.narrowing) {
        const n = a.narrowing;
        lines.push('', '## Maximum length reduced', '', n.type + ' · ' + n.before.value + ' → ' + n.after.value + ' ' + n.unit, '', n.warning, '', n.scope + ' · Consumer coverage ' + n.consumerCoverage, '', n.changeId + ' · Revision ' + n.revision + ' · ' + n.attribute + ' · Before ' + span(n.before) + ' · After ' + span(n.after), 'Excluded changes · ' + (n.excluded.join(', ') || 'none'));
    }
    if (a.nullability) {
        const n = a.nullability;
        lines.push('', '## Nullability', '', n.before.value + ' → ' + n.after.value + ' · Default ' + n.defaultKind, '', n.warning, '', n.scope + ' · Consumer coverage ' + n.consumerCoverage, '', n.changeId + ' · Revision ' + n.revision + ' · Before ' + span(n.before.span) + ' · After ' + span(n.after.span), 'Excluded changes · ' + (n.excluded.join(', ') || 'none'));
    }
    if (a.key) {
        const k = a.key;
        lines.push('', '## Key guarantees', '', ...k.lines, k.warning, '', k.scope + ' · Consumer coverage ' + k.consumerCoverage, '', k.changeId + ' · Revision ' + k.revision, 'Excluded changes · ' + (k.excluded.join(', ') || 'none'));
        for (const [side, value] of [['Before', k.before], ['After', k.after], ['Before support', k.support.before], ['After support', k.support.after]]) {
            if (value)
                lines.push('- ' + side + ' · ' + value.kind + ' · ' + span(value.span));
        }
    }
    if (a.numeric) {
        const n = a.numeric;
        lines.push('', '## Numeric capacity', '', n.before.value + ' → ' + n.after.value, '', ...numericDetails(n).map(s => '- ' + s), '', n.warning, '', n.scope + ' · Consumer coverage ' + n.consumerCoverage, '', n.changeId + ' · Revision ' + n.revision + ' · ' + n.attributes.join(', ') + ' · Before ' + span(n.before.span) + ' · After ' + span(n.after.span), 'Excluded changes · ' + (n.excluded.join(', ') || 'none'));
    }
    lines.push('', '## Findings', '');
    for (const f of a.findings) {
        lines.push('### ' + f.id + ' · `' + (f.name || f.kind) + '`', '', f.group + ' · ' + f.effect + ' · ' + f.distance + ' hops · ' + f.alternatePaths + ' alternate paths', '', f.reason, '', 'Source ' + f.sourceId + ' · ' + f.space + (f.commandXml ? ' · XML ' + span(f.commandXml) : ''), '');
        if (f.joinKey) {
            lines.push('- ON equalities · ' + f.joinKey.equalities.map(span).join(', '));
            for (const [side, proof] of [['Before', f.joinKey.before], ['After', f.joinKey.after]]) {
                if (proof.unique)
                    lines.push('- ' + side + ' uniqueness · ' + span(proof.unique));
                if (proof.foreign)
                    lines.push('- ' + side + ' relationship · ' + span(proof.foreign));
            }
        }
        for (const pair of f.keyPairs || [])
            lines.push('- Foreign key `' + pair.local + '` → `' + pair.referenced + '`');
        for (const path of f.paths) {
            lines.push('- ' + path.id + ' · ' + path.from + ' → ' + f.id);
            for (const r of path.references) {
                lines.push('  - ' + r.role + (r.column ? ' `' + r.column + '`' : '') + ' · ' + span(r.span) + ' · ' + r.provenance +
                    (r.nullUse ? ' · ' + r.nullUse.kind + ' ' + span(r.nullUse.span) : '') + (r.outer ? ' · Outer join' : '') +
                    (r.output ? ' → `' + r.output.name + '` ' + span(r.output.span) : '') +
                    (r.change ? ' · ' + r.change.verdict + ' · `' + r.change.before + '` → `' + r.change.after + '`' : ''));
            }
        }
        lines.push('');
    }
    if (a.gaps.length)
        lines.push('## Unknown dependencies', '');
    for (const gap of a.gaps)
        lines.push('- Source ' + gap.sourceId + ' · ' + gap.space + ' ' + span(gap.span) +
            (gap.commandXml ? ' · XML ' + span(gap.commandXml) : '') + ' · ' + gap.reason);
    return lines.join('\n') + '\n';
}
//# sourceMappingURL=assessment.js.map