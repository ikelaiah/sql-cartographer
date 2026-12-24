/* Comparison reads original declarations independently of diagram edges.
   An index is never a UNIQUE constraint, even when it can back a reference. */
type DeclaredKeyKind='Primary key'|'Unique constraint'|'Foreign key'|'Index';
interface DeclaredKey {
  kind:DeclaredKeyKind;
  origin:'inline'|'table'|'index';
  span:SourceSpan;
  name?:string;
  columns:string[];
  directions:string[];
  unique?:boolean;
  target?:string;
  remote?:string[];
  implicit?:boolean;
  onDelete?:string;
  onUpdate?:string;
  deferral?:string;
  issue?:string;
}

function keyTuple(tokens:Token[],start:number,dialect:ImpactDialect,directed=false){
  if(tokens[start]?.v!=='(') return null;
  var columns:string[]=[],directions:string[]=[];
  var i=start+1;
  while(i<tokens.length){
    var name=comparisonName(tokens[i++],dialect);
    if(!name||columns.includes(name)) return null;
    columns.push(name);
    if(directed){
      directions.push(/^(ASC|DESC)$/.test(tokens[i]?.u)?tokens[i++].u:'ASC');
    }
    if(tokens[i]?.v===')') return {columns:columns,directions:directions,end:i+1};
    if(tokens[i++]?.v!==',') return null;
  }
  return null;
}

function readConstraint(item:Token[],dialect:ImpactDialect,inline?:string,sqliteMain=false):DeclaredKey {
  var i=0,name:string|undefined;
  if(item[i]?.u==='CONSTRAINT'){
    name=comparisonName(item[1],dialect)||undefined;
    i+=2;
  }
  var word=item[i]?.u;
  var key:DeclaredKey={kind:word==='PRIMARY'?'Primary key':word==='UNIQUE'?'Unique constraint':'Foreign key',
    origin:inline?'inline':'table',name:name,span:impactSpan(item),columns:inline?[inline]:[],directions:[]};
  function gap(reason:string):DeclaredKey {key.issue=reason;return key;}
  if(item[0].u==='CONSTRAINT'&&!name) return gap('Unsupported constraint name');
  if(word==='PRIMARY'||word==='FOREIGN'&&!inline){
    if(item[i+1]?.u!=='KEY') return gap('Expected KEY');
    i+=2;
  }else if(word==='UNIQUE') i++;
  else if(!inline||word!=='REFERENCES') return gap('Unsupported constraint');
  if(!inline){
    var local=keyTuple(item,i,dialect);
    if(!local) return gap('Invalid or unsupported key columns');
    key.columns=local.columns;
    i=local.end;
  }
  if(key.kind==='Foreign key'){
    if(item[i++]?.u!=='REFERENCES') return gap('Missing REFERENCES');
    var schema=comparisonName(item[i],dialect),table=comparisonName(item[i+2],dialect);
    if(sqliteMain&&dialect==='sqlite'){
      if(!schema||item[i+1]?.v==='.') return gap('Use an unqualified SQLite reference in main');
      key.target='main.'+schema;
      i++;
    }else{
      if(!schema||item[i+1]?.v!=='.'||!table) return gap('Use a schema-qualified target');
      key.target=schema+'.'+table;
      i+=3;
    }
    if(item[i]?.v==='('){
      var referenced=keyTuple(item,i,dialect);
      if(!referenced) return gap('Invalid referenced columns');
      key.remote=referenced.columns;
      i=referenced.end;
    }else key.implicit=true;
    while(item[i]?.u==='ON'){
      var event=item[i+1]?.u,action=item[i+2]?.u;
      i+=3;
      if(action==='SET'||action==='NO') action+=' '+item[i++]?.u;
      if(!/^(CASCADE|SET NULL|SET DEFAULT|NO ACTION|RESTRICT)$/.test(action)||
         dialect==='tsql'&&action==='RESTRICT') return gap('Unsupported referential action');
      if(event==='UPDATE'&&!key.onUpdate) key.onUpdate=action;
      else if(event==='DELETE'&&!key.onDelete) key.onDelete=action;
      else return gap('Invalid or repeated referential action');
    }
  }
  if(dialect==='postgres'||dialect==='sqlite'&&key.kind==='Foreign key'){
    if(item[i]?.u==='NOT'&&item[i+1]?.u==='DEFERRABLE'){
      key.deferral='NOT DEFERRABLE';
      i+=2;
    }else if(item[i]?.u==='DEFERRABLE'){
      key.deferral='DEFERRABLE';
      i++;
    }
    if(item[i]?.u==='INITIALLY'&&/^(IMMEDIATE|DEFERRED)$/.test(item[i+1]?.u)){
      if(item[i+1].u==='DEFERRED'&&key.deferral!=='DEFERRABLE') return gap('Unclear deferral mode');
      key.deferral=(key.deferral?key.deferral+' ':'')+'INITIALLY '+item[i+1].u;
      i+=2;
    }
  }
  return i===item.length?key:gap('Unsupported key options');
}

/* Split only top-level clauses. An inline REFERENCES target may contain
   parentheses and SET NULL or SET DEFAULT belongs to its action. */
function readColumnKeys(table:ComparisonTable,item:Token[],name:string,dialect:ImpactDialect,sqliteMain=false):ComparisonColumn {
  var fields:Token[]=[],depth=0,primary=false;
  for(var i=0;i<item.length;){
    var token=item[i];
    if(!depth&&i>=2&&/^(PRIMARY|UNIQUE|REFERENCES|CONSTRAINT)$/.test(token.u)){
      var start=i;
      if(token.u==='CONSTRAINT') i+=2;
      var kind=item[i]?.u;
      if(!/^(PRIMARY|UNIQUE|REFERENCES)$/.test(kind)){
        // Keep unsupported column clauses opaque, but continue looking for
        // separately declared keys outside their expressions.
        fields=fields.concat(item.slice(start,i));
        continue;
      }
      i++;
      while(i<item.length){
        var word=item[i].u;
        if(!depth&&(/^(PRIMARY|UNIQUE|REFERENCES|CONSTRAINT)$/.test(word)||
           word==='NOT'&&item[i+1]?.u==='NULL'||/^(NULL|DEFAULT)$/.test(word)&&item[i-1].u!=='SET')) break;
        if(word==='(') depth++;
        if(word===')') depth--;
        i++;
      }
      var key=readConstraint(item.slice(start,i),dialect,name,sqliteMain);
      table.keys.push(key);
      if(key.kind==='Primary key'&&!key.issue) primary=true;
    }else{
      if(token.v==='(') depth++;
      if(token.v===')') depth--;
      fields.push(token);
      i++;
    }
  }
  var column=comparisonColumn(name,fields,table.columns.size+1,dialect);
  column.declaration=impactSpan(item);
  column.primary=primary;
  if(primary&&column.facts.Nullability?.value==='NULL') column.issue='Check explicit NULL on a primary key';
  return column;
}

/* An opaque index still owns its source range and its table. */
function readIndex(item:Token[],dialect:ImpactDialect){
  var i=1,unique=item[i]?.u==='UNIQUE';
  if(unique) i++;
  var options=i;
  while(/^(CLUSTERED|NONCLUSTERED|COLUMNSTORE)$/.test(item[i]?.u)) i++;
  if(item[i]?.u!=='INDEX') return null;
  var limited=i!==options;
  i++;
  if(item[i]?.u==='IF'&&item[i+1]?.u==='NOT'&&item[i+2]?.u==='EXISTS'){
    limited=true;
    i+=3;
  }
  var name=comparisonName(item[i++],dialect);
  // SQLite qualifies the index itself, with the owner in the same schema.
  var namespace:string|null=null;
  if(dialect==='sqlite'&&name&&item[i]?.v==='.'){
    namespace=name;
    name=comparisonName(item[i+1],dialect);
    i+=2;
  }
  if(!name||item[i++]?.u!=='ON') return null;
  var schema=namespace||comparisonName(item[i],dialect);
  var table=comparisonName(item[namespace?i:i+2],dialect);
  if(!schema||!table||(!namespace&&item[i+1]?.v!=='.')) return null;
  i+=namespace?1:3;
  var tuple=keyTuple(item,i,dialect,true);
  var key:DeclaredKey={kind:'Index',origin:'index',name:name,span:impactSpan(item),unique:unique,
    columns:tuple?.columns||[],directions:tuple?.directions||[]};
  if(!tuple) key.issue='Expression or unsupported index columns';
  else if(item[tuple.end]?.u==='WHERE') key.issue='Filtered index (WHERE)';
  else if(item[tuple.end]?.u==='INCLUDE') key.issue='Included columns (INCLUDE)';
  else if(limited||tuple.end!==item.length) key.issue='Unsupported index options';
  return {owner:schema+'.'+table,key:key};
}

// A key contained in the equality columns caps matches, regardless of
// predicate order. A key requiring even one additional column cannot.
function coveringUniqueKey(table:ComparisonTable,columns:Set<string>):DeclaredKey|undefined {
  return table.keys.find(k=>!k.issue&&(k.kind==='Primary key'||k.kind==='Unique constraint'||k.unique)&&
    k.columns.length>0&&k.columns.every(name=>columns.has(name)));
}

function validateDeclaredKeys(snapshot:ComparisonSnapshot):void {
  function present(table:ComparisonTable,names:string[]):boolean {
    return names.every(function(name){return table.columns.get(name.toUpperCase())?.name===name;});
  }
  for(const table of snapshot.tables.values()){
    var named=new Map<string,DeclaredKey>();
    for(const key of table.keys){
      if(key.name){
        var id=(key.kind==='Index'?'index:':'constraint:')+key.name.toUpperCase();
        var previous=named.get(id);
        if(previous) previous.issue=key.issue='Duplicate or case-conflicting declaration name';
        named.set(id,key);
      }
      if(!key.issue&&!present(table,key.columns)) key.issue='Missing or ambiguous local column';
    }
    if(table.keys.filter(function(k){return k.kind==='Primary key';}).length>1) table.issue='Multiple primary keys.';
  }
  // Resolve after both columns and candidate keys exist, including cycles.
  for(const table of snapshot.tables.values()){
    for(const key of table.keys){
      if(key.issue||key.kind!=='Foreign key'||!key.target) continue;
      var target=snapshot.tables.get(key.target.toUpperCase());
      if(!target||target.name!==key.target||target.issue||target.kind!=='table'){
        key.issue='Missing or ambiguous referenced table';
        continue;
      }
      var candidates=target.keys.filter(function(k){
        return !k.issue&&(k.kind==='Primary key'||k.kind==='Unique constraint'||k.unique);
      });
      if(key.implicit) key.remote=candidates.find(function(k){return k.kind==='Primary key';})?.columns;
      if(!key.remote||key.remote.length!==key.columns.length||!present(target,key.remote)){
        key.issue='Missing or mismatched referenced columns';
      }else if(!candidates.some(function(k){return k.columns.length===key.remote!.length&&
          k.columns.every(function(c,i){return c===key.remote![i];});})){
        key.issue='No supported target key for this tuple';
      }
    }
  }
}
