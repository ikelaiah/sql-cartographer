/* Index qualified producers before binding any reader. Each consumer owns
   its original source coordinates. Only view definitions introduce outputs. */
interface ImpactUnit {
  source: ImpactSource;
  span: SourceSpan;
  statements: Token[][];
  name?: string;
  kind?: 'view' | 'procedure' | 'dataset' | 'report';
  view?: ImpactTable;
  outputs?: Map<number,SourceSpan & {name: string}>;
  invalid?: boolean;
  owner?: ImpactUnit;
  command?: ImpactCommand;
}

function impactQualified(tokens: Token[],start: number): string | null {
  var schema=impactIdentifier(tokens[start]), name=impactIdentifier(tokens[start+2]);
  if(!schema||!name||schema.includes('.')||name.includes('.')||tokens[start+1]?.v!=='.'||
     tokens[start+3]?.v==='.') return null;
  return schema+'.'+name;
}

function impactView(unit: ImpactUnit,statement: Token[]): boolean {
  var select=statement.slice(6);
  if(statement[5]?.u!=='AS'||select[0]?.u!=='SELECT') return false;
  var from=select.findIndex(function(t){return t.u==='FROM';});
  if(from<2) return false;
  var start=/^(ALL|DISTINCT)$/.test(select[1].u)?2:1;
  var names=new Set<string>();
  var columns: {name: string}[]=[];
  var outputs=new Map<number,SourceSpan & {name: string}>();
  for(const item of impactItems(select.slice(start,from))){
    var p=impactProjection(item);
    var name=impactIdentifier(p.output);
    if(!name||!p.output||!p.expr.length||names.has(name.toUpperCase())) return false;
    names.add(name.toUpperCase());
    columns.push({name:name});
    if(p.input) outputs.set(p.input.pos,{name:name,start:p.output.pos,end:p.output.end});
  }
  unit.view={kind:'view',name:unit.name!,schema:unit.name!.split('.')[0],
    columns:columns};
  unit.outputs=outputs;
  unit.statements=[select];
  return true;
}

function* impactUnits(source: ImpactSource,tokens: TokenList,result: ImpactResult): Generator<ImpactUnit> {
  var ddl=source.id===IMPACT_DDL_ID;
  for(const body of impactBatches(tokens)){
    if(!ddl&&/^(CREATE|ALTER)$/.test(body[0].u)&&/^(PROC|PROCEDURE)$/.test(body[1]?.u)){
      var start=body.findIndex(function(t,i){return t.u==='AS'&&/^(BEGIN|SELECT|UPDATE|DELETE|INSERT|EXEC|EXECUTE)$/.test(body[i+1]?.u);});
      var name=impactQualified(body,2);
      var block=body[start+1]?.u==='BEGIN';
      var inner=block?body.slice(start+2,-1):body.slice(start+1);
      var invalid=!name||start<0||!inner.length||block&&body[body.length-1].u!=='END'||
        body.slice(5,start).some(function(t){return /^(EXEC|EXECUTE|WITH)$/.test(t.u);})||
        inner.some(function(t){return /^(BEGIN|END|IF|WHILE|DECLARE|USE|CREATE|ALTER)$/.test(t.u);});
      if(invalid) result.gaps.push({sourceId:source.id,span:impactSpan(body),
        reason:'Only schema-qualified procedures with straight-line statements can be checked.'});
      if(name) yield {source:source,span:impactSpan(body),name:name,kind:'procedure',
        statements:Array.from(impactStatements(inner)),invalid:invalid};
      continue;
    }
    for(const statement of impactStatements(body)){
      var span=impactSpan(statement);
      var unit: ImpactUnit={source:source,span:span,statements:[statement]};
      if(statement[0].u==='CREATE'&&statement[1]?.u==='VIEW'){
        unit.name=impactQualified(statement,2)||undefined;
        unit.kind='view';
        if(!unit.name||!impactView(unit,statement)){
          result.gaps.push({sourceId:source.id,span:span,
            reason:'A view needs an exact schema-qualified name and distinct named projections.'});
          unit.invalid=true;
        }
      } else if(ddl) continue;
      else if(statement.some(function(t){return /^(USE|CREATE|ALTER|BEGIN|DECLARE|IF|WHILE)$/.test(t.u);})){
        result.gaps.push({sourceId:source.id,span:{start:span.start,end:source.text.length},
          reason:'The remaining SQL may change scope or contain an unsupported module.'});
        return;
      }
      yield unit;
    }
  }
}

/* A file-level confirmation covers this report only. A connection string
   or a shared data source cannot establish provider and scope here. */
function* impactDatasets(source: ImpactSource,result: ImpactResult): Generator<ImpactUnit> {
  function gap(reason: string,span?: SourceSpan | null): void {
    result.gaps.push({sourceId:source.id,span:span||{start:0,end:0},reason:reason});
  }
  if(source.reportScope!=='same'){
    gap('Confirm that this report uses the same database as the DDL.');
    return;
  }
  if(/<!DOCTYPE/i.test(source.text)){
    gap('Report documents with a document type declaration are unsupported.');
    return;
  }
  var parsed=parseReport(source.text,false);
  var report=parsed.reports[0];
  if(!report?.xmlSpan||!report.datasets.length){
    gap(parsed.diagnostics[0]?.message||'Missing report or dataset source location.');
    return;
  }
  var owner: ImpactUnit={source:source,span:report.xmlSpan,kind:'report',statements:[],
    name:report.name==='Report'?'Unnamed report':report.name+' report'};
  var names=new Map<string,number>();
  for(const ds of report.datasets) names.set(ds.name,(names.get(ds.name)||0)+1);
  for(const ds of report.datasets){
    var prefix=(ds.name||'Unnamed dataset')+' · ';
    var providers=report.dataSources.filter(function(s){return s.name===ds.dataSourceName;});
    if(!ds.name||names.get(ds.name)!==1) gap(prefix+'Missing or duplicate dataset name.',ds.xmlSpan);
    else if(ds.sharedReference) gap(prefix+'Shared dataset definition unavailable.',ds.xmlSpan);
    else if(!ds.sql) gap(prefix+'Missing command text.',ds.xmlSpan);
    else if(!ds.sqlSpan||!ds.xmlSpan) gap(prefix+'Missing or ambiguous command location.',ds.xmlSpan);
    else if(ds.sql.startsWith('=')||ds.commandType&&ds.commandType.toUpperCase()!=='TEXT'){
      gap(prefix+'Only literal SQL text commands can be checked.',ds.sqlSpan);
    } else if(!ds.dataSourceName||providers.length!==1||providers[0].kind!=='embedded'||
              providers[0].provider?.toUpperCase()!=='SQL'){
      gap(prefix+'The command needs one embedded SQL Server data source.',ds.xmlSpan);
    } else {
      var tokens=tokenize(ds.sql);
      var statements=Array.from(impactStatements(tokens));
      if(tokens.diagnostics?.length||statements.length!==1||statements[0][0].u!=='SELECT'){
        gap(prefix+'Expected a single embedded SELECT.',ds.sqlSpan);
        continue;
      }
      yield {source:source,name:ds.name+' dataset',kind:'dataset',statements:statements,
        span:ds.xmlSpan,owner:owner,command:{name:ds.name,text:ds.sql,xml:ds.sqlSpan}};
    }
  }
}

interface ImpactEdge {
  consumer: ImpactUnit;
  references: ImpactReference[];
}

/* Value paths are narrower than object availability. A filter, an EXEC
   or a different projected column cannot transmit an output mapping. */
function* impactMappings(roots: Map<ImpactUnit,ImpactReference[]>,
                         outgoing: Map<ImpactUnit,ImpactEdge[]>): Generator<number> {
  var queue: {unit: ImpactUnit; column: string; outer?:boolean}[]=[];
  var pending=new Map<ImpactUnit,Map<string,{unit: ImpactUnit; ref: ImpactReference}[]>>();
  function mark(unit: ImpactUnit,ref: ImpactReference): void {
    if(ref.mapped) return;
    ref.mapped=true;
    if(ref.output) queue.push({unit:unit,column:ref.output.name,outer:ref.outer});
  }
  roots.forEach(function(refs,unit){for(const ref of refs) if(ref.output) mark(unit,ref);});
  for(var i=0;i<queue.length;i++){
    if(i%IMPACT_BATCH_SIZE===IMPACT_BATCH_SIZE-1) yield i;
    var item=queue[i];
    var columns=pending.get(item.unit);
    if(!columns){
      columns=new Map();
      for(const edge of outgoing.get(item.unit)||[]){
        for(const ref of edge.references){
          if(!ref.column) continue;
          var uses=columns.get(ref.column)||[];
          uses.push({unit:edge.consumer,ref:ref});
          columns.set(ref.column,uses);
        }
      }
      pending.set(item.unit,columns);
    }
    for(const use of columns.get(item.column)||[]){
      if(item.outer) use.ref.outer=true;
      mark(use.unit,use.ref);
    }
  }
}

/* Breadth-first traversal. An edge through a view or call is exposure,
   never proof that a downstream reader loses its own binding. */
function* impactWalk(result: ImpactResult,roots: Map<ImpactUnit,ImpactReference[]>,
                     outgoing: Map<ImpactUnit,ImpactEdge[]>,drop: boolean): Generator<number> {
  var queue: ImpactUnit[]=[];
  var visited=new Map<ImpactUnit,number>();
  // A newly valid producer with the same named outputs need not break
  // its readers. Propagate risk separately so a longer failing path wins.
  var risk=new Set<ImpactUnit>();
  if(result.rename){
    roots.forEach(function(refs,unit){
      if(refs.some(function(r){return r.change?.verdict!=='Retained'&&r.change?.verdict!=='Newly bound';})) risk.add(unit);
    });
    var count=0;
    for(const unit of risk){
      if(++count%IMPACT_BATCH_SIZE===0) yield count;
      for(const edge of outgoing.get(unit)||[]) risk.add(edge.consumer);
    }
  }
  function visit(unit: ImpactUnit,refs: ImpactReference[],parent?: number): void {
    var index=visited.get(unit);
    if(index===undefined){
      index=result.findings.length;
      visited.set(unit,index);
      var distance=parent===undefined?1:result.findings[parent].distance!+1;
      var shape=refs.every(function(r){return r.role==='Wildcard'||r.role==='Positional insert';});
      result.findings.push({sourceId:unit.source.id,statement:unit.span,name:unit.name,kind:unit.kind,
        references:refs,distance:distance,parents:[],command:unit.command,
        effect:distance>1?result.rename&&!risk.has(unit)?'retained':'exposure':
          result.rename?'comparison':shape?'shape':drop?'lost':'use'});
      queue.push(unit);
    }
    if(parent!==undefined) result.findings[index].parents!.push({index:parent,references:refs});
  }
  roots.forEach(function(refs,unit){visit(unit,refs);});
  for(var i=0;i<queue.length;i++){
    if(i%IMPACT_BATCH_SIZE===IMPACT_BATCH_SIZE-1) yield i;
    var producer=queue[i];
    for(const edge of outgoing.get(producer)||[]) visit(edge.consumer,edge.references,visited.get(producer));
  }
}

function* impactConsumers(sources: ImpactSource[],scope: ImpactScope,
                         drop: boolean,result: ImpactResult,cat?: Catalogue,nullability=false): Generator<number> {
  var {tables,target,column:columnName,dialect,rename}=scope;
  const nullTarget=nullability&&dialect==='tsql'&&columnName&&!drop&&!rename?{table:target,column:columnName}:undefined;
  var units: ImpactUnit[]=[];
  var definitions=new Map<string,ImpactUnit[]>();
  var checked=new Set<number>();
  var count=0;
  for(const source of sources){
    if(source.reportScope){
      if(dialect!=='tsql'){
        result.gaps.push({sourceId:source.id,span:{start:0,end:0},reason:'Embedded SQL Server reports require T-SQL.'});
        continue;
      }
      for(const dataset of impactDatasets(source,result)){
        units.push(dataset);
        if(++count%IMPACT_BATCH_SIZE===0) yield count;
      }
      continue;
    }
    var tokens=impactTokens(source.text,dialect);
    yield count;
    if(typeof tokens==='string'){
      result.gaps.push({sourceId:source.id,span:{start:0,end:source.text.length},reason:tokens});
      continue;
    }
    if(dialect!=='tsql'&&tokens.some(function(t){return /^(GO|EXEC|EXECUTE|PROC|PROCEDURE)$/.test(t.u);})){
      result.gaps.push({sourceId:source.id,span:{start:0,end:source.text.length},
        reason:'This dialect profile does not support procedures, calls or GO batches.'});
      continue;
    }
    var diagnostic=tokens.diagnostics?.[0];
    var before=units.length, gaps=result.gaps.length;
    if(diagnostic){
      result.gaps.push({sourceId:source.id,span:diagnostic.span||{start:0,end:source.text.length},reason:diagnostic.message});
      continue;
    }
    for(const unit of impactUnits(source,tokens,result)){
      if(++count%IMPACT_BATCH_SIZE===0) yield count;
      if(!unit.invalid&&dialect!=='tsql'){
        var issue=impactDialectIssue(unit.statements[0],dialect);
        if(issue){
          unit.invalid=true;
          result.gaps.push({sourceId:source.id,span:unit.span,reason:issue});
        }
      }
      units.push(unit);
      if(unit.name){
        var key=unit.name.toUpperCase();
        var group=definitions.get(key)||[];
        group.push(unit);
        definitions.set(key,group);
      }
    }
    if(before===units.length&&gaps===result.gaps.length&&source.id!==IMPACT_DDL_ID){
      result.gaps.push({sourceId:source.id,span:{start:0,end:source.text.length},reason:'No statement found.'});
    }
  }
  var producers=new Map<ImpactTable,ImpactUnit>();
  if(rename&&columnName===null&&definitions.has(rename.after.toUpperCase())){
    result.blocked='The proposed table name conflicts with a supplied definition.';
    return;
  }
  var routines=new Map<string,ImpactUnit>();
  var declared=new Map(Array.from(tables.keys(),function(n): [string,string]{return [n.toUpperCase(),n];}));
  definitions.forEach(function(group,key){
    if(group.length>1||declared.has(key)){
      // A table and a module cannot both own the same schema name.
      if(declared.has(key)) tables.delete(declared.get(key)!);
      for(const unit of group){
        unit.invalid=true;
        result.gaps.push({sourceId:unit.source.id,span:unit.span,reason:'Conflicting definitions of '+unit.name+'.'});
      }
      return;
    }
    var unit=group[0];
    if(unit.invalid) return;
    if(unit.view){
      tables.set(unit.name!,unit.view);
      producers.set(unit.view,unit);
    } else routines.set(unit.name!,unit);
  });
  var proposed=rename?new Map(tables):tables;
  if(rename){
    if(!tables.has(target.name)){
      result.blocked='Resolve competing definitions of the target before a rename.';
      return;
    }
    proposed.delete(target.name);
    proposed.set(rename.replacement.name,rename.replacement);
  }
  var roots=new Map<ImpactUnit,ImpactReference[]>();
  var outgoing=new Map<ImpactUnit,ImpactEdge[]>();
  // Stable producer order chooses the same shortest path through a diamond.
  units.sort(function(a,b){
    var x=a.name||a.source.name, y=b.name||b.source.name;
    return x<y?-1:x>y?1:a.span.start-b.span.start||a.source.id-b.source.id;
  });
  for(const unit of units){
    if(unit.invalid) continue;
    var links=new Map<ImpactUnit,ImpactReference[]>();
    var direct: ImpactReference[]=[];
    var id=unit.source.id;
    if(unit.owner) outgoing.set(unit,[{consumer:unit.owner,
      references:[{...unit.span,role:'Contains dataset'}]}]);
    for(const statement of unit.statements){
      if(++count%IMPACT_BATCH_SIZE===0) yield count;
      if(/^(EXEC|EXECUTE)$/.test(statement[0].u)){
        var call=impactQualified(statement,1);
        var routine=call&&routines.get(call);
        if(!routine||statement.some(function(t){return /^(EXEC|EXECUTE|SELECT|INSERT|UPDATE|DELETE)$/.test(t.u)&&t!==statement[0];})){
          result.gaps.push({sourceId:id,span:impactSpan(statement),reason:'Dynamic or unresolved procedure call. No target assumed.'});
        } else {
          var calls=links.get(routine)||[];
          calls.push({...impactSpan(statement.slice(1,4)),role:'Call'});
          links.set(routine,calls);
          checked.add(id);
        }
        continue;
      }
      var analysis=rename?impactRebind(statement,scope,proposed,cat):bindImpactStatement(statement,tables,cat,nullTarget);
      if(typeof analysis==='string'){
        result.gaps.push({sourceId:id,command:unit.command,span:impactSpan(statement),reason:analysis});
        continue;
      }
      for(const gap of analysis.gaps) result.gaps.push({sourceId:id,command:unit.command,...gap});
      if(!analysis.gaps.length) checked.add(id);
      for(const use of analysis.uses){
        var producer=producers.get(use.table);
        var refs=direct;
        if(producer&&!use.change){
          refs=links.get(producer)||[];
          links.set(producer,refs);
        } else if(!use.change){
          if(rename||use.table!==target) continue;
          if(columnName!==null&&use.column!==columnName&&use.role!=='Wildcard'&&use.role!=='Positional insert') continue;
        }
        var prev=refs[refs.length-1];
        if(prev&&prev.start===use.start&&prev.end===use.end) continue;
        refs.push({start:use.start,end:use.end,role:use.role,column:use.column,change:use.change,
          evidence:use.evidence,output:unit.outputs?.get(use.start),nullUse:use.nullUse,outer:use.outer});
      }
    }
    if(direct.length) roots.set(unit,direct);
    links.forEach(function(references,parent){
      var edges=outgoing.get(parent)||[];
      edges.push({consumer:unit,references:references});
      outgoing.set(parent,edges);
    });
  }
  yield* impactMappings(roots,outgoing);
  yield* impactWalk(result,roots,outgoing,drop);
  var incomplete=new Set(result.gaps.map(function(g){return g.sourceId;}));
  for(const source of sources){
    if(source.id!==IMPACT_DDL_ID) result.coverage.push({sourceId:source.id,
      status:!incomplete.has(source.id)?'Checked':checked.has(source.id)?'Partial':'Unresolved'});
  }
}
