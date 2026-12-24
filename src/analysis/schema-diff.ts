/* Column presence needs positive evidence for the whole column list.
   The diagram tolerates skipped statements and uses case-folded IDs, so
   neither a clean diagram nor its layout fingerprint certifies a snapshot. */
interface ComparisonInput {
  text: string;
  complete: boolean;
  dialect?: ImpactDialect;
  inventory?: string;
  keysComplete?: boolean;
}
interface ComparisonTable {
  schema: string;
  kind: 'table'|'view';
  nameSpan:SourceSpan;
  name: string;
  span: SourceSpan;
  columns: Map<string,ComparisonColumn>;
  keys:DeclaredKey[];
  issue?: string;
}
interface ComparisonSnapshot extends ComparisonInput {
  completeSchemas: Set<string>;
  tables: Map<string,ComparisonTable>;
  blocked?: string;
}

function comparisonName(token: Token|undefined,dialect: ImpactDialect): string | null {
  var name=impactIdentifier(token);
  if(!token||!name||name.length>128||name.trim()!==name||/[.]|\s{2}|[^\S ]/.test(name)) return null;
  if(token.v[0]!=='['&&IMPACT_RESERVED.has(token.u)) return null;
  if(dialect==='postgres'&&name.length>63) return null;
  return name;
}

/* Only an isolated, balanced CREATE TABLE can be quarantined locally.
   Reject unknown batches, trailing operations and malformed boundaries. */
function* comparisonSnapshot(input: ComparisonInput,sqliteMain=false): Generator<void,ComparisonSnapshot> {
  var dialect=input.dialect||'tsql';
  var result: ComparisonSnapshot={...input,dialect:dialect,tables:new Map(),completeSchemas:new Set()};
  function block(reason: string): ComparisonSnapshot {
    result.blocked=reason;
    return result;
  }
  if(!['tsql','postgres','db2','sqlite'].includes(dialect)) return block('Unknown dialect profile.');
  if(input.inventory?.trim()){
    for(const part of input.inventory.split(',')){
      var name=impactNewName(part,dialect);
      if(!name) return block('Enter complete schema names separated by commas. Use the selected dialect’s identifier spelling.');
      result.completeSchemas.add(name);
    }
  }
  var parsed=impactTokens(input.text,dialect);
  if(typeof parsed==='string') return block(parsed);
  var tokens=parsed;
  if(tokens.diagnostics?.length) return block(tokens.diagnostics[0].message);
  function separator(i: number): boolean {
    var t=tokens[i];
    return t.v===';'||dialect==='tsql'&&t.u==='GO'&&t.nl&&(!tokens[i+1]||tokens[i+1].nl);
  }
  var i=0;
  var indexes:{owner:string;key:DeclaredKey}[]=[];
  while(i<tokens.length){
    if(separator(i)){i++;continue;}
    var start=tokens[i].pos;
    if(tokens[i].u==='CREATE'&&/^(UNIQUE|INDEX|CLUSTERED|NONCLUSTERED|COLUMNSTORE)$/.test(tokens[i+1]?.u)){
      var begin=i++,level=0;
      while(i<tokens.length&&!separator(i)){
        if(/^(CREATE|DROP|ALTER|USE|EXEC|EXECUTE|RENAME|GO|TRUNCATE|INSERT|UPDATE|DELETE|MERGE|SELECT)$/.test(tokens[i].u)){
          return block('Unexpected statement in an index. Supply separate snapshots.');
        }
        if(tokens[i].v==='(') level++;
        if(tokens[i].v===')') level--;
        if(level<0) break;
        i++;
      }
      var index=readIndex(tokens.slice(begin,i),dialect);
      if(level||!index) return block('Use a named index on a schema-qualified table with balanced columns.');
      indexes.push(index);
      yield;
      continue;
    }
    var view=tokens[i+1]?.u==='VIEW';
    if(tokens[i].u!=='CREATE'||!view&&tokens[i+1]?.u!=='TABLE'){
      return block('Supply CREATE TABLE snapshots with optional CREATE INDEX declarations. Migration scripts and other statements cannot be compared.');
    }
    var schema=comparisonName(tokens[i+2],dialect),object=comparisonName(tokens[i+4],dialect);
    if(!schema||tokens[i+3]?.v!=='.'||!object||tokens[i+5]?.u!==(view?'AS':'(')){
      return block('Use schema-qualified tables with explicit column lists, such as dbo.Student (Id INT).');
    }
    var table: ComparisonTable={name:schema+'.'+object,schema:schema,kind:view?'view':'table',
      span:{start:start,end:start},nameSpan:impactSpan([tokens[i+4]]),columns:new Map(),keys:[]};
    var key=table.name.toUpperCase();
    i+=6;
    // Account for views without turning a table-to-view replacement into a drop.
    if(view){
      if(tokens[i]?.u!=='SELECT') return block('Only simple CREATE VIEW … AS SELECT declarations can be isolated.');
      while(i<tokens.length&&!separator(i)){
        if(/^(CREATE|DROP|ALTER|USE|EXEC|EXECUTE|RENAME|GO|TRUNCATE|INSERT|UPDATE|DELETE|MERGE)$/.test(tokens[i].u)){
          return block('Unexpected statement in a view. Supply separate snapshots.');
        }
        table.span.end=tokens[i++].end;
      }
      table.issue='View declaration · table and view comparisons are unsupported.';
    }
    while(!view&&i<tokens.length){
      var first=tokens[i],column=comparisonName(first,dialect);
      var end=i,depth=0;
      while(end<tokens.length){
        var value=tokens[end].v;
        if(!depth&&(value===','||value===')')) break;
        if(value===';'||/^(GO|CREATE|ALTER|DROP|TRUNCATE|USE|EXEC|EXECUTE|RENAME)$/.test(tokens[end].u)){
          return block('Unexpected statement boundary inside a table.');
        }
        // A second name/type pair can be a column hidden by a missing comma.
        if(!depth&&end>=i+3&&comparisonType(tokens[end].u)&&comparisonName(tokens[end-1],dialect)){
          table.issue='Possible missing comma between columns.';
        }
        if(value==='(') depth++;
        if(value===')') depth--;
        end++;
      }
      if(end===i||end===tokens.length) return block('Incomplete column list. Check commas and parentheses.');
      var keyword=first.u==='CONSTRAINT'?tokens[i+2]?.u:first.u;
      if(/^(PRIMARY|FOREIGN|UNIQUE)$/.test(keyword)){
        table.keys.push(readConstraint(tokens.slice(i,end),dialect,undefined,sqliteMain));
      }else if(!column||end===i+1){
        table.issue='Unsupported column list or table constraint.';
      } else if(table.columns.has(column.toUpperCase())){
        table.issue='Duplicate or case-conflicting column declarations.';
      } else {
        var declaration=readColumnKeys(table,tokens.slice(i,end),column,dialect,sqliteMain);
        table.columns.set(column.toUpperCase(),declaration);
      }
      i=end+1;
      if(tokens[end].v===')'){
        table.span.end=tokens[end].end;
        break;
      }
    }
    if(!table.span.end||i<tokens.length&&!separator(i)){
      return block('Separate complete CREATE TABLE statements with a semicolon or GO on its own line.');
    }
    if(!view&&!table.issue&&!table.columns.size) table.issue='No declared columns. Check the table definition.';
    if(result.tables.has(key)) table.issue='Duplicate or case-conflicting table declarations.';
    result.tables.set(key,table);
    yield;
  }
  if(!result.tables.size) return block('Supply at least one declared table.');
  for(const entry of indexes){
    var owner=result.tables.get(entry.owner.toUpperCase());
    if(!owner||owner.name!==entry.owner||owner.kind!=='table') return block('Missing or ambiguous index owner: '+entry.owner);
    owner.keys.push(entry.key);
  }
  validateDeclaredKeys(result);
  return result;
}

interface ColumnDifference {
  before?: ComparisonColumn;
  after?: ComparisonColumn;
  verdict: 'Added'|'Removed'|'Only in Before'|'Only in After'|'Case conflict'|'Modified'|'Review'|'Shifted'|'Renamed';
  changes?: AttributeChange[];
}
interface TableComparison {
  name: string;
  renamed?:boolean;
  before?: ComparisonTable;
  after?: ComparisonTable;
  issue?: string;
  membership?: 'Table added'|'Table removed'|'Only in Before'|'Only in After';
  differences: ColumnDifference[];
  keyDifferences:KeyDifference[];
}

/* Fold only for collision detection. A difference requires exact parent
   identity and evidence of absence on the opposite side. */
function* compareSchemaColumns(left: ComparisonInput,right: ComparisonInput,sameScope: boolean,decisions:SchemaRename[]=[]){
  var before=yield* comparisonSnapshot(left);
  var after=yield* comparisonSnapshot(right);
  return yield* compareSchemaSnapshots(before,after,sameScope,decisions);
}

function* compareSchemaSnapshots(before:ComparisonSnapshot,after:ComparisonSnapshot,sameScope:boolean,decisions:SchemaRename[]=[]){
  var groups: TableComparison[]=[];
  var counts={matched:0,retained:0,added:0,removed:0,gaps:0,tablesAdded:0,tablesRemoved:0,
    modified:0,attributes:0,shifted:0,keysAdded:0,keysRemoved:0,keysModified:0,keysRenamed:0,
    tablesRenamed:0,columnsRenamed:0};
  var blocked=!sameScope?'Confirm a shared database scope.':
    before.dialect!==after.dialect?'Choose the same dialect for both snapshots.':
    before.blocked?'Before · '+before.blocked:after.blocked?'After · '+after.blocked:'';
  var mapping=blocked||validateRenames(before,after,decisions);
  if(typeof mapping==='string') blocked=mapping;
  else{
    var oldTables=renameLookup(before.tables,mapping.tables);
    var keys=new Set([...oldTables.keys(),...after.tables.keys()]);
    var ordered=Array.from(keys).sort(function(x,y){
      var sx=x.slice(0,x.indexOf('.')),sy=y.slice(0,y.indexOf('.'));
      if(sx!==sy) return sx<sy?-1:1;
      return x===y?0:x<y?-1:1;
    });
    for(const key of ordered){
      yield;
      var a=oldTables.get(key),b=after.tables.get(key);
      var group: TableComparison={name:(a||b)!.name,before:a,after:b,differences:[],keyDifferences:[]};
      groups.push(group);
      if(!a?.issue&&!b?.issue&&(!a||!b)){
        if(a&&after.completeSchemas.has(a.schema)){
          group.membership='Table removed';
          counts.tablesRemoved++;
        }else if(b&&before.completeSchemas.has(b.schema)){
          group.membership='Table added';
          counts.tablesAdded++;
        }else{
          group.membership=a?'Only in Before':'Only in After';
          group.issue='Unpaired table · '+group.membership;
          counts.gaps++;
        }
        continue;
      }
      if(a?.issue||b?.issue||!a||!b||(mapping.tables.get(a.name)||a.name)!==b.name){
        group.issue=a?.issue?'Before · '+a.issue:b?.issue?'After · '+b.issue:
          'Table spelling differs by case. Check both declarations.';
        counts.gaps++;
        continue;
      }
      counts.matched++;
      if(a.name!==b.name){
        group.renamed=true;
        group.name=a.name+' → '+b.name;
        counts.tablesRenamed++;
      }
      group.keyDifferences=mappedKeyDifferences(a,b,mapping,!!before.keysComplete,!!after.keysComplete);
      for(const change of group.keyDifferences){
        if(change.verdict==='Review') counts.gaps++;
        else if(change.verdict==='Name only') counts.keysRenamed++;
        else if(change.verdict==='Modified') counts.keysModified++;
        else if(change.before.length>change.after.length) counts.keysRemoved+=change.before.length-change.after.length;
        else counts.keysAdded+=change.after.length-change.before.length;
      }
      var moves=mapping.columns.get(a.name),oldColumns=renameLookup(a.columns,moves);
      var paired=new Set<string>();
      for(const [id,c] of oldColumns){
        if((moves?.get(c.name)||c.name)===b.columns.get(id)?.name) paired.add(id);
      }
      var oldRanks=comparisonRanks(oldColumns,paired),newRanks=comparisonRanks(b.columns,paired);
      var names=new Set([...oldColumns.keys(),...b.columns.keys()]);
      for(const name of Array.from(names).sort()){
        var oldColumn=oldColumns.get(name),newColumn=b.columns.get(name);
        var verdict: ColumnDifference['verdict'];
        if(oldColumn&&newColumn){
          if(paired.has(name)){
            var renamed=oldColumn.name!==newColumn.name;
            if(renamed) counts.columnsRenamed++;
            else counts.retained++;
            var changes=attributeChanges(oldColumn,newColumn,oldRanks.get(name)!,newRanks.get(name)!);
            var unknown=oldColumn.issue||newColumn.issue;
            var shifted=oldColumn.ordinal!==newColumn.ordinal&&oldRanks.get(name)===newRanks.get(name);
            if(unknown) counts.gaps++;
            if(shifted) counts.shifted++;
            if(changes.length){
              counts.modified++;
              counts.attributes+=changes.length;
            }
            if(renamed||changes.length||unknown||shifted) group.differences.push({before:oldColumn,after:newColumn,
              changes:changes,verdict:renamed?'Renamed':changes.length?'Modified':unknown?'Review':'Shifted'});
            continue;
          }
          verdict='Case conflict';
        } else if(oldColumn) verdict=after.complete?'Removed':'Only in Before';
        else verdict=before.complete?'Added':'Only in After';
        if(verdict==='Added') counts.added++;
        else if(verdict==='Removed') counts.removed++;
        else counts.gaps++;
        group.differences.push({before:oldColumn,after:newColumn,verdict:verdict});
      }
    }
  }
  return {before:before,after:after,groups:groups,counts:counts,blocked:blocked};
}
