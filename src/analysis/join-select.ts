/* A pasted query must stand on its own. No path search or SQL regeneration
   can substitute for checking the written sources, predicate and query tail. */
interface JoinReference {
  qualifier:string;
  name:string;
  span:SourceSpan;
}
interface JoinSource {
  name:string;
  alias:string;
  span:SourceSpan;
}
type JoinFilterTest={operator:'IS NULL'|'IS NOT NULL'}|{operator:string;value:number};
interface JoinFilter {
  placement:'ON'|'WHERE';
  ref:JoinReference;
  test:JoinFilterTest;
  span:SourceSpan;
}
interface JoinCount {
  argument:JoinReference|null;
  alias:string;
  span:SourceSpan;
}
interface JoinSelect {
  parent:JoinSource;
  child:JoinSource;
  projections:JoinReference[];
  kind:'left'|'inner';
  join:SourceSpan;
  on:SourceSpan;
  a:JoinReference;
  b:JoinReference;
  filter?:JoinFilter;
  group?:{key:JoinReference;span:SourceSpan;counts:JoinCount[]};
}

const JOIN_INT_MIN=-2147483648, JOIN_INT_MAX=2147483647;

function readJoinSelect(sql:string):JoinSelect|{message:string;span?:SourceSpan} {
  const tokens=tokenize(sql);
  const diagnostic=tokens.diagnostics?.[0];
  if(diagnostic) return {message:diagnostic.message,span:diagnostic.span||undefined};
  let i=0;
  function stop(message:string){
    const t=tokens[i]||tokens[i-1];
    return {message:message,span:t?impactSpan([t]):undefined};
  }
  function take(word:string):boolean {
    if(tokens[i]?.u!==word) return false;
    i++;
    return true;
  }
  function name():string|null {
    const value=comparisonName(tokens[i],'tsql');
    if(value) i++;
    return value;
  }
  function pair():JoinReference|null {
    const start=i,qualifier=name();
    if(!qualifier||!take('.')) return null;
    const column=name();
    if(!column) return null;
    return {qualifier:qualifier,name:column,span:impactSpan(tokens.slice(start,i))};
  }
  function source():JoinSource|null {
    const start=i,table=pair();
    if(!table) return null;
    take('AS');
    const alias=name();
    return alias?{name:table.qualifier+'.'+table.name,alias:alias,span:impactSpan(tokens.slice(start,i))}:null;
  }
  if(!take('SELECT')) return stop('Start with one T-SQL SELECT.');
  const projections:JoinReference[]=[];
  const counts:JoinCount[]=[];
  do{
    if(tokens[i]?.u==='COUNT'&&tokens[i+1]?.v==='('){
      const start=i;
      i+=2;
      const star=take('*'),argument=star?null:pair();
      if(!star&&!argument) return stop('Use COUNT(*) or COUNT of one child column.');
      if(!take(')')) return stop('Only a single child column or * can appear inside COUNT.');
      const span=impactSpan(tokens.slice(start,i));
      let alias='';
      if(take('AS')||(tokens[i]?.type==='word'&&tokens[i].u!=='FROM')){
        const label=name();
        if(!label) return stop('Use a plain name for the COUNT label.');
        alias=label;
      }
      if(counts.some(c=>!!c.argument===!!argument)){
        return {message:'Use at most one COUNT(*) and one COUNT of a child column.',span};
      }
      counts.push({argument,alias,span});
      continue;
    }
    const ref=pair();
    if(!ref) return stop('Select explicit alias.column references without expressions or wildcards.');
    projections.push(ref);
  }while(take(','));
  if(!take('FROM')) return stop('Expected FROM after the selected columns.');
  const parent=source();
  if(!parent) return stop('Use a schema-qualified parent and an alias, such as dbo.Student AS s.');
  const joinStart=i,kind=take('LEFT')?'left':'inner';
  if(kind==='left') take('OUTER');
  else take('INNER');
  if(!take('JOIN')) return stop('Use one INNER JOIN or LEFT JOIN.');
  const child=source();
  if(!child) return stop('Use a schema-qualified child and an alias, such as dbo.Guardian AS g.');
  // Read each complete term before deciding which one binds the FK. The
  // equality may be on either side of AND, but it must occur inside ON.
  let equality:{a:JoinReference;b:JoinReference;on:SourceSpan}|undefined;
  let filter:JoinFilter|undefined;
  const joinEnd=i;
  if(tokens[i]?.u!=='ON') return stop('Expected ON and one column equality.');
  do{
    const start=i,placement=tokens[i].u==='WHERE'?'WHERE':'ON';
    if(filter&&(placement==='WHERE'||equality)) return stop('Only one child condition is supported, in ON or WHERE.');
    i++;
    const ref=pair();
    if(!ref) return stop('Use an alias-qualified column without functions or nested expressions.');
    let test:JoinFilterTest;
    if(take('IS')){
      const negate=take('NOT');
      if(!take('NULL')) return stop('Use IS NULL or IS NOT NULL.');
      test={operator:negate?'IS NOT NULL':'IS NULL'};
    }else{
      const operator=tokens[i]?.v;
      if(!['=','<>','!=','<','<=','>','>='].includes(operator)) return stop('Use an integer comparison or a NULL test.');
      i++;
      if(operator==='='&&tokens[i]?.type==='word'){
        if(placement!=='ON'||equality) return stop('Only the ON key equality can compare two columns.');
        const b=pair();
        if(!b) return stop('Expected alias.column after the equality.');
        equality={a:ref,b,on:impactSpan(tokens.slice(start,i))};
        continue;
      }
      const negative=take('-');
      if(!negative) take('+');
      const literal=tokens[i];
      if(literal?.type!=='num'||!/^\d+$/.test(literal.v)) return stop('Compare the child column with a whole number.');
      const value=Number(literal.v)*(negative?-1:1);
      if(value<JOIN_INT_MIN||value>JOIN_INT_MAX) return stop('Use an integer in the T-SQL INT range.');
      i++;
      test={operator,value};
    }
    if(filter) return stop('Use one ON key equality and at most one child condition.');
    filter={placement,ref,test,span:impactSpan(tokens.slice(start,i))};
  }while(tokens[i]?.u==='AND'||tokens[i]?.u==='WHERE');
  if(!equality) return stop('The ON clause needs one equality between the parent and child columns.');
  let group:JoinSelect['group'];
  if(counts.length){
    const start=i;
    if(!take('GROUP')||!take('BY')) return stop('COUNT requires GROUP BY on the projected parent key.');
    const key=pair();
    if(!key) return stop('Group by the alias-qualified parent key.');
    group={key,span:impactSpan(tokens.slice(start,i)),counts};
  }
  take(';');
  if(i!==tokens.length) return stop('Unsupported clause or extra input. Review stops at '+tokens[i].v.slice(0,40)+'.');
  return {parent,child,kind,projections,...equality,filter,group,join:impactSpan(tokens.slice(joinStart,joinEnd))};
}

// Compare the set of real child rows with the separate NULL-filled row.
// Only a decimal INT literal is accepted, so the endpoints are exact.
function joinFilterRange(test:JoinFilterTest,nonNull:boolean):JoinFilterBounds['real'] {
  if(!('value' in test)){
    if(!nonNull) return test.operator==='IS NULL'?'single-value':'some';
    return test.operator==='IS NULL'?'none':'all';
  }
  if(test.operator==='=') return 'single-value';
  if(test.operator==='!='||test.operator==='<>') return 'some';
  const below=test.operator.startsWith('<');
  const distance=below?test.value-JOIN_INT_MIN:JOIN_INT_MAX-test.value;
  const count=distance+(test.operator.endsWith('=')?1:0);
  if(count===0) return 'none';
  if(count===1) return 'single-value';
  return count===JOIN_INT_MAX-JOIN_INT_MIN+1?'all':'some';
}

/** Check the complete pasted statement against the current immutable ERD
    snapshot. All evidence addresses the original SQL or DDL, never a plan. */
function reviewPastedJoin(schema:SchemaResult,sql:string,expectation:RowExpectation):JoinReview & {bounds?:DirectJoinBounds} {
  function stop(state:'unresolved'|'unsupported',message:string,span?:SourceSpan,source:'SQL'|'DDL'='SQL'):JoinReview {
    return {state,message,expectation,findings:[],evidence:span?[{source,span,label:'Inspect '+source}]:[]};
  }
  const query=readJoinSelect(sql);
  if('message' in query) return stop('unsupported',query.message,query.span);
  const {parent,child,projections,a,b,kind,on,join}=query;
  if(parent.alias.toUpperCase()===child.alias.toUpperCase()){
    return stop('unresolved','Give the two tables distinct aliases.',child.span);
  }
  if(parent.name.toUpperCase()===child.name.toUpperCase()){
    return stop('unsupported','Self joins are outside this check.',child.span);
  }

  // Diagram IDs can fold case or resolve a last-name match. The snapshot
  // reader preserves the declared spelling and validates original key pairs.
  const job=comparisonSnapshot({text:schema.text,complete:true,dialect:'tsql'});
  let step=job.next();
  while(!step.done) step=job.next();
  const snapshot=step.value;
  if(snapshot.blocked) return stop('unresolved','Check the DDL. '+snapshot.blocked);
  function bind(source:JoinSource){
    const table=snapshot.tables.get(source.name.toUpperCase());
    if(!table||table.name!==source.name||table.kind!=='table'||table.issue) return;
    const entity=schema.entities.find(e=>!e.unresolved&&e.kind==='table'&&e.span.start===table.span.start);
    if(entity) return {table,entity};
  }
  const left=bind(parent),right=bind(child);
  if(!left||!right){
    const missing=left?child:parent;
    return stop('unresolved','Check the exact schema, spelling and declaration of '+missing.name+'.',missing.span);
  }
  for(const ref of [...projections,a,b]){
    const table=ref.qualifier===parent.alias?left.table:ref.qualifier===child.alias?right.table:null;
    if(!table||table.columns.get(ref.name.toUpperCase())?.name!==ref.name){
      return stop('unresolved','Cannot bind '+ref.qualifier+'.'+ref.name+' to one declared column.',ref.span);
    }
  }
  const pk=left.table.keys.find(k=>k.kind==='Primary key');
  if(!pk||pk.issue) return stop('unresolved','Declare one primary key on '+parent.name+'.',left.table.span,'DDL');
  if(pk.columns.length!==1) return stop('unsupported','Composite keys are outside this check.',pk.span,'DDL');
  const base=pk.columns[0],key=parent.name+'.'+base;
  const projected=projections.find(p=>p.qualifier===parent.alias&&p.name===base);
  if(!projected) return stop('unresolved','Select '+parent.alias+'.'+base+' to identify the result key.',pk.span,'DDL');
  if(query.group){
    const {key:groupKey,span}=query.group;
    if(groupKey.qualifier!==parent.alias||groupKey.name!==base){
      return stop('unsupported','Group only by the selected parent primary key.',span);
    }
    const extra=projections.find(ref=>ref!==projected);
    if(extra) return stop('unsupported','Select only the grouped parent key and the supported counts.',extra.span);
  }
  const [p,c]=a.qualifier===parent.alias?[a,b]:[b,a];
  if(p.qualifier!==parent.alias||p.name!==base||c.qualifier!==child.alias){
    return stop('unsupported','The equality must join the projected parent key to its child.',on);
  }
  const fk=c.name;
  const pair=right.table.keys.find(k=>k.kind==='Foreign key'&&!k.issue&&k.target===parent.name&&
    k.columns.length===1&&k.columns[0]===fk&&k.remote?.[0]===base);
  const exact=schema.relationships.some(r=>r.resolution==='exact'&&r.fromId===left.entity.id&&r.toId===right.entity.id&&
    r.fromColumns.length===1&&r.fromColumns[0]===base&&r.toColumns[0]===fk);
  if(!pair||!exact) return stop('unresolved','No exact declared foreign key matches this ON equality. Check both columns and the qualified target.',on);
  for(const [side,column] of [[left,base],[right,fk]] as const){
    const declared=side.table.columns.get(column.toUpperCase())!;
    const field=side.entity.columns.find(col=>col.name===column);
    if(!field||!reviewableInteger(field)||declared.issue||declared.facts.Nullability?.value!=='NOT NULL'||
       !/^(INT|INTEGER)$/.test(declared.facts.Type?.value||'')){
      return stop('unsupported','Both join columns must explicitly declare INT or INTEGER and NOT NULL.',declared.declaration,'DDL');
    }
  }
  const unique=right.table.keys.find(k=>!k.issue&&(k.kind==='Primary key'||k.kind==='Unique constraint'||k.unique)&&
    k.columns.length===1&&k.columns[0]===fk);
  const limit=right.entity.reviewLimit||left.entity.reviewLimit||right.table.keys.find(k=>k.issue)?.span;
  const evidence:JoinReview['evidence']=[
    {source:'SQL',label:'Projected key',span:projected.span},
    {source:'SQL',label:'Join',span:join},
    {source:'SQL',label:'ON equality',span:on},
    {source:'DDL',label:'Parent key',span:pk.span},
    {source:'DDL',label:'Foreign key',span:pair.span},
    {source:'DDL',label:limit?'Key limitation':unique?'Child key':'Child declaration',span:limit||unique?.span||right.table.span}
  ];
  const bounds:DirectJoinBounds={parent:parent.name,child:child.name,key,fk,joinType:kind,unique:!!unique,limited:!!limit};
  const childTable=right.table;
  function childColumn(ref:JoinReference,purpose:'Filter'|'COUNT'){
    if(ref.qualifier===parent.alias) return stop('unsupported',purpose+' requires a child column.',ref.span);
    const column=childTable.columns.get(ref.name.toUpperCase());
    if(ref.qualifier!==child.alias||column?.name!==ref.name){
      return stop('unresolved','Check the child alias and column spelling for '+purpose+'.',ref.span);
    }
    const primary=childTable.keys.find(k=>!k.issue&&k.kind==='Primary key'&&k.columns.includes(ref.name));
    const nullability=column.facts.Nullability?.value;
    const nonNull=nullability==='NOT NULL'||!!primary;
    if(column.issue||column.facts.Generated||(!nullability&&!primary)||(primary&&nullability==='NULL')){
      return stop('unresolved',purpose+' needs a known column type and nullability. Check its declaration.',column.declaration,'DDL');
    }
    evidence.push({source:'DDL',label:purpose+' column',span:column.declaration});
    if(primary&&!nullability) evidence.push({source:'DDL',label:purpose+' primary key',span:primary.span});
    return {column,nonNull};
  }
  if(query.filter){
    const {ref,test,placement,span}=query.filter;
    evidence.push({source:'SQL',label:placement+' filter',span});
    const bound=childColumn(ref,'Filter');
    if('findings' in bound) return bound;
    const {column,nonNull}=bound;
    if('value' in test&&(!nonNull||!/^(INT|INTEGER)$/.test(column.facts.Type?.value||''))){
      return stop('unsupported','Integer comparisons require a non-null INT or INTEGER child column.',column.declaration,'DDL');
    }
    // A fixed value can complete a unique (FK, flag) pair or fix an
    // independent child key. Exclude filtered indexes and other opaque keys.
    const real=joinFilterRange(test,nonNull);
    const fixedKey=real==='single-value'&&!unique&&right.table.keys.find(k=>!k.issue&&
      (k.kind==='Primary key'||k.kind==='Unique constraint'||k.unique)&&k.columns.includes(ref.name)&&
      k.columns.every(name=>name===fk||name===ref.name));
    if(fixedKey) evidence.push({source:'DDL',label:'Qualifying key',span:fixedKey.span});
    const condition=ref.qualifier+'.'+ref.name+' '+test.operator+('value' in test?' '+test.value:'');
    bounds.filter={placement,column:child.name+'.'+ref.name,condition,real,
      acceptsNull:test.operator==='IS NULL',fixesKey:!!fixedKey};
  }
  if(query.group){
    evidence.push({source:'SQL',label:'Group key',span:query.group.span});
    bounds.counts=[];
    for(const {argument,alias,span} of query.group.counts){
      const expression='COUNT('+(argument?argument.qualifier+'.'+argument.name:'*')+')';
      const title=alias?alias+' · '+expression:expression;
      evidence.push({source:'SQL',label:expression,span});
      if(!argument){
        bounds.counts.push({title,kind:'rows'});
        continue;
      }
      const bound=childColumn(argument,'COUNT');
      if('findings' in bound) return bound;
      if(bound.column.facts.Type?.value==='TEXT'){
        return stop('unsupported','T-SQL COUNT does not accept a TEXT argument.',bound.column.declaration,'DDL');
      }
      // A predicate on this same column narrows the values on real
      // surviving matches. Outer padding is handled independently.
      const tested=query.filter?.ref.name===argument.name;
      const kind=tested&&bounds.filter?.acceptsNull?'null':bound.nonNull||tested?'non-null':'nullable';
      bounds.counts.push({title,kind});
    }
  }
  return {key,joinType:kind,expectation,evidence,bounds,findings:directJoinFindings(bounds,expectation)};
}
