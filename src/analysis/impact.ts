interface ImpactCommand {
  text: string;
  name: string;
  xml: SourceSpan;
}
interface ImpactFinding {
  kind?: ImpactUnit['kind'];
  command?: ImpactCommand;
  sourceId: number;
  statement: SourceSpan;
  references: ImpactReference[];
  effect: 'use' | 'lost' | 'shape' | 'constraint' | 'exposure' | 'comparison' | 'retained';
  constraint?: string;
  name?: string;
  distance?: number;
  // Indices avoid copying a whole path for every downstream finding.
  parents?: {index: number; references: ImpactReference[]}[];
}
interface ImpactGap {
  command?: ImpactCommand;
  sourceId: number;
  span: SourceSpan;
  reason: string;
}
interface ImpactResult {
  rename?: ImpactRename;
  blocked?: string;
  findings: ImpactFinding[];
  gaps: ImpactGap[];
  coverage: {sourceId: number; status: 'Checked' | 'Partial' | 'Unresolved'}[];
}

const IMPACT_BATCH_SIZE=32;
const IMPACT_DDL_ID=-1;

/* Inspect declarations, not diagram arrows. Keep each tuple in declaration
   order and count a self-referencing constraint only once. */
function impactConstraints(schema: SchemaResult,target: SchemaEntity,column: string | null,
                           drop: boolean,result: ImpactResult): void {
  var entities=new Map(schema.entities.map(function(e): [string,SchemaEntity]{return [e.id,e];}));
  function complete(table: SchemaEntity,columns: string[]): boolean {
    return new Set(columns).size===columns.length&&columns.every(function(name){
      return table.columns.some(function(c){return c.name===name;});
    });
  }
  for(const owner of schema.entities){
    for(const key of owner.keys.concat(owner.additionalForeignKeys||[])){
      var ref=key.referenced;
      if(key.kind!=='fk'||!ref) continue;
      // Grouped declarations have no graph edge of their own. Resolve the
      // original qualified name directly and never promote a suffix match.
      const parent=entities.get(ref.norm);
      var span=key.span;
      var name=key.name||owner.name+' foreign key';
      var remote=ref.columns.length?ref.columns:parent?.keys.find(function(k){return k.kind==='pk';})?.columns||[];
      if(owner!==target&&parent!==target&&parent&&!parent.unresolved) continue;
      if(!parent||parent.unresolved||parent.kind!=='table'||!parent.schema||parent.name!==ref.name||
          !key.columns.length||remote.length!==key.columns.length||!complete(owner,key.columns)||!complete(parent,remote)){
        result.gaps.push({sourceId:IMPACT_DDL_ID,span:span,
          reason:name+' has an unresolved endpoint or incomplete column pairing.'});
        continue;
      }
      var local=owner===target&&(column===null||key.columns.includes(column));
      var referenced=parent===target&&(column===null||remote.includes(column));
      if(!local&&!referenced) continue;
      var actions=[key.onDelete,key.onUpdate];
      if(key.deferrable!==undefined||actions.some(function(a){
        return a!==undefined&&!/^(CASCADE|NO ACTION|SET NULL|SET DEFAULT)$/.test(a);
      })||tokenize(schema.text.slice(span.start,span.end)).some(function(t){return t.u==='MATCH';})){
        result.gaps.push({sourceId:IMPACT_DDL_ID,span:span,reason:name+' uses unsupported foreign key options.'});
        continue;
      }
      var references: ImpactReference[]=[];
      if(local) references.push({...span,role:'Local FK'});
      if(referenced) references.push({...span,role:'Referenced FK'});
      var pairs=key.columns.map(function(c,j){return owner.name+'.'+c+' → '+parent.name+'.'+remote[j];});
      result.findings.push({sourceId:IMPACT_DDL_ID,statement:span,references:references,
        effect:drop?'constraint':'use',constraint:name+' · '+pairs.join(', ')});
    }
  }
}

/* A null column denotes a whole-table investigation. A table read alone
   cannot establish a column use. Shape risks survive as separate evidence. */
function* analyseImpact(schema: SchemaResult,entityId: string,columnName: string | null,
                        sources: ImpactSource[],drop: boolean,cat?: Catalogue,
                        options: ImpactOptions={}): Generator<number,ImpactResult> {
  var result: ImpactResult={findings:[],gaps:[],coverage:[]};
  var target=schema.entities.find(function(e){return e.id===entityId;});
  if(!target||target.unresolved||target.kind!=='table'||!target.schema||target.name.split('.').length!==2||
     columnName!==null&&!target.columns.some(function(c){return c.name===columnName;})){
    result.blocked='Choose a declared, schema-qualified table or column, such as dbo.Student.Fee.';
    return result;
  }
  var issue=schema.diagnostics.find(function(d){
    return d.severity==='error'||d.code==='schema_duplicate_entity'||d.code==='schema_duplicate_column'||
      d.code==='schema_unparsed_statement';
  });
  if(issue){
    result.blocked='Resolve the DDL issue before reviewing uses. '+issue.message;
    return result;
  }
  // The diagram parser collects declarations and can skip later removals
  // or database switches. These cannot establish a single baseline.
  if(tokenize(schema.text).some(function(t){
    return /^(USE|DROP|RENAME|EXEC|EXECUTE|SP_RENAME)$/.test(t.u);
  })){
    result.blocked='Supply a DDL snapshot for one database without drops, renames or execution statements.';
    return result;
  }
  var scope=impactScope(schema,target,columnName,options,cat);
  if(typeof scope==='string'){result.blocked=scope;return result;}
  result.rename=scope.rename;
  if(scope.dialect==='tsql') impactConstraints(schema,target,columnName,drop||!!scope.rename,result);
  else for(const entity of schema.entities){
    for(const key of entity.keys.concat(entity.additionalForeignKeys||[])){
      if(key.kind==='fk') result.gaps.push({sourceId:IMPACT_DDL_ID,span:key.span,
        reason:'Foreign key actions and bindings have not been checked for this dialect.'});
    }
  }
  if(schema.entities.some(function(e){return e.kind==='view';})){
    sources=sources.concat({id:IMPACT_DDL_ID,name:'Schema DDL',text:schema.text});
  }
  yield* impactConsumers(sources,scope,drop,result,cat);
  return result;
}
