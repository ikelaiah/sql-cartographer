"use strict";
/* sql-cartographer: graph construction and shared intermediate representation.
   Token/AST helpers live in token-utils.ts; dialect transaction and error
   helpers live in dialects-state.ts. This module orchestrates them into the
   flow graph, object IR, and estate analysis. */
/* ---------- graph builder ---------- */
function buildGraph(ast, header, opts) {
    opts = opts || {};
    var detail = opts.detail || 'summary', group = opts.group !== false;
    var dialect = opts.dialect || 'tsql';
    var fanIn = opts.fanIn === true, number = opts.number === true;
    var diagnosticsOut = opts.diagnostics || [];
    var guarded = {}; /* nodes already wired to an inner handler */
    var unreachable = {}; /* parsed nodes with no incoming control path */
    var PROTECTABLE = ['stmt', 'io', 'call', 'tran', 'cursor', 'opaque'];
    var HANDLER_SOURCES = ['stmt', 'io', 'call', 'tran', 'cursor', 'opaque', 'cond', 'loop'];
    var handlerWires = {}, handlerProcessed = {};
    var db2Handlers = [];
    var pgErrors = {};
    var maxLen = detail === 'full' ? 110 : 52;
    var nodes = [], edges = [], seq = 0;
    var stats = { stmt: 0, branch: 0, loop: 0, cat: 0, exit: 0, depth: 0, opaque: 0, dataflow: 0 };
    var labels = {}, gotos = [];
    var constructCounts = {};
    function edgeKindFor(cls, style) {
        if (style === 'dotted')
            return 'exception';
        if (cls === 'call')
            return 'call';
        /* Sequential edges are control flow even when they leave an io/src node;
           'data' is reserved for explicit producer→consumer and dependency-graph
           write edges. */
        return 'control';
    }
    function add(shape, text, cls, source, lines, reason) {
        var id = 'n' + (++seq);
        var label = (text && String(text).trim()) || '…';
        var structured = lines && lines.length
            ? lines.map(function (l) { return String(l).trim(); }).filter(function (l) { return l.length > 0; })
            : undefined;
        nodes.push({ id: id, shape: shape, text: structured ? structured.join('\n') : label,
            cls: cls, source: source || null,
            lines: structured,
            provenance: source ? 'source' : 'synthetic',
            reason: source ? undefined : reason });
        return id;
    }
    function link(from, to, label, style, kind) {
        if (!from || !to)
            return;
        var fromNode = nodes.filter(function (n) { return n.id === from; })[0];
        var edgeKind = kind || (fromNode ? edgeKindFor(fromNode.cls, style || 'solid') : 'control');
        edges.push({ from: from, to: to, label: label || '', style: style || 'solid', kind: edgeKind });
    }
    function trackConstruct(kind, resolved, opaque) {
        var c = constructCounts[kind] = constructCounts[kind] || { detected: 0, resolved: 0, opaque: 0 };
        c.detected++;
        if (opaque)
            c.opaque++;
        else if (resolved)
            c.resolved++;
    }
    function joinExits(exits, to) {
        for (var i = 0; i < exits.length; i++)
            link(exits[i].id, to, exits[i].label);
    }
    function textOf(st) {
        return detail === 'full' ? clip(joinToks(st.toks, maxLen), maxLen) : summarise(st.toks, maxLen);
    }
    function kindOf(st) {
        var h = st.toks && st.toks[0] ? st.toks[0].u : '';
        if (h === 'RAISERROR') {
            var severity = staticRaiserrorSeverity(st.toks);
            if (severity !== null && severity <= 10)
                return 'notice';
        }
        if (h === 'RAISE' && st.toks[1] &&
            ['NOTICE', 'WARNING', 'INFO', 'DEBUG', 'LOG'].indexOf(st.toks[1].u) >= 0)
            return 'notice';
        if (['FETCH', 'OPEN', 'CLOSE', 'ALLOCATE', 'DEALLOCATE'].indexOf(h) >= 0)
            return 'cursor';
        if (h === 'DECLARE' && st.toks.some(function (tok) { return tok.u === 'CURSOR'; }))
            return 'cursor';
        if (['INSERT', 'UPDATE', 'DELETE', 'MERGE', 'TRUNCATE', 'REPLACE', 'COPY'].indexOf(h) >= 0)
            return 'io';
        if (['EXEC', 'EXECUTE', 'CALL', 'PERFORM'].indexOf(h) >= 0)
            return 'call';
        if (['COMMIT', 'ROLLBACK', 'SAVE', 'SAVEPOINT', 'RELEASE', 'BEGIN', 'START'].indexOf(h) >= 0)
            return 'tran';
        return 'stmt';
    }
    /* ---------- temp-table data flow (Workstream D) ----------
       A consumer wires to its unique reaching definition: the most recent write
       on a provably linear path. Conditional writes and branch merges mark the
       definition ambiguous (`multi`), and consumers of an ambiguous temp table
       stay unwired with an informational `temp_flow_ambiguous` annotation. */
    var ambiguousTemps = {};
    function isTempName(name) {
        return name.charAt(0) === '#' ||
            (dialect === 'db2' && /^SESSION\./i.test(name));
    }
    function lookupTemp(ctx, name) {
        var key = name.toUpperCase();
        while (ctx) {
            if (ctx.temps && ctx.temps[key])
                return ctx.temps[key];
            ctx = ctx.parent;
        }
        return null;
    }
    function noteAmbiguousTemp(def, span) {
        var key = def.name.toUpperCase();
        if (ambiguousTemps[key])
            return;
        ambiguousTemps[key] = 1;
        diagnosticsOut.push({ severity: 'info', code: 'temp_flow_ambiguous',
            message: 'Temporary table ' + def.name + ' has more than one possible producer ' +
                '(conditional write or branch merge); data-flow edges to its consumers are not drawn.',
            span: span, scope: 'region' });
    }
    function dataEdge(fromId, toId, name) {
        if (fromId === toId)
            return;
        link(fromId, toId, name, 'solid', 'data');
        stats.dataflow++;
    }
    /* Wire a statement's temp-table reads (and read-modify writes) from their
       reaching definitions; return the writes the statement performs. */
    function flowTempFacts(st, nodeId, ctx) {
        var facts = statementFacts(st.toks), span = spanOfTokens(st.toks);
        var writes = null;
        facts.reads.forEach(function (name) {
            if (!isTempName(name))
                return;
            var def = lookupTemp(ctx, name);
            if (!def)
                return;
            if (def.multi) {
                noteAmbiguousTemp(def, span);
                return;
            }
            dataEdge(def.id, nodeId, def.name);
        });
        facts.writes.forEach(function (name) {
            if (!isTempName(name))
                return;
            var def = lookupTemp(ctx, name);
            if (def && def.multi)
                noteAmbiguousTemp(def, span);
            else if (def)
                dataEdge(def.id, nodeId, def.name);
            writes = writes || {};
            writes[name.toUpperCase()] = { id: nodeId, name: name, multi: false };
        });
        return writes;
    }
    /* Copy a branch's writes into a merge map, flagged ambiguous. */
    function mergeTempsMulti(acc, from) {
        if (!from)
            return;
        Object.keys(from).forEach(function (k) {
            if (!acc[k])
                acc[k] = { id: from[k].id, name: from[k].name, multi: true };
        });
    }
    function ambiguousCopy(from) {
        if (!from || !Object.keys(from).length)
            return null;
        var out = {};
        mergeTempsMulti(out, from);
        return out;
    }
    function tsqlTransactionText(st, ctx) {
        var out = textOf(st), states = currentXactStates(ctx), depth = currentTranDepth(ctx);
        if (!st.toks.length)
            return out;
        var action = tsqlTransactionAction(st), head = st.toks[0].u;
        if (head === 'ROLLBACK') {
            var full = !action.target;
            if (states === TSQL_XACT_UNCOMMITTABLE)
                return out + (full ? ' — required full rollback' : ' — full rollback required');
            if (states === TSQL_XACT_NONE)
                return out + ' — invalid: no active transaction';
            if (full && (states & TSQL_XACT_NONE) === 0)
                return out + ' — roll back active transaction; reset depth to 0';
            if (full)
                return out + ' — full rollback; reset depth to 0';
            if (action.staticTarget && currentSavepoints(ctx)[action.target])
                return out + ' — roll back to savepoint ' + action.target + '; depth unchanged';
            return out + ' — named target unresolved; full or savepoint rollback';
        }
        if (head === 'COMMIT') {
            if (states === TSQL_XACT_UNCOMMITTABLE)
                return out + ' — invalid: transaction uncommittable';
            if (states === TSQL_XACT_NONE)
                return out + ' — invalid: no active transaction';
            if (depth.min === 1 && depth.max === 1 &&
                (states & TSQL_XACT_UNCOMMITTABLE) === 0)
                return out + ' — commit outer transaction; depth 1 → 0';
            if (depth.min >= 2 && (states & TSQL_XACT_UNCOMMITTABLE) === 0)
                return out + ' — nested commit only; decrement depth';
            if (states === TSQL_XACT_COMMITTABLE)
                return out + ' — commit committable transaction; decrement depth';
            if (depth.min >= 2)
                return out + ' — nested commit attempt; outer transaction remains if valid';
            return out + ' — decrement depth; durable only at outermost';
        }
        if (head === 'SAVE' || head === 'SAVEPOINT') {
            if (states === TSQL_XACT_UNCOMMITTABLE)
                return out + ' — invalid: full rollback required';
            if (states === TSQL_XACT_NONE)
                return out + ' — invalid: no active transaction';
            return out + ' — create savepoint' + (action.target ? ' ' + action.target : '') +
                (states & TSQL_XACT_UNCOMMITTABLE ? ' if committable' : '') +
                '; depth unchanged';
        }
        if (head === 'BEGIN') {
            if (depth.max === 0)
                return out + ' — start outer transaction; depth 0 → 1';
            if (depth.min >= 1)
                return out + ' — begin nested transaction; increment depth';
            return out + ' — increment transaction depth';
        }
        return out;
    }
    function tsqlStatementText(st, ctx) {
        if (kindOf(st) === 'tran')
            return tsqlTransactionText(st, ctx);
        if (st.toks.length >= 3 && st.toks[0].u === 'SET' && st.toks[1].u === 'XACT_ABORT') {
            var catchNote = currentInCatch(ctx)
                ? ' · set inside CATCH; applies to later statements' : '';
            if (st.toks[2].u === 'ON')
                return textOf(st) + ' — runtime errors abort transactions' + catchNote;
            if (st.toks[2].u === 'OFF')
                return textOf(st) + ' — statement errors may leave transaction active' + catchNote;
        }
        return textOf(st);
    }
    function applyTsqlStatementState(st, ctx) {
        if (st.toks.length >= 3 && st.toks[0].u === 'SET' && st.toks[1].u === 'XACT_ABORT') {
            if (st.toks[2].u === 'ON')
                ctx.xactAbort = true;
            else if (st.toks[2].u === 'OFF')
                ctx.xactAbort = false;
            return;
        }
        if (kindOf(st) !== 'tran')
            return;
        var action = tsqlTransactionAction(st), depth = currentTranDepth(ctx);
        var states = currentXactStates(ctx);
        if (action.kind === 'begin') {
            ctx.tranDepth = {
                min: depth.min + 1,
                max: depth.max === null ? null : depth.max + 1
            };
            ctx.xactStates = depth.max === 0
                ? TSQL_XACT_COMMITTABLE
                : (states & TSQL_XACT_NONE
                    ? TSQL_XACT_UNCOMMITTABLE | TSQL_XACT_COMMITTABLE
                    : states);
        }
        else if (action.kind === 'commit') {
            ctx.tranDepth = {
                min: Math.max(0, depth.min - 1),
                max: depth.max === null ? null : Math.max(0, depth.max - 1)
            };
            if (ctx.tranDepth.max === 0)
                ctx.xactStates = TSQL_XACT_NONE;
            else if (ctx.tranDepth.min >= 1)
                ctx.xactStates = TSQL_XACT_COMMITTABLE;
            else
                ctx.xactStates = TSQL_XACT_NONE | TSQL_XACT_COMMITTABLE;
            if (ctx.tranDepth.max === 0)
                ctx.savepoints = {};
        }
        else if (action.kind === 'rollback' && !action.target) {
            ctx.tranDepth = { min: 0, max: 0 };
            ctx.xactStates = TSQL_XACT_NONE;
            ctx.savepoints = {};
        }
        else if (action.kind === 'save' && action.staticTarget) {
            var saved = {}, inherited = currentSavepoints(ctx);
            Object.keys(inherited).forEach(function (name) { saved[name] = 1; });
            saved[action.target] = 1;
            ctx.savepoints = saved;
            ctx.xactStates = TSQL_XACT_COMMITTABLE;
            ctx.tranDepth = intersectDepth(depth, { min: 1, max: null });
        }
    }
    function findLoop(ctx, target) {
        while (ctx) {
            if (ctx.loop && (!target ||
                (ctx.loop.label && ctx.loop.label.toUpperCase() === target.toUpperCase())))
                return ctx.loop;
            ctx = ctx.parent;
        }
        return null;
    }
    function isNotFoundHandler(handler) {
        return handler.conditionKey.indexOf('NOT FOUND') >= 0 ||
            handler.conditionKey.indexOf('02000') >= 0;
    }
    function handlerAcceptsNode(handler, node) {
        if (!isNotFoundHandler(handler))
            return true;
        return /^FETCH\b/i.test(node.text) || /^SELECT\b.+\bINTO\b/i.test(node.text);
    }
    function activeHandlers(ctx) {
        var found = [], seen = {};
        while (ctx) {
            for (var i = 0; i < ctx.handlers.length; i++) {
                var handler = ctx.handlers[i];
                if (!seen[handler.conditionKey]) {
                    seen[handler.conditionKey] = 1;
                    found.push(handler);
                }
            }
            ctx = ctx.parent;
        }
        return found;
    }
    function wireHandlerSources(created, ctx) {
        var sources = created.filter(function (node) {
            return HANDLER_SOURCES.indexOf(node.cls) >= 0 && !handlerProcessed[node.id] &&
                !unreachable[node.id];
        });
        if (!sources.length)
            return;
        sources.forEach(function (node) { handlerProcessed[node.id] = 1; });
        activeHandlers(ctx).forEach(function (handler) {
            var accepted = sources.filter(function (node) { return handlerAcceptsNode(handler, node); });
            var selected = fanIn ? accepted : (handler.summarySource ? [] : accepted.slice(0, 1));
            selected.forEach(function (source) {
                var key = handler.id + '>' + source.id;
                if (handlerWires[key])
                    return;
                handlerWires[key] = 1;
                link(source.id, handler.id, handler.label, 'dotted');
                if (!handler.summarySource)
                    handler.summarySource = source.id;
                handler.resumeSources.push(source.id);
            });
        });
    }
    function wireContinueResumes() {
        db2Handlers.forEach(function (handler) {
            if (handler.kind !== 'CONTINUE' || !isNotFoundHandler(handler))
                return;
            var targets = {};
            handler.resumeSources.forEach(function (source) {
                edges.forEach(function (edge) {
                    if (edge.from === source && edge.style === 'solid' && !targets[edge.to]) {
                        targets[edge.to] = 1;
                        link(handler.terminal, edge.to, 'resume', 'dotted');
                    }
                });
            });
        });
    }
    function emitList(list, ctx, depth) {
        if (depth > stats.depth)
            stats.depth = depth;
        var local = { parent: ctx, handlers: [], handlerExits: [] };
        var entry = null, exits = [], i = 0, reachable = true;
        while (i < list.length) {
            var st = list[i], res, mark = nodes.length;
            if (st.type === 'go') {
                i++;
                continue;
            }
            var statementReachable = reachable || st.type === 'label';
            if (group && st.type === 'stmt' && kindOf(st) === 'stmt' &&
                !(dialect === 'tsql' && tsqlStatefulStatement(st))) {
                var run = [st], j = i + 1;
                while (j < list.length && run.length < 6) {
                    var candidate = list[j];
                    if (candidate.type !== 'stmt' || kindOf(candidate) !== 'stmt' ||
                        (dialect === 'tsql' && tsqlStatefulStatement(candidate)))
                        break;
                    run.push(candidate);
                    j++;
                }
                if (run.length > 1) {
                    var runSpan = { start: run[0].toks[0].pos,
                        end: run[run.length - 1].toks[run[run.length - 1].toks.length - 1].end };
                    var id = add('rect', run.map(textOf).join('\n'), 'stmt', runSpan, run.map(textOf));
                    stats.stmt += run.length;
                    if (statementReachable) {
                        /* Temp flow across a grouped run: reads wire from pre-run
                           definitions; writes become the run's reaching definitions. */
                        var runReads = {}, runWrites = {};
                        run.forEach(function (rst) {
                            var facts = statementFacts(rst.toks);
                            facts.reads.forEach(function (n) {
                                if (isTempName(n))
                                    runReads[n.toUpperCase()] = 1;
                            });
                            facts.writes.forEach(function (n) {
                                if (isTempName(n))
                                    runWrites[n.toUpperCase()] = { id: id, name: n, multi: false };
                            });
                        });
                        Object.keys(runReads).forEach(function (k) {
                            if (runWrites[k])
                                return;
                            var def = lookupTemp(local, k);
                            if (!def)
                                return;
                            if (def.multi)
                                noteAmbiguousTemp(def, runSpan);
                            else
                                dataEdge(def.id, id, def.name);
                        });
                        Object.keys(runWrites).forEach(function (k) {
                            var def = lookupTemp(local, k);
                            if (def && def.multi)
                                noteAmbiguousTemp(def, runSpan);
                            else if (def)
                                dataEdge(def.id, id, def.name);
                        });
                        if (Object.keys(runWrites).length) {
                            local.temps = local.temps || {};
                            Object.keys(runWrites).forEach(function (k) {
                                local.temps[k] = runWrites[k];
                            });
                        }
                    }
                    res = { entry: id, exits: [{ id: id }] };
                    i = j;
                }
                else {
                    res = emitOne(st, local, depth, statementReachable);
                    i++;
                }
            }
            else {
                res = emitOne(st, local, depth, statementReachable);
                i++;
            }
            if (!statementReachable)
                nodes.slice(mark).forEach(function (node) { unreachable[node.id] = 1; });
            if (st.type !== 'handler' && statementReachable)
                wireHandlerSources(nodes.slice(mark), local);
            if (!res || !res.entry)
                continue;
            if (res.endTemps) {
                local.temps = local.temps || {};
                Object.keys(res.endTemps).forEach(function (k) {
                    local.temps[k] = res.endTemps[k];
                });
            }
            if (!entry)
                entry = res.entry;
            if (!statementReachable)
                continue;
            if (!reachable)
                exits = [];
            joinExits(exits, res.entry);
            exits = res.exits;
            if (dialect === 'tsql' && st.type === 'stmt' && exits.length)
                applyTsqlStatementState(st, local);
            reachable = exits.length > 0;
        }
        exits = exits.concat(local.handlerExits);
        return { entry: entry, exits: exits, endTemps: local.temps || null,
            endSavepoints: local.savepoints || null };
    }
    function emitBlock(st, ctx, depth, reachable) {
        if (st.atomic && dialect === 'db2') {
            var am = add('marker', 'BEGIN ATOMIC · rollback scope', 'try', null, null, 'DB2 ATOMIC block rollback scope');
            var innerA = emitList(st.body, ctx, depth + 1);
            if (innerA.entry)
                link(am, innerA.entry);
            var ao = [];
            var rb = null;
            for (var ai0 = 0; ai0 < innerA.exits.length; ai0++) {
                var ex0 = innerA.exits[ai0];
                var nd0 = nodes.filter(function (n) { return n.id === ex0.id; })[0];
                var unwind = nd0 && (/Exit compound block/.test(nd0.text) || /Undo and exit/.test(nd0.text));
                if (unwind) {
                    if (!rb)
                        rb = add('round', 'Implicit rollback · ATOMIC block', 'err', null, null, 'implicit DB2 ATOMIC rollback after UNDO/EXIT handler');
                    link(ex0.id, rb, ex0.label || 'undo');
                }
                else
                    ao.push(ex0);
            }
            return { entry: am, exits: ao, endTemps: innerA.endTemps || null,
                endSavepoints: innerA.endSavepoints || null };
        }
        return emitList(st.body, ctx, depth);
    }
    function emitStmt(st, ctx, depth, reachable) {
        stats.stmt++;
        var statementKind = kindOf(st);
        var pgTransaction = dialect === 'plpgsql' && statementKind === 'tran'
            ? pgTransactionAssessment(st.toks, header.kind || '', currentPgSubtransaction(ctx))
            : null;
        var statementText = dialect === 'tsql' ? tsqlStatementText(st, ctx) : textOf(st);
        if (pgTransaction)
            statementText += ' — ' + pgTransaction.label;
        var invalidTransaction = statementKind === 'tran' &&
            ((dialect === 'tsql' && invalidTsqlTransactionAction(st, ctx)) ||
                (dialect === 'plpgsql' && !!pgTransaction && pgTransaction.invalid));
        var id = add(invalidTransaction ? 'round' : 'rect', statementText, invalidTransaction ? 'err' : statementKind, spanOfTokens(st.toks));
        var stmtWrites = reachable === false ? null : flowTempFacts(st, id, ctx);
        return { entry: id, exits: invalidTransaction ? [] : [{ id: id }],
            endTemps: stmtWrites };
    }
    function emitDynamic(st, ctx, depth, reachable) {
        stats.stmt++;
        stats.opaque++;
        var dyn = add('rect', 'Dynamic SQL — ' + clip(joinToks(st.toks, 42), 42), 'opaque', spanOfTokens(st.toks));
        return { entry: dyn, exits: [{ id: dyn }] };
    }
    function emitUnknown(st, ctx, depth, reachable) {
        stats.stmt++;
        stats.opaque++;
        var unknown = add('rect', 'Unresolved SQL — ' + clip(joinToks(st.toks, 42), 42), 'opaque', spanOfTokens(st.toks));
        return { entry: unknown, exits: [{ id: unknown }] };
    }
    function emitIf(st, ctx, depth, reachable) {
        stats.branch++;
        var xactTest = dialect === 'tsql' ? tsqlXactStateTest(st.cond) : null;
        var depthTest = dialect === 'tsql' && !xactTest ? tsqlTranCountTest(st.cond) : null;
        var incomingStates = currentXactStates(ctx);
        var incomingDepth = currentTranDepth(ctx);
        var trueDepth = xactTest
            ? depthForStates(incomingDepth, incomingStates & xactTest.trueStates)
            : (depthTest ? intersectDepth(incomingDepth, depthTest.trueDepth) : incomingDepth);
        var falseDepth = xactTest
            ? depthForStates(incomingDepth, incomingStates & xactTest.falseStates)
            : (depthTest ? intersectDepth(incomingDepth, depthTest.falseDepth) : incomingDepth);
        var trueStates = xactTest
            ? incomingStates & xactTest.trueStates
            : (depthTest ? incomingStates & statesForDepth(trueDepth) : incomingStates);
        var falseStates = xactTest
            ? incomingStates & xactTest.falseStates
            : (depthTest ? incomingStates & statesForDepth(falseDepth) : incomingStates);
        var conditionText = xactTest ? xactTest.text :
            (depthTest ? depthTest.text : clip(joinToks(st.cond, 60), 60));
        var c = add('diamond', conditionText, 'cond', spanOfTokens(st.cond));
        var trueCtx = xactTest || depthTest
            ? withTsqlState(ctx, trueStates, trueDepth) : ctx;
        var falseCtx = xactTest || depthTest
            ? withTsqlState(ctx, falseStates, falseDepth) : ctx;
        var t = st.then ? emitOne(st.then, trueCtx, depth + 1) : null;
        var e = st.else ? emitOne(st.else, falseCtx, depth + 1) : null;
        var ex = [];
        var yesLabel = xactTest ? 'yes · ' + xactStatesLabel(trueStates) :
            (depthTest ? 'yes · ' + depthRangeLabel(trueDepth) : 'yes');
        var noLabel = xactTest ? 'no · ' + xactStatesLabel(falseStates) :
            (depthTest ? 'no · ' + depthRangeLabel(falseDepth) : 'no');
        if (t && t.entry) {
            link(c, t.entry, yesLabel);
            ex = ex.concat(t.exits);
        }
        else
            ex.push({ id: c, label: yesLabel });
        if (e && e.entry) {
            link(c, e.entry, noLabel);
            ex = ex.concat(e.exits);
        }
        else
            ex.push({ id: c, label: noLabel });
        var ifTemps = {};
        mergeTempsMulti(ifTemps, t && t.endTemps);
        mergeTempsMulti(ifTemps, e && e.endTemps);
        return { entry: c, exits: ex,
            endTemps: Object.keys(ifTemps).length ? ifTemps : null };
    }
    function emitCase(st, ctx, depth, reachable) {
        if (!st.branches.length) {
            stats.stmt++;
            var cs = add('rect', clip('CASE ' + joinToks(st.sel || [], 44), 52), 'stmt', spanOfTokens(st.sel));
            return { entry: cs, exits: [{ id: cs }] };
        }
        var selTxt = st.sel && st.sel.length ? joinToks(st.sel, 40) : '';
        var entry = null, prev = null, exits = [];
        var caseTemps = {};
        for (var b = 0; b < st.branches.length; b++) {
            stats.branch++;
            var br = st.branches[b];
            var lab = (selTxt ? selTxt + ' = ' : '') + clip(joinToks(br.cond, 44), 44);
            var d = add('diamond', clip(lab, 58), 'cond', spanOfTokens(br.cond));
            if (!entry)
                entry = d;
            if (prev)
                link(prev, d, 'no');
            var bb = emitList(br.body, ctx, depth + 1);
            mergeTempsMulti(caseTemps, bb.endTemps);
            if (bb.entry) {
                link(d, bb.entry, 'yes');
                exits = exits.concat(bb.exits);
            }
            else
                exits.push({ id: d, label: 'yes' });
            prev = d;
        }
        if (st.else) {
            var eb = emitList(st.else, ctx, depth + 1);
            mergeTempsMulti(caseTemps, eb.endTemps);
            if (eb.entry) {
                link(prev, eb.entry, 'else');
                exits = exits.concat(eb.exits);
            }
        }
        else if (prev)
            exits.push({ id: prev, label: 'no' });
        return { entry: entry, exits: exits,
            endTemps: Object.keys(caseTemps).length ? caseTemps : null };
    }
    function emitIteration(st, ctx, depth, reachable) {
        stats.loop++;
        var txt = st.type === 'while' ? clip(joinToks(st.cond, 58), 58)
            : st.type === 'for' ? clip('for ' + joinToks(st.head, 54), 58)
                : 'loop';
        var wc = add('hex', txt, 'loop', spanOfTokens(st.cond || st.head));
        var inner = {
            loop: { cond: wc, breaks: [], label: st.label || null },
            parent: ctx, handlers: [], handlerExits: []
        };
        var body = st.body ? emitOne(st.body, inner, depth + 1) : null;
        if (body && body.entry) {
            link(wc, body.entry, st.type === 'loop' ? '' : 'yes');
            joinExits(body.exits, wc);
        }
        else
            link(wc, wc, 'loop');
        var outs = inner.loop.breaks.slice();
        if (st.type !== 'loop')
            outs.push({ id: wc, label: 'done' });
        return { entry: wc, exits: outs, endTemps: ambiguousCopy(body && body.endTemps) };
    }
    function emitRepeat(st, ctx, depth, reachable) {
        stats.loop++;
        var rc = add('diamond', 'until ' + clip(joinToks(st.cond, 50), 50), 'loop', spanOfTokens(st.cond));
        var inner2 = {
            loop: { cond: rc, breaks: [], label: st.label || null },
            parent: ctx, handlers: [], handlerExits: []
        };
        var body2 = st.body ? emitOne(st.body, inner2, depth + 1) : null;
        if (body2 && body2.entry) {
            joinExits(body2.exits, rc);
            link(rc, body2.entry, 'no');
            var repeatExits = [{ id: rc, label: 'yes' }];
            return { entry: body2.entry, exits: repeatExits.concat(inner2.loop.breaks),
                endTemps: ambiguousCopy(body2.endTemps) };
        }
        return { entry: rc, exits: [{ id: rc, label: 'yes' }] };
    }
    function emitTry(st, ctx, depth, reachable) {
        stats.cat += st.handlers.length || 1;
        var tstart = add('marker', dialect === 'tsql' ? 'BEGIN TRY' :
            (dialect === 'plpgsql' ? 'BEGIN exception block · subtransaction' : 'BEGIN block'), 'try', null, null, 'exception-protected region entry');
        var mark = nodes.length;
        var exceptionCtx = dialect === 'plpgsql'
            ? { parent: ctx, handlers: [], handlerExits: [], pgSubtransaction: true }
            : ctx;
        var tb = emitList(st.body, exceptionCtx, depth + 1);
        if (tb.entry)
            link(tstart, tb.entry);
        var tryExits = tb.entry ? tb.exits.slice() : [{ id: tstart }];
        /* T-SQL CATCH scope: savepoints declared in the TRY body remain visible
           to savepoint-only recovery inside the handler, and statements know
           they run in a CATCH scope. */
        var handlerCtx = exceptionCtx;
        if (dialect === 'tsql') {
            handlerCtx = { parent: ctx, handlers: [], handlerExits: [], inCatch: true };
            if (tb.endSavepoints && Object.keys(tb.endSavepoints).length)
                handlerCtx.savepoints = tb.endSavepoints;
        }
        var tryTemps = {};
        mergeTempsMulti(tryTemps, tb.endTemps);
        /* Explicit errors always identify their source; fan-in adds potential raisers. */
        var explicitRaisers = [], raisers = [];
        nodes.slice(mark).forEach(function (n) {
            if (n.cls === 'err' && !guarded[n.id] && !unreachable[n.id])
                explicitRaisers.push(n.id);
        });
        raisers = explicitRaisers.slice();
        if (fanIn)
            nodes.slice(mark).forEach(function (n) {
                if (PROTECTABLE.indexOf(n.cls) >= 0 && !guarded[n.id] && !unreachable[n.id] &&
                    raisers.indexOf(n.id) < 0)
                    raisers.push(n.id);
            });
        var handlerMarkers = [], handlerLabels = [];
        for (var hh = 0; hh < st.handlers.length; hh++) {
            var h = st.handlers[hh];
            var lab2 = h.cond && h.cond.length ? clip(joinToks(h.cond, 40), 40) : 'CATCH';
            var catchText = lab2 === 'CATCH' ? 'BEGIN CATCH' : ('WHEN ' + lab2);
            if (dialect === 'tsql' && lab2 === 'CATCH' && currentXactAbort(ctx) === true)
                catchText += ' · XACT_ABORT ON at TRY entry; inspect XACT_STATE';
            var cm = add('marker', catchText, 'catch', null, null, 'exception handler entry');
            if (lab2 !== 'CATCH' && dialect !== 'tsql')
                nodes[nodes.length - 1].text = 'EXCEPTION WHEN ' + lab2;
            handlerMarkers.push(cm);
            handlerLabels.push(lab2);
        }
        var handlerReachable = handlerMarkers.map(function () { return false; });
        var junction = null, handledRaisers = {};
        if (dialect === 'plpgsql') {
            var unknownRaisers = raisers.filter(function (id) { return !pgErrors[id]; });
            explicitRaisers.forEach(function (id) {
                var error = pgErrors[id];
                if (!error)
                    return;
                for (var hi = 0; hi < st.handlers.length; hi++) {
                    if (pgHandlerMatches(st.handlers[hi].cond, error)) {
                        link(id, handlerMarkers[hi], '', 'dotted');
                        handlerReachable[hi] = true;
                        handledRaisers[id] = 1;
                        break;
                    }
                }
            });
            if (unknownRaisers.length && handlerMarkers.length > 1) {
                junction = add('marker', 'on error', 'catch', null, null, 'exception fan-in junction');
                unknownRaisers.forEach(function (id) { link(id, junction, '', 'dotted'); });
                handlerMarkers.forEach(function (id, index) {
                    link(junction, id, handlerLabels[index], 'dotted');
                    handlerReachable[index] = true;
                });
            }
            else if (unknownRaisers.length && handlerMarkers.length) {
                unknownRaisers.forEach(function (id) { link(id, handlerMarkers[0], '', 'dotted'); });
                handlerReachable[0] = true;
            }
            if (st.handlers.some(function (handler) { return pgHandlerHasOthers(handler.cond); }))
                unknownRaisers.forEach(function (id) { handledRaisers[id] = 1; });
            if (!fanIn || !raisers.length)
                handlerMarkers.forEach(function (id, index) {
                    link(tstart, id, 'error', 'dotted');
                    handlerReachable[index] = true;
                });
        }
        else {
            if (fanIn && raisers.length && handlerMarkers.length > 1)
                junction = add('marker', 'on error', 'catch', null, null, 'exception fan-in junction');
            handlerMarkers.forEach(function (cm, index) {
                if (junction) {
                    link(junction, cm, handlerLabels[index] === 'CATCH' ? '' : handlerLabels[index], 'dotted');
                    handlerReachable[index] = true;
                }
                else if (fanIn && raisers.length) {
                    raisers.forEach(function (id) { link(id, cm, '', 'dotted'); });
                    handlerReachable[index] = true;
                }
                else {
                    link(tstart, cm, 'error', 'dotted');
                    explicitRaisers.forEach(function (id) { link(id, cm, '', 'dotted'); });
                    handlerReachable[index] = true;
                }
            });
            if (junction)
                raisers.forEach(function (id) { link(id, junction, '', 'dotted'); });
            (fanIn ? raisers : explicitRaisers).forEach(function (id) { handledRaisers[id] = 1; });
        }
        for (var hbIndex = 0; hbIndex < st.handlers.length; hbIndex++) {
            var handlerScopeMark = nodes.length;
            var rollbackMarker = null;
            if (dialect === 'plpgsql') {
                var rollbackLines = ['Implicit rollback · ' + clip(handlerLabels[hbIndex], 32),
                    'Persistent changes undone · variables preserved'];
                rollbackMarker = add('marker', rollbackLines.join('\n'), 'tran', null, rollbackLines, 'implicit PL/pgSQL subtransaction rollback');
            }
            var cb2 = emitList(st.handlers[hbIndex].body, handlerCtx, depth + 1);
            mergeTempsMulti(tryTemps, cb2.endTemps);
            if (handlerReachable[hbIndex] && cb2.entry) {
                if (rollbackMarker) {
                    link(handlerMarkers[hbIndex], rollbackMarker);
                    link(rollbackMarker, cb2.entry);
                }
                else
                    link(handlerMarkers[hbIndex], cb2.entry);
                tryExits = tryExits.concat(cb2.exits);
            }
            else if (handlerReachable[hbIndex]) {
                if (rollbackMarker) {
                    link(handlerMarkers[hbIndex], rollbackMarker);
                    tryExits.push({ id: rollbackMarker });
                }
                else
                    tryExits.push({ id: handlerMarkers[hbIndex] });
            }
            else {
                unreachable[handlerMarkers[hbIndex]] = 1;
                nodes.slice(handlerScopeMark).forEach(function (node) { unreachable[node.id] = 1; });
            }
        }
        Object.keys(handledRaisers).forEach(function (id) { guarded[id] = 1; });
        return { entry: tstart, exits: tryExits,
            endTemps: Object.keys(tryTemps).length ? tryTemps : null };
    }
    function emitHandler(st, ctx, depth, reachable) {
        stats.cat++;
        var condition = clip(joinToks(st.conds, 34), 34);
        var hm = add('marker', st.kind + ' HANDLER FOR ' + condition, 'catch', spanOfTokens(st.conds));
        /* Same-scope handlers do not handle conditions raised by one another. */
        var hb = st.body ? emitList([st.body], ctx ? ctx.parent : null, depth + 1) : null;
        if (hb && hb.entry)
            link(hm, hb.entry);
        var terminalText = st.kind === 'CONTINUE'
            ? 'Resume after raising statement'
            : (st.kind === 'UNDO' ? 'Undo and exit compound block' : 'Exit compound block');
        var terminal = add('marker', terminalText, st.kind === 'CONTINUE' ? 'flowctl' : 'catch', null, null, 'DB2 handler terminal action');
        joinExits(hb && hb.entry ? hb.exits : [{ id: hm }], terminal);
        if (ctx) {
            var handlerFlow = {
                id: hm, kind: st.kind, label: condition || 'condition',
                conditionKey: (condition || 'condition').toUpperCase(),
                scopeExit: st.kind === 'CONTINUE' ? null : terminal,
                summarySource: null, terminal: terminal, resumeSources: []
            };
            ctx.handlers.push(handlerFlow);
            db2Handlers.push(handlerFlow);
            if (st.kind !== 'CONTINUE')
                ctx.handlerExits.push({ id: terminal, label: st.kind === 'UNDO' ? 'undo' : 'handler exit' });
        }
        return { entry: null, exits: [],
            endTemps: ambiguousCopy(hb && hb.endTemps) };
    }
    function emitReturn(st, ctx, depth, reachable) {
        var r = add('round', clip(joinToks(st.toks, 40), 40) || 'RETURN', 'ret', spanOfTokens(st.toks));
        return { entry: r, exits: [] };
    }
    function emitThrow(st, ctx, depth, reachable) {
        var th = add('round', clip(joinToks(st.toks, 46), 46), 'err', spanOfTokens(st.toks));
        if (dialect === 'plpgsql')
            pgErrors[th] = pgErrorFromRaise(st.toks);
        return { entry: th, exits: [] };
    }
    function emitSqliteRaise(st, ctx, depth, reachable) {
        var effects = {
            IGNORE: 'abandon trigger/query; no rollback',
            FAIL: 'stop statement; keep prior changes',
            ABORT: 'roll back statement changes',
            ROLLBACK: 'roll back transaction'
        };
        var sr = add('round', 'RAISE ' + st.action + ' — ' + effects[st.action], st.action === 'IGNORE' ? 'halt' : 'err', spanOfTokens(st.toks));
        return { entry: sr, exits: [] };
    }
    function emitLoopControl(st, ctx, depth, reachable) {
        var isBreak = st.type === 'break';
        var L = findLoop(ctx, st.target);
        var word = (st.word || (isBreak ? 'BREAK' : 'CONTINUE')).toUpperCase() + (st.target ? ' ' + st.target : '');
        if (st.when && st.when.length) {
            stats.branch++;
            var dq = add('diamond', word + ' WHEN ' + clip(joinToks(st.when, 40), 40), 'cond', st.span);
            if (L) {
                if (isBreak)
                    L.breaks.push({ id: dq, label: 'yes' });
                else
                    link(dq, L.cond, 'yes');
            }
            else if (st.target) {
                var uq = add('rect', 'Unresolved label: ' + st.target, 'flowctl', null, null, 'unresolved ' + word.split(' ')[0].toLowerCase() + ' target');
                link(dq, uq, 'goto', 'dotted');
            }
            return { entry: dq, exits: [{ id: dq, label: 'no' }] };
        }
        var bn = add('rect', word, 'flowctl', st.span);
        if (L) {
            if (isBreak)
                L.breaks.push({ id: bn });
            else
                link(bn, L.cond, 'continue');
        }
        else if (st.target) {
            var ub = add('rect', 'Unresolved label: ' + st.target, 'flowctl', null, null, 'unresolved ' + word.split(' ')[0].toLowerCase() + ' target');
            link(bn, ub, 'goto', 'dotted');
        }
        return { entry: bn, exits: [] };
    }
    function emitLabel(st, ctx, depth, reachable) {
        var lb = add('marker', st.label + ':', 'flowctl', st.span);
        labels[st.label.toUpperCase()] = lb;
        return { entry: lb, exits: [{ id: lb }] };
    }
    function emitGoto(st, ctx, depth, reachable) {
        var g = add('rect', 'GOTO ' + st.label, 'flowctl', st.span);
        gotos.push({ from: g, to: st.label.toUpperCase(), label: st.label });
        return { entry: g, exits: [] };
    }
    function emitOne(st, ctx, depth, reachable) {
        switch (st.type) {
            case 'block':
                return emitBlock(st, ctx, depth, reachable);
            case 'stmt':
                return emitStmt(st, ctx, depth, reachable);
            case 'dynamic':
                return emitDynamic(st, ctx, depth, reachable);
            case 'unknown':
                return emitUnknown(st, ctx, depth, reachable);
            case 'if':
                return emitIf(st, ctx, depth, reachable);
            case 'case':
                return emitCase(st, ctx, depth, reachable);
            case 'while':
            case 'for':
            case 'loop':
                return emitIteration(st, ctx, depth, reachable);
            case 'repeat':
                return emitRepeat(st, ctx, depth, reachable);
            case 'try':
                return emitTry(st, ctx, depth, reachable);
            case 'handler':
                return emitHandler(st, ctx, depth, reachable);
            case 'return':
                return emitReturn(st, ctx, depth, reachable);
            case 'throw':
                return emitThrow(st, ctx, depth, reachable);
            case 'sqlite_raise':
                return emitSqliteRaise(st, ctx, depth, reachable);
            case 'break':
            case 'continue':
                return emitLoopControl(st, ctx, depth, reachable);
            case 'label':
                return emitLabel(st, ctx, depth, reachable);
            case 'goto':
                return emitGoto(st, ctx, depth, reachable);
        }
        return null;
    }
    var startText = header.name
        ? header.name + (header.params ? '(' + clip(header.params, 44) + ')' : '')
        : (header.kind ? header.kind.toLowerCase() : 'Script start');
    var start = add('round', startText, 'start', null, null, 'diagram entry');
    var head = start;
    if (header.gate && header.gate.length) { /* SQLite trigger WHEN clause */
        stats.branch++;
        var gd = add('diamond', clip(joinToks(header.gate, 58), 58), 'cond', spanOfTokens(header.gate));
        link(start, gd);
        head = gd;
    }
    var body = emitList(ast, null, 1);
    var end = add('round', 'End', 'start', null, null, 'diagram exit');
    if (head !== start) {
        if (body.entry)
            link(head, body.entry, 'yes');
        else
            link(head, end, 'yes');
        link(head, end, 'no');
    }
    else if (body.entry)
        link(start, body.entry);
    joinExits(body.entry ? body.exits : [{ id: head }], end);
    wireContinueResumes();
    for (var i2 = 0; i2 < nodes.length; i2++)
        if (nodes[i2].cls === 'ret')
            link(nodes[i2].id, end, '', 'dotted');
    for (var g2 = 0; g2 < gotos.length; g2++)
        if (labels[gotos[g2].to])
            link(gotos[g2].from, labels[gotos[g2].to], 'goto', 'dotted');
    for (var g3 = 0; g3 < gotos.length; g3++) {
        if (!labels[gotos[g3].to]) {
            var gun = add('rect', 'Unresolved label: ' + gotos[g3].label, 'flowctl', null, null, 'unresolved GOTO target');
            link(gotos[g3].from, gun, 'goto', 'dotted');
        }
    }
    if (number) {
        var step = 0;
        nodes.forEach(function (n) {
            if (PROTECTABLE.indexOf(n.cls) >= 0 || n.cls === 'notice')
                n.text = (++step) + '. ' + n.text;
        });
        stats.steps = step;
    }
    stats.exit = nodes.filter(function (n) {
        return n.cls === 'ret' || n.cls === 'err' || n.cls === 'halt';
    }).length;
    stats.cc = 1 + stats.branch + stats.loop + stats.cat;
    return { nodes: nodes, edges: edges, stats: stats };
}
/* ---------- shared object/dependency model ---------- */
function buildObjectIR(result, unit) {
    var statements = [], branches = [], reads = [], writes = [], calls = [], resultSets = [];
    walkAst(result.ast, function (st, depth) {
        var condition = null;
        if (st.type === 'if' || st.type === 'while' || st.type === 'repeat')
            condition = st.cond || null;
        else if (st.type === 'for')
            condition = st.head || null;
        else if (st.type === 'case')
            condition = st.sel;
        if (['if', 'case', 'while', 'for', 'loop', 'repeat'].indexOf(st.type) >= 0) {
            branches.push({ type: st.type, depth: depth, span: spanOfTokens(condition) });
        }
        if ('toks' in st) {
            var facts = st.type === 'unknown'
                ? { reads: [], writes: [], calls: [], resultSet: false, dynamic: false }
                : statementFacts(st.toks, st.type === 'dynamic');
            var item = { type: st.type, text: joinToks(st.toks), span: spanOfTokens(st.toks),
                depth: depth, reads: facts.reads, writes: facts.writes,
                calls: facts.calls, resultSet: facts.resultSet, dynamic: facts.dynamic };
            statements.push(item);
            reads = reads.concat(facts.reads);
            writes = writes.concat(facts.writes);
            calls = calls.concat(facts.calls);
            if (facts.resultSet)
                resultSets.push({ statement: statements.length - 1, span: item.span });
        }
        else if (st.type === 'for' && st.head && st.head.some(function (x) { return x.u === 'CURSOR'; })) {
            var cq = queryTokensBehindCursor(st.head);
            var cf = statementFacts(cq);
            reads = reads.concat(cf.reads);
            calls = calls.concat(cf.calls);
        }
    }, 0);
    return {
        id: unit && unit.id || '', name: result.header.name || (unit && unit.name) || 'Script',
        kind: (result.header.kind || unit && unit.kind || 'SCRIPT').replace(/^PROC$/, 'PROCEDURE'),
        dialect: result.dialect, file: unit && unit.file || '', source: unit && unit.sql || '',
        sql: unit && unit.sql || '',
        span: { start: 0, end: (unit && unit.sql || '').length }, statements: statements,
        branches: branches, reads: uniqueNames(reads), writes: uniqueNames(writes),
        calls: uniqueNames(calls), resultSets: resultSets,
        diagnostics: result.diagnostics || []
    };
}
function objectStartAt(toks, i) {
    var t = toks[i], j = i;
    if (!t || ['CREATE', 'ALTER', 'REPLACE'].indexOf(t.u) < 0)
        return null;
    j++;
    if (t.u === 'CREATE' && toks[j] && toks[j].u === 'OR' && toks[j + 1] &&
        ['ALTER', 'REPLACE'].indexOf(toks[j + 1].u) >= 0)
        j += 2;
    while (toks[j] && ['TEMP', 'TEMPORARY', 'MATERIALIZED', 'UNIQUE', 'CLUSTERED'].indexOf(toks[j].u) >= 0)
        j++;
    if (!toks[j] || OBJ_KINDS.indexOf(toks[j].u) < 0)
        return null;
    return { token: j, kind: toks[j].u, pos: t.pos };
}
function splitSqlObjects(sql, fileName) {
    sql = String(sql || '');
    var toks = tokenize(sql), starts = [];
    for (var i = 0; i < toks.length; i++) {
        var found = objectStartAt(toks, i);
        if (found) {
            starts.push(found);
            i = found.token;
        }
    }
    if (!starts.length)
        return [{ id: '', file: fileName || 'Pasted SQL', kind: 'SCRIPT',
                name: fileName || 'Script', start: 0, end: sql.length, sql: sql }];
    return starts.map(function (s, index) {
        var start = index === 0 ? 0 : s.pos, end = index + 1 < starts.length ? starts[index + 1].pos : sql.length;
        return { id: '', file: fileName || 'Pasted SQL', kind: s.kind, name: '', start: start, end: end,
            sql: sql.slice(start, end) };
    });
}
function dependencyGraph(objects, opts, diagnostics = []) {
    const definitions = new Map();
    const ambiguousTargets = new Map();
    var nodes = [], edges = [], ext = {}, seq = 0;
    function add(text, cls, source, objectId, provenance, lines, reason, resolution, resolvedName) {
        var id = 'd' + (++seq);
        var structured = lines && lines.length
            ? lines.map(function (l) { return String(l).trim(); }).filter(function (l) { return l.length > 0; })
            : undefined;
        var node = { id: id, shape: cls === 'src' ? 'io' : 'rect', text: structured ?
                structured.join('\n') : text, cls: cls,
            source: source || null, objectId: objectId || null,
            lines: structured,
            reason: reason || undefined,
            provenance: provenance || (source ? 'source' : (objectId ? 'external' : 'synthetic')) };
        if (resolution)
            node.resolution = resolution;
        if (resolvedName)
            node.resolvedName = resolvedName;
        nodes.push(node);
        return id;
    }
    objects.forEach(function (o, index) {
        var cls = o.kind === 'VIEW' ? 'cte' : (o.kind === 'SCRIPT' ? 'final' : 'call');
        const key = o.name.toUpperCase();
        if (!definitions.has(key))
            definitions.set(key, []);
        definitions.get(key).push(index);
        add(o.name, cls, o.span, o.id, undefined, [o.name, o.kind]);
    });
    function target(name, type) {
        const keyName = name.toUpperCase();
        const known = definitions.get(keyName);
        // A script's display name (even the default "Script"), view or trigger
        // is not evidence of a callable routine. Preserve the unmatched call
        // as an external target instead of inventing local recursion.
        if ((known === null || known === void 0 ? void 0 : known.length) === 1) {
            const kind = objects[known[0]].kind;
            if (type !== 'call' || kind === 'PROCEDURE' || kind === 'FUNCTION')
                return nodes[known[0]].id;
        }
        else if (known) {
            if (!ambiguousTargets.has(keyName)) {
                const candidates = known.map(index => objects[index].file + ' (' + objects[index].id + ')');
                const message = 'Ambiguous definition of ' + name + ' in ' + candidates.join(', ');
                diagnostics.push({ severity: 'warning', code: 'ambiguous_definition', message, span: null, scope: 'document' });
                const id = add(name, 'src', null, null, 'synthetic', [name, 'Ambiguous'], message);
                nodes[nodes.length - 1].ambiguous = true;
                ambiguousTargets.set(keyName, id);
            }
            return ambiguousTargets.get(keyName);
        }
        var key = type + ':' + name.toUpperCase();
        if (!ext[key]) {
            /* Conservative external nodes: an unmatched three-/four-part name keeps
               its complete server.database.schema.object identity instead of a bare
               last-part label. Unmatched object targets are external; temp tables
               are workspace-internal and remain synthetic. */
            if (name.charAt(0) === '#') {
                ext[key] = add(name, 'src', null, null, 'synthetic', undefined, 'temporary table placeholder');
            }
            else {
                var remote = name.split('.').length >= 3;
                var cat = opts && opts.catalogue;
                var res = cat ? resolveCatalogue(cat, name) : { resolution: 'external' };
                if (res.resolution === 'verified' && res.resolvedName) {
                    /* The catalogue proves the identity: render the canonical name
                       (resolved through a synonym or cross-database match) instead of a
                       bare external label. Still an external object to the estate. */
                    ext[key] = add(res.resolvedName, type === 'call' ? 'call' : 'src', null, name, 'external', undefined, undefined, 'verified', res.resolvedName);
                }
                else {
                    ext[key] = add(remote ? 'external: ' + name : name, type === 'call' ? 'call' : 'src', null, name, 'external', undefined, res.resolution === 'conflict'
                        ? 'conflicting catalogue evidence; identity unresolved'
                        : undefined, res.resolution === 'conflict' ? 'conflict' : undefined, undefined);
                }
            }
        }
        return ext[key];
    }
    objects.forEach(function (o, index) {
        // The first nodes are definitions in input order. A name is not an actor ID.
        var from = nodes[index].id;
        [{ items: o.reads, label: 'reads', type: 'read' },
            { items: o.writes, label: 'writes', type: 'write' },
            { items: o.calls, label: 'calls', type: 'call' }].forEach(function (group) {
            group.items.forEach(function (name) {
                var kind = group.type === 'call' ? 'call' :
                    (group.type === 'write' ? 'data' : 'dependency');
                edges.push({ from: from, to: target(name, group.type), label: group.label,
                    style: group.type === 'write' ? 'dotted' : 'solid', kind: kind });
            });
        });
    });
    return { nodes: nodes, edges: edges, stats: {
            objects: objects.length,
            reads: objects.reduce(function (n, o) { return n + o.reads.length; }, 0),
            writes: objects.reduce(function (n, o) { return n + o.writes.length; }, 0),
            calls: objects.reduce(function (n, o) { return n + o.calls.length; }, 0),
            external: Object.keys(ext).length
        } };
}
function analyseEstate(files, opts) {
    opts = opts || {};
    var units = [];
    (files || []).forEach(function (file) {
        units = units.concat(splitSqlObjects(file.text, file.name));
    });
    /* v1.11.0 — same-script column flow: definitions (view/table column lists)
       from objects analysed earlier in the same script cross object boundaries,
       so consumers resolve by definition instead of staying opaque. */
    const scriptDefs = {};
    const seen = new Set(), conflicts = new Set();
    function analyseUnit(unit, index) {
        unit.id = 'object-' + (index + 1);
        var oopts = Object.assign({}, opts, { define: scriptDefs });
        var result = analyse(unit.sql, oopts);
        unit.name = result.header.name || unit.name || ('Script ' + (index + 1));
        var ir = buildObjectIR(result, unit);
        ir.result = result;
        if (result.columnFlow) {
            Object.keys(result.columnFlow.objects).forEach(function (k) {
                var o = result.columnFlow.objects[k];
                if (!o || o.name.charAt(0) === '#')
                    return; /* temps are object-local */
                const key = k.toUpperCase();
                if (!conflicts.has(key) && !scriptDefs[key])
                    scriptDefs[key] = o;
            });
        }
        return ir;
    }
    var objects = units.map(analyseUnit);
    // A later duplicate invalidates any column inference seeded by the first
    // definition, including intervening consumers. Replay only on collisions.
    for (const object of objects) {
        const key = object.name.toUpperCase();
        if (seen.has(key))
            conflicts.add(key);
        seen.add(key);
    }
    if (conflicts.size) {
        for (const key of Object.keys(scriptDefs))
            delete scriptDefs[key];
        objects = units.map(analyseUnit);
    }
    const ambiguous = [];
    var graph = dependencyGraph(objects, opts, ambiguous);
    var catDiags = (opts && opts.catalogueDiagnostics) || [];
    return { objects: objects, graph: graph, stats: graph.stats,
        diagnostics: objects.reduce(function (a, o) { return a.concat(o.diagnostics); }, [])
            .concat(catDiags, ambiguous) };
}
function unresolvedControlTargets(ast) {
    var allLabels = {};
    walkAst(ast, function (st) {
        if (st.type === 'label' && st.label)
            allLabels[st.label.toUpperCase()] = 1;
    }, 0);
    var out = [];
    function scan(list, loops) {
        (list || []).forEach(function (st) {
            if ((st.type === 'break' || st.type === 'continue') && st.target) {
                var hit = loops.some(function (l) { return l === String(st.target).toUpperCase(); });
                if (!hit)
                    out.push({ kind: st.type, label: st.target, span: st.span || null });
            }
            else if (st.type === 'goto' && st.label) {
                if (!allLabels[String(st.label).toUpperCase()])
                    out.push({ kind: 'goto', label: st.label, span: st.span || null });
            }
            else if (st.type === 'block')
                scan(st.body, loops);
            else if (['while', 'for', 'loop', 'repeat'].indexOf(st.type) >= 0 && st.body) {
                scan([st.body], st.label ? loops.concat([String(st.label).toUpperCase()]) : loops);
            }
            else if (st.type === 'if') {
                if (st.then)
                    scan([st.then], loops);
                if (st.else)
                    scan([st.else], loops);
            }
            else if (st.type === 'case') {
                st.branches.forEach(function (b) { scan(b.body, loops); });
                if (st.else)
                    scan(st.else, loops);
            }
            else if (st.type === 'try') {
                scan(st.body, loops);
                st.handlers.forEach(function (h) { scan(h.body, loops); });
            }
            else if (st.type === 'handler' && st.body)
                scan([st.body], loops);
        });
    }
    scan(ast, []);
    return out;
}
function analyse(sql, opts) {
    opts = opts || {};
    sql = String(sql || '');
    var det = detectDialect(sql);
    var dialect = (opts.dialect && opts.dialect !== 'auto') ? opts.dialect : det.dialect;
    var toks = tokenize(sql);
    var diagnostics = (toks.diagnostics || []).slice();
    var header = findBody(toks, dialect, sql);
    var bodyToks;
    if (header.inner !== undefined) {
        bodyToks = tokenize(header.inner);
        var innerOffset = header.innerOffset || 0;
        bodyToks.forEach(function (t) { t.pos += innerOffset; t.end += innerOffset; });
        (bodyToks.diagnostics || []).forEach(function (d) {
            var shifted = { severity: d.severity, code: d.code, message: d.message, span: d.span };
            if (d.span)
                shifted.span = { start: d.span.start + innerOffset, end: d.span.end + innerOffset };
            diagnostics.push(shifted);
        });
    }
    else
        bodyToks = toks.slice(header.index < 0 ? 0 : header.index);
    var p = P(bodyToks, dialect);
    var ast = parseBlock(p, []);
    while (ast.length === 1 && ast[0].type === 'block' && !ast[0].atomic)
        ast = ast[0].body;
    diagnostics = diagnostics.concat(p.diagnostics || []);
    var remaining = bodyToks.slice(p.i).filter(function (t) { return t.v !== ';'; });
    if (remaining.length) {
        if (['END', 'ELSE', 'ELSEIF', 'ELSIF', 'WHEN', 'EXCEPTION', 'THEN', 'UNTIL'].
            indexOf(remaining[0].u) >= 0) {
            diagnostics.push({ severity: 'warning', code: 'unexpected_end',
                message: 'Block-terminating keyword "' + remaining[0].u + '" appears without a matching opener. The diagram may be incomplete.',
                span: { start: remaining[0].pos, end: remaining[0].end }, scope: 'region' });
        }
        diagnostics.push({ severity: 'error', code: 'unconsumed_input',
            message: 'Parser stopped before ' + remaining.length + ' token' + (remaining.length === 1 ? ' was' : 's were') +
                ' consumed. The diagram may be incomplete.',
            span: { start: remaining[0].pos, end: remaining[remaining.length - 1].end },
            scope: 'region' });
        ast.push({ type: 'unknown', toks: remaining, reason: 'Parser stopped before this input.' });
    }
    var totalTokens = bodyToks.length, consumedTokens = Math.min(p.i, totalTokens);
    var coverage = totalTokens ? consumedTokens / totalTokens : 1;
    if ((!opts.dialect || opts.dialect === 'auto') && !det.confident) {
        /* Document-scoped findings never fabricate a source span: dialect
           uncertainty is a property of the whole document, not of its first
           character. v1.6.0 dropped the artificial one-character span. */
        diagnostics.push({ severity: 'warning', code: 'dialect_low_confidence',
            message: 'Dialect detection is uncertain; select the dialect manually if the diagram looks wrong.',
            span: null, scope: 'document' });
        if (det.tied)
            diagnostics.push({ severity: 'warning', code: 'dialect_ambiguous',
                message: 'Dialect detection is ambiguous: several dialects scored equally. Select the dialect manually.',
                span: null, scope: 'document' });
    }
    walkAst(ast, function (st) {
        if (st.type === 'dynamic')
            diagnostics.push({ severity: 'warning', code: 'dynamic_sql',
                message: 'Dynamic SQL is opaque and its internal reads, writes, calls, and branches are not resolved.',
                span: spanOfTokens(st.toks), scope: 'region' });
    }, 0);
    unresolvedControlTargets(ast).forEach(function (u) {
        diagnostics.push({ severity: 'warning', code: 'goto_unresolved',
            message: u.kind === 'goto'
                ? 'GOTO target "' + u.label + '" is not declared anywhere in this object; adding an unresolved-label node.'
                : (u.kind === 'break'
                    ? 'Break target "' + u.label + '" is not an enclosing loop label; adding an unresolved-label node.'
                    : 'Continue target "' + u.label + '" is not an enclosing loop label; adding an unresolved-label node.'),
            span: u.span, scope: 'region' });
    });
    /* Recursive CTEs: a resolved self-reference is an informational annotation;
       an approximate one (unresolvable inner reference) is a warning. */
    walkAst(ast, function (st) {
        if (!('toks' in st) || !st.toks)
            return;
        var rsplit = splitCTEs(st.toks);
        rsplit.ctes.forEach(function (c) {
            var cinfo = refsIn(c.body);
            var selfRef = cinfo.refs.some(function (r) {
                return r.toUpperCase() === c.name.toUpperCase();
            });
            if (!selfRef)
                return;
            /* An unresolved/opaque source inside the recursion cycle (e.g. a tabular
               function or dynamic construct) makes the recursion approximate. Plain
               table references resolve normally. */
            var approx = (cinfo.structuredRefs || []).some(function (s) {
                return s.resolution === 'opaque';
            });
            if (approx)
                diagnostics.push({ severity: 'warning', code: 'cte_recursion_approx',
                    message: 'Recursive CTE "' + c.name + '" contains an opaque source reference; recursion may be approximate.',
                    span: spanOfTokens(c.body), scope: 'region' });
            else
                diagnostics.push({ severity: 'info', code: 'cte_recursive',
                    message: 'Recursive CTE "' + c.name + '" resolved.', span: spanOfTokens(c.body),
                    scope: 'region' });
        });
    }, 0);
    /* v1.6.0: every approximate resolution carries a region-scoped, span-attached
       diagnostic. Opaque table expressions (UNNEST, XMLTABLE, JSON_TABLE,
       GENERATE_SERIES, …) and partially resolved APPLY sources are called out
       explicitly so a reviewer knows the statement is estimated, not verified. */
    walkAst(ast, function (st) {
        if (st.type !== 'stmt' || !st.toks || !st.toks.length)
            return;
        var info = refsIn(st.toks);
        (info.structuredRefs || []).forEach(function (r) {
            if (r.resolution === 'opaque')
                diagnostics.push({ severity: 'warning', code: 'source_opaque',
                    message: 'Opaque table expression "' + r.name + '" cannot be resolved statically; its internal sources and reads are approximate.',
                    span: r.span, scope: 'region' });
            else if (r.resolution === 'heuristic' && r.apply)
                diagnostics.push({ severity: 'warning', code: 'apply_heuristic',
                    message: 'APPLY target "' + r.name + '" resolves only heuristically; its exact read/write set is approximate.',
                    span: r.span, scope: 'region' });
        });
    }, 0);
    /* v1.9.0 — catalogue resolution. Document-scoped catalogue parse diagnostics
       surface alongside the object analysis, and every reference that the
       catalogue proves (or fails to prove) is called out so a reviewer knows the
       identity is verified rather than estimated. */
    if (opts.catalogueDiagnostics)
        opts.catalogueDiagnostics.forEach(function (d) { diagnostics.push(d); });
    /* v1.12.0 — report import. Report- and dataset-parsing diagnostics from a
       parsed SSRS/RDL definition surface alongside the object analysis with their
       correct region/document scope (report parse failures are document-scoped
       and carry no fabricated span; an unresolved dataset is region-scoped at its
       element span). */
    if (opts.reports)
        opts.reports.diagnostics.forEach(function (d) { diagnostics.push(d); });
    if (opts.catalogue) {
        walkAst(ast, function (st) {
            if (st.type !== 'stmt' || !st.toks || !st.toks.length)
                return;
            var cinfo = refsIn(st.toks);
            (cinfo.structuredRefs || []).forEach(function (r) {
                var rr = resolveCatalogue(opts.catalogue, r.name);
                if (rr.resolution === 'conflict') {
                    diagnostics.push({ severity: 'warning', code: 'catalogue_conflict',
                        message: 'Reference "' + r.name + '" matches conflicting catalogue entries; its identity is unresolved.',
                        span: r.span, scope: 'region' });
                }
                else if (rr.resolution === 'external') {
                    var near = suffixCatalogueMatches(opts.catalogue, r.name);
                    if (near.length)
                        diagnostics.push({ severity: 'warning', code: 'catalogue_partial',
                            message: 'Reference "' + r.name + '" is not proven by the catalogue (candidate' +
                                (near.length > 1 ? 's' : '') + ' "' + near.join('", "') + '" not exact); staying external.',
                            span: r.span, scope: 'region' });
                }
            });
        }, 0);
    }
    if (dialect === 'plpgsql')
        addPgTransactionDiagnostics(ast, header, diagnostics, false);
    diagnostics.forEach(function (d) {
        if (!d.scope)
            d.scope = 'region';
    });
    var gopts = { detail: opts.detail, group: opts.group, dialect: dialect, sources: opts.sources,
        fanIn: opts.fanIn, number: opts.number, diagnostics: diagnostics,
        catalogue: opts.catalogue };
    var graph = buildGraph(ast, header, gopts);
    var mode = opts.mode || 'auto';
    var flat = graph.stats.branch + graph.stats.loop + graph.stats.cat === 0;
    var single = ast.length === 1 && ast[0].type === 'stmt';
    var q = null;
    if (mode === 'query') {
        q = buildObjectQueryGraph(ast, header, gopts);
    }
    else if (single && mode === 'auto' && flat) {
        q = buildQueryGraph(ast[0].toks, header, gopts);
        if (q.empty || q.nodes.length < 2)
            q = null;
    }
    var selected = q || graph, selectedMode = q ? 'query' : 'flow';
    var dialectConfidence = (opts.dialect && opts.dialect !== 'auto') ? 1 : Math.min(1, (det.score || 0) / 7);
    var conf = analyseConfidence(ast, diagnostics, dialectConfidence, coverage);
    var confidence = conf.confidence, confidenceFormulaVersion = conf.version, confidenceSignals = conf.signals;
    /* Token attribution: every body token is resolved, deliberately ignored, or opaque/unresolved. */
    var attribution = { total: totalTokens, resolved: 0, ignored: 0,
        unresolved: 0, opaque: 0, ignoredCategories: {} };
    var attributed = new Array(totalTokens).fill(false);
    function markAttributed(toks) {
        if (!toks || !toks.length)
            return;
        for (var ai = 0; ai < totalTokens; ai++) {
            if (attributed[ai])
                continue;
            for (var ti = 0; ti < toks.length; ti++)
                if (toks[ti] === bodyToks[ai]) {
                    attributed[ai] = true;
                    break;
                }
        }
    }
    walkAst(ast, function (st) {
        if ('toks' in st && st.toks && st.toks.length) {
            markAttributed(st.toks);
            if (st.type === 'dynamic' || st.type === 'unknown')
                attribution.opaque += st.toks.length;
            else
                attribution.resolved += st.toks.length;
        }
        if (st.type === 'if' && st.cond && st.cond.length) {
            markAttributed(st.cond);
            attribution.resolved += st.cond.length;
        }
        if ((st.type === 'while' || st.type === 'repeat') && st.cond && st.cond.length) {
            markAttributed(st.cond);
            attribution.resolved += st.cond.length;
        }
        if (st.type === 'for' && st.head && st.head.length) {
            markAttributed(st.head);
            attribution.resolved += st.head.length;
        }
        if (st.type === 'case' && st.sel && st.sel.length) {
            markAttributed(st.sel);
            attribution.resolved += st.sel.length;
        }
    }, 0);
    /* Semicolons and block keywords are deliberately ignored syntax. */
    for (var bi = 0; bi < totalTokens; bi++) {
        if (attributed[bi])
            continue;
        var bt = bodyToks[bi];
        if (!bt)
            continue;
        if (bt.v === ';') {
            attribution.ignored++;
            attribution.ignoredCategories['semicolon'] = (attribution.ignoredCategories['semicolon'] || 0) + 1;
        }
        else if (['BEGIN', 'END', 'THEN', 'ELSE', 'ELSEIF', 'ELSIF', 'DO', 'LOOP', 'WHEN', 'EXCEPTION',
            'UNTIL', 'TRY', 'CATCH', 'ATOMIC', 'NOT'].indexOf(bt.u) >= 0) {
            attribution.ignored++;
            attribution.ignoredCategories['block_keyword'] = (attribution.ignoredCategories['block_keyword'] || 0) + 1;
        }
        else {
            attribution.unresolved++;
        }
    }
    /* Construct coverage: branches, loops, handlers, CTEs, source refs. */
    var constructCoverage = { constructs: 0, resolved: 0, opaque: 0, byKind: {} };
    function trackC(kind, resolved, opaque) {
        var c = constructCoverage.byKind[kind] = constructCoverage.byKind[kind] ||
            { detected: 0, resolved: 0, opaque: 0 };
        c.detected++;
        if (opaque)
            c.opaque++;
        else if (resolved)
            c.resolved++;
        constructCoverage.constructs++;
        if (opaque)
            constructCoverage.opaque++;
        else if (resolved)
            constructCoverage.resolved++;
    }
    walkAst(ast, function (st) {
        if (st.type === 'if' || st.type === 'case')
            trackC('branch', true);
        else if (['while', 'for', 'loop', 'repeat'].indexOf(st.type) >= 0)
            trackC('loop', true);
        else if (st.type === 'try')
            trackC('handler', true);
        else if (st.type === 'handler')
            trackC('handler', true);
        else if (st.type === 'dynamic')
            trackC('dynamic', false, true);
        else if (st.type === 'unknown')
            trackC('unresolved', false, true);
    }, 0);
    walkAst(ast, function (st) {
        if ('toks' in st && st.toks) {
            var split = splitCTEs(st.toks);
            split.ctes.forEach(function (c) { trackC('cte', true); });
            var info = refsIn(st.toks);
            info.refs.forEach(function () { trackC('source_ref', true); });
        }
    }, 0);
    /* Temp-table producer→consumer data edges resolved in the flow graph. */
    var tempFlowEdges = (graph.stats && graph.stats.dataflow) || 0;
    for (var tfi = 0; tfi < tempFlowEdges; tfi++)
        trackC('temp_flow', true);
    /* v1.10.0 — column lineage foundations. Every query-bearing SELECT statement
       is analysed at column level: scopes and bindings plus explicit ambiguous
       and opaque column references, surfaced as region-scoped diagnostics.
       Unsupported or unresolved references never invent a binding. */
    var columnLineages = [];
    walkAst(ast, function (st) {
        if (st.type !== 'stmt' || !st.toks || !st.toks.length)
            return;
        var csplit = splitCTEs(st.toks);
        var cwork = csplit.ctes.length || csplit.finalStart > 0
            ? st.toks.slice(csplit.finalStart) : st.toks;
        var chead = cwork[0] ? cwork[0].u : '';
        if (chead !== 'SELECT')
            return;
        var cl = analyseColumns(st.toks, { catalogue: opts.catalogue, dialect: dialect });
        if (!cl)
            return;
        columnLineages.push(cl);
        cl.diagnostics.forEach(function (d) { diagnostics.push(d); });
    }, 0);
    /* v1.11.0 — column lineage pipelines. Cross-statement column flow through
       temp tables, transformations, views, CTEs, and catalogue-resolved object
       boundaries. Ambiguous reaching definitions and unresolvable transformations
       stay opaque with region-scoped `column_flow_opaque` diagnostics; the export
       graph is a plain Graph on its own documented column layout class. */
    var columnFlow = null;
    var columnFlowGraph = null;
    try {
        columnFlow = analyseColumnFlow(ast, {
            catalogue: opts.catalogue, dialect: dialect, sql: sql,
            define: opts.define,
            viewName: header.name, viewKind: header.kind,
            viewBodyTokens: (header.kind === 'VIEW') ? bodyToks : null
        });
    }
    catch (err) {
        /* Column flow is best-effort metadata, so a failure must not break the
           analysis. It must not vanish silently either: the reader has to know the
           column view is missing rather than empty. Same shape as the report
           pipeline's `report_dataset_analysis_error`. */
        columnFlow = null;
        diagnostics.push({ severity: 'warning', code: 'column_flow_analysis_error',
            message: 'Column-flow analysis failed and was omitted: ' +
                (err instanceof Error ? err.message : String(err)),
            span: null, scope: 'document' });
    }
    if (columnFlow) {
        columnFlow.diagnostics.forEach(function (d) { diagnostics.push(d); });
        /* column-resolution constructs feed the same construct-coverage surface */
        var cfo = columnFlow.stats.objects, cfoR = columnFlow.stats.objectsResolved, cfoO = columnFlow.stats.objectsOpaque;
        var cfe = columnFlow.stats.edges, cfeR = columnFlow.stats.edgesResolved, cfeO = columnFlow.stats.edgesOpaque;
        var cTotal = cfo + cfe;
        if (cTotal > 0) {
            var cc = constructCoverage.byKind['column_flow'] = constructCoverage.byKind['column_flow'] ||
                { detected: 0, resolved: 0, opaque: 0 };
            cc.detected += cTotal;
            cc.resolved += cfoR + cfeR;
            cc.opaque += cfoO + cfeO;
            constructCoverage.constructs += cTotal;
            constructCoverage.resolved += cfoR + cfeR;
            constructCoverage.opaque += cfoO + cfeO;
        }
        if (columnFlow.steps.length || columnFlow.edges.length)
            try {
                columnFlowGraph = buildColumnGraph(columnFlow);
            }
            catch (err) {
                /* The model itself is still valid and still exported as columnFlow;
                   only the rendered column graph is lost. Say so. */
                columnFlowGraph = null;
                diagnostics.push({ severity: 'warning', code: 'column_flow_analysis_error',
                    message: 'Column-flow graph layout failed and was omitted; the column-flow model is still available: ' +
                        (err instanceof Error ? err.message : String(err)),
                    span: null, scope: 'document' });
            }
    }
    return { dialect: dialect, detected: det, confidence: confidence,
        confidenceFormulaVersion: confidenceFormulaVersion,
        confidenceSignals: confidenceSignals,
        dialectConfidence: dialectConfidence, coverage: coverage,
        consumedTokens: consumedTokens, totalTokens: totalTokens,
        diagnostics: diagnostics, header: header, ast: ast, mode: selectedMode,
        graph: selected, stats: selected.stats,
        mermaid: toMermaid(selected, opts.dir || 'TD'),
        attribution: attribution, constructCoverage: constructCoverage,
        columns: columnLineages, columnFlow: columnFlow || undefined,
        columnFlowGraph: columnFlowGraph || undefined,
        /* v1.12.0 — the parsed report definition linked to this analysis and
           its report-scoped diagnostics (already merged into `diagnostics`). */
        reportParse: opts.reports || undefined,
        reportDiagnostics: opts.reports ? (opts.reports.diagnostics || []) : undefined };
}
//# sourceMappingURL=ir.js.map