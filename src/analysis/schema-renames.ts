/* Decisions live in a single comparison. Use the original qualified table
   names on both sides, even for columns inside a confirmed table rename. */
interface SchemaRename {
  from:string;
  to:string;
  column?:string;
  replacement?:string;
}
interface RenameReview {
  confirmed:SchemaRename[];
  rejected:SchemaRename[];
  previous?:RenameReview;
}
interface RenameEndpoint {
  table:ComparisonTable;
  column?:ComparisonColumn;
}
interface RenameSource extends RenameEndpoint {
  targets:RenameEndpoint[];
}
interface RenameMap {
  tables:Map<string,string>;
  columns:Map<string,Map<string,string>>;
}

/* Both endpoints must be established differences before applying any
   mapping. In particular a retained name cannot be vacated by a swap. */
function validateRenames(before:ComparisonSnapshot,after:ComparisonSnapshot,decisions:SchemaRename[]):RenameMap|string {
  var tables=new Map<string,string>(),columns=new Map<string,Map<string,string>>();
  var used=new Set<string>();
  for(const d of decisions){
    if(d.column!==undefined) continue;
    var a=before.tables.get(d.from.toUpperCase()),b=after.tables.get(d.to.toUpperCase());
    if(d.replacement!==undefined||!a||!b||a.issue||b.issue||a.name!==d.from||b.name!==d.to||
       a.schema!==b.schema||!before.completeSchemas.has(a.schema)||!after.completeSchemas.has(b.schema)||
       before.tables.has(d.to.toUpperCase())||after.tables.has(d.from.toUpperCase())||
       tables.has(d.from)||used.has(d.to)) return 'Choose two unmatched tables in the same complete schema.';
    tables.set(d.from,d.to);
    used.add(d.to);
  }
  for(const d of decisions){
    if(d.column===undefined) continue;
    var old=before.tables.get(d.from.toUpperCase()),next=after.tables.get(d.to.toUpperCase());
    if(!old||!next||old.issue||next.issue||old.name!==d.from||next.name!==d.to||
       (tables.get(d.from)||d.from)!==d.to||!before.complete||!after.complete||!d.replacement){
      return 'Confirm the table pair and both column lists first.';
    }
    var source=d.column.toUpperCase(),target=d.replacement.toUpperCase();
    var names=columns.get(d.from)||new Map<string,string>();
    var endpoint=JSON.stringify([d.to,d.replacement]);
    if(old.columns.get(source)?.name!==d.column||next.columns.get(target)?.name!==d.replacement||
       old.columns.has(target)||next.columns.has(source)||names.has(d.column)||used.has(endpoint)){
      return 'Choose unmatched columns that are not already paired.';
    }
    names.set(d.column,d.replacement);
    columns.set(d.from,names);
    used.add(endpoint);
  }
  return {tables:tables,columns:columns};
}

/* Reindex without changing the declarations, spans or insertion order. */
function renameLookup<T extends {name:string}>(items:Map<string,T>,names?:Map<string,string>):Map<string,T>{
  if(!names?.size) return items;
  var result=new Map<string,T>();
  for(const item of items.values()) result.set((names.get(item.name)||item.name).toUpperCase(),item);
  return result;
}

/* Apply the same correspondence to local keys and incoming references.
   Restore original Before evidence after matching the projected definitions. */
function mappedKeyDifferences(a:ComparisonTable,b:ComparisonTable,map:RenameMap,left:boolean,right:boolean):KeyDifference[]{
  if(!map.tables.size&&!map.columns.size) return compareDeclaredKeys(a.keys,b.keys,left,right);
  var originals=new Map<DeclaredKey,DeclaredKey>();
  var local=map.columns.get(a.name);
  var aligned=a.keys.map(function(k){
    var remote=k.target?map.columns.get(k.target):undefined;
    var projected={...k,columns:k.columns.map(c=>local?.get(c)||c),
      target:k.target?map.tables.get(k.target)||k.target:undefined,remote:k.remote?.map(c=>remote?.get(c)||c)};
    originals.set(projected,k);
    return projected;
  });
  var rows=compareDeclaredKeys(aligned,b.keys,left,right);
  for(const row of rows) row.before=row.before.map(k=>originals.get(k)!);
  return rows;
}

/* Share target lists by scope. Only the currently selected source needs
   candidate explanations, even when a large snapshot has many peers. */
function renameSources(groups:TableComparison[]):RenameSource[] {
  var sources:RenameSource[]=[],bySchema=new Map<string,RenameEndpoint[]>();
  for(const g of groups){
    if(g.membership!=='Table added'||!g.after) continue;
    var peers=bySchema.get(g.after.schema)||[];
    peers.push({table:g.after});
    bySchema.set(g.after.schema,peers);
  }
  for(const g of groups){
    if(g.issue||!g.before) continue;
    if(g.membership==='Table removed'){
      var added=bySchema.get(g.before.schema);
      if(added) sources.push({table:g.before,targets:added});
    }else if(g.after){
      var targets:RenameEndpoint[]=[];
      for(const d of g.differences) if(d.verdict==='Added') targets.push({table:g.after,column:d.after});
      if(!targets.length) continue;
      for(const d of g.differences){
        if(d.verdict==='Removed') sources.push({table:g.before,column:d.before,targets:targets});
      }
    }
  }
  return sources;
}

function renameReasons(a:RenameEndpoint,b:RenameEndpoint):string[]{
  var reasons:string[]=[];
  if(!a.column&&!b.column){
    var shared=0;
    for(const [id,c] of a.table.columns){
      if(b.table.columns.get(id)?.name===c.name) shared++;
    }
    if(shared) reasons.push(shared+' shared column '+(shared===1?'name':'names'));
    if(shared&&a.table.columns.size===b.table.columns.size) reasons.push('Same column count');
  }else if(a.column&&b.column){
    var type=a.column.facts.Type?.value;
    if(type&&type===b.column.facts.Type?.value) reasons.push('Both '+type);
    var roles=new Set(a.table.keys.filter(k=>!k.issue&&k.columns.includes(a.column!.name)).map(k=>k.kind));
    for(const role of roles){
      if(b.table.keys.some(k=>!k.issue&&k.kind===role&&k.columns.includes(b.column!.name))) reasons.push('Both in '+role.toLowerCase());
    }
    if(reasons.length&&Math.abs(a.column.ordinal-b.column.ordinal)<=1){
      reasons.push(a.column.ordinal===b.column.ordinal?'Same position':'Adjacent positions');
    }
  }
  return reasons;
}
