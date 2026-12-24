interface KeyDifference {
  before:DeclaredKey[];
  after:DeclaredKey[];
  verdict:'Modified'|'Name only'|'Added'|'Removed'|'Count changed'|'Review';
  detail:string;
}

function keyDefinition(k:DeclaredKey):string {
  return JSON.stringify([k.columns,k.directions,k.unique,k.target,k.remote,k.onDelete,k.onUpdate,k.deferral]);
}

function keyEdits(a:DeclaredKey,b:DeclaredKey):string {
  var edits:string[]=[];
  if(a.name!==b.name) edits.push('Name');
  if(a.target!==b.target) edits.push('Target');
  if(JSON.stringify(a.columns)!==JSON.stringify(b.columns)||JSON.stringify(a.remote)!==JSON.stringify(b.remote)){
    edits.push(a.kind==='Foreign key'?'Column pairs':'Ordered columns');
  }
  if(a.unique!==b.unique) edits.push('Uniqueness');
  if(a.directions.join()!==b.directions.join()&&a.columns.length===b.columns.length) edits.push('Direction');
  if(a.onDelete!==b.onDelete) edits.push('ON DELETE');
  if(a.onUpdate!==b.onUpdate) edits.push('ON UPDATE');
  if(a.deferral!==b.deferral) edits.push('Deferral');
  return edits.join(', ');
}

/* Pair stable names before comparing shapes. Consume a whole bucket of
   identical definitions at once so repeated anonymous keys never acquire
   arbitrary partners or lose their individual evidence ranges. */
function compareDeclaredKeys(before:DeclaredKey[],after:DeclaredKey[],leftComplete:boolean,rightComplete:boolean):KeyDifference[]{
  var rows:KeyDifference[]=[];
  for(const kind of ['Primary key','Unique constraint','Foreign key','Index']){
    var left=new Set(before.filter(k=>k.kind===kind)),right=new Set(after.filter(k=>k.kind===kind));
    function consume(a:DeclaredKey[],b:DeclaredKey[],verdict?:KeyDifference['verdict'],detail=''):void {
      for(const key of a) left.delete(key);
      for(const key of b) right.delete(key);
      if(verdict) rows.push({before:a,after:b,verdict:verdict,detail:detail});
    }
    function buckets(identity:(key:DeclaredKey)=>string|undefined){
      var groups=new Map<string,{a:DeclaredKey[];b:DeclaredKey[]}>();
      function insert(key:DeclaredKey,side:'a'|'b'):void {
        var id=identity(key);
        if(id===undefined) return;
        var group=groups.get(id);
        if(!group){group={a:[],b:[]};groups.set(id,group);}
        group[side].push(key);
      }
      for(const key of left) insert(key,'a');
      for(const key of right) insert(key,'b');
      return groups.values();
    }
    function comparePair(a:DeclaredKey,b:DeclaredKey):void {
      var detail=keyEdits(a,b);
      consume([a],[b],!detail?undefined:detail==='Name'?'Name only':'Modified',detail);
    }
    function count(a:DeclaredKey[],b:DeclaredKey[]):void {
      if(!(a.length>b.length?rightComplete:leftComplete)){
        consume(a,b,'Review','Confirm the '+(a.length>b.length?'After':'Before')+' key and index list');
      }else{
        consume(a,b,!a.length?'Added':!b.length?'Removed':'Count changed',a.length+' → '+b.length);
      }
    }
    for(const {a,b} of buckets(k=>k.name?.toUpperCase())){
      if(a.length!==1||b.length!==1) continue;
      var issue=a[0].issue||b[0].issue;
      if(issue||a[0].name!==b[0].name) consume(a,b,'Review',issue||'Case conflict');
      else comparePair(a[0],b[0]);
    }
    var uncertain=[...left,...right].find(k=>k.issue);
    for(const {a,b} of buckets(k=>k.issue?undefined:keyDefinition(k))){
      if(!a.length||!b.length) continue;
      if(a.length===1&&b.length===1) comparePair(a[0],b[0]);
      else if(a.concat(b).some(k=>k.name)) consume(a,b,'Review','Repeated definition with ambiguous names');
      else if(a.length===b.length) consume(a,b);
      else if(!uncertain) count(a,b);
    }
    // A damaged declaration could be the missing counterpart. Preserve
    // verified matches and withhold absence claims within this kind.
    if(uncertain){
      consume([...left],[...right],'Review',uncertain.issue);
      continue;
    }
    // The single primary key, a tuple with the same members, or the same
    // referencing columns can identify an otherwise anonymous edit.
    for(const {a,b} of buckets(k=>kind==='Primary key'?'pk':JSON.stringify([...k.columns].sort()))){
      if(!a.length||!b.length) continue;
      if(a.length===1&&b.length===1&&(!a[0].name||!b[0].name||kind==='Primary key')){
        comparePair(a[0],b[0]);
      }else if(a.concat(b).some(k=>!k.name)){
        consume(a,b,'Review','Ambiguous declaration pairing');
      }
    }
    for(const {a,b} of buckets(keyDefinition)) count(a,b);
  }
  return rows;
}
