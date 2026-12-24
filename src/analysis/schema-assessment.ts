type SchemaReview=ReturnType<typeof compareSchemaColumns> extends Generator<void,infer R>?R:never;
interface ComparisonChange {
  id:string;
  group:TableComparison;
  column?:ColumnDifference;
  key?:KeyDifference;
  verdict:string;
}
interface LengthReduction {
  attribute:'Length';
  type:'VARCHAR';
  unit:'bytes';
  before:SourceSpan & {value:number};
  after:SourceSpan & {value:number};
  warning:string;
}
interface NullabilityChange {
  attribute:'Nullability';
  before:ColumnFact;
  after:ColumnFact;
  defaultKind:'absent'|'NULL'|'non-null literal';
  warning:string;
}
interface SelectedImpact {
  revision:number;
  changeId:string;
  operation:'drop'|'rename'|'narrow'|'nullability';
  reduction?:LengthReduction;
  nullability?:NullabilityChange;
  excludedIds:string[];
  dialect:ImpactDialect;
  table:SchemaEntity;
  column:string|null;
  proposed?:string;
  declaration:SourceSpan;
  excluded:string[];
}
interface ColumnAssessment {
  narrowing?:ReturnType<typeof narrowingAssessment>;
  nullability?:ReturnType<typeof nullabilityAssessment>;
}
interface ComparisonImpactSummary extends ColumnAssessment {
  revision:number;
  changeId:string;
  operation:SelectedImpact['operation'];
  impactRevision:number;
  counts:ImpactIndex['counts'];
}

function comparisonChanges(review:SchemaReview):ComparisonChange[]{
  var items:ComparisonChange[]=[];
  for(const group of review.groups){
    if(group.membership||group.issue||group.renamed){
      items.push({id:'D'+(items.length+1),group,verdict:group.membership||(group.renamed?'Renamed':'Unverified')});
    }
    for(const column of group.differences) items.push({id:'D'+(items.length+1),group,column,verdict:column.verdict});
    for(const key of group.keyDifferences) items.push({id:'D'+(items.length+1),group,key,verdict:key.verdict});
  }
  return items;
}

function lengthReduction(group:TableComparison,column:ColumnDifference,dialect:ImpactDialect):LengthReduction|string {
  const a=column.before,b=column.after;
  if(!column.changes?.some(c=>c.attribute==='Length')) return 'Impact is unavailable for these column changes.';
  if(!a||!b||a.issue||b.issue||group.renamed||a.name!==b.name||column.changes?.length!==1||
      a.facts.Type?.value!=='VARCHAR'||b.facts.Type?.value!=='VARCHAR'){
    return 'Choose a verified VARCHAR length reduction with no rename or other edits to this column.';
  }
  if(dialect==='sqlite') return 'SQLite does not enforce a VARCHAR length from this declaration.';
  if(dialect!=='tsql') return 'Length impact is available for T-SQL VARCHAR only.';
  const old=a.facts.Length,next=b.facts.Length;
  const valid=(fact:ColumnFact)=>/^[1-9]\d{0,3}$/.test(fact.value)&&Number(fact.value)<=8000;
  if(!old||!next||!valid(old)||!valid(next)) return 'Both VARCHAR lengths must be explicit numbers from 1 to 8000.';
  const before=Number(old.value),after=Number(next.value);
  if(after>=before) return 'Only a decrease in the declared byte limit can start this check.';
  const range=before===after+1?String(before):(after+1)+'–'+before;
  return {attribute:'Length',type:'VARCHAR',unit:'bytes',before:{...old.span,value:before},after:{...next.span,value:after},
    warning:'Values requiring '+range+' bytes could exceed the new limit. Check stored values and incoming writes. No rows were inspected.'};
}

function nullabilityChange(group:TableComparison,column:ColumnDifference,dialect:ImpactDialect):NullabilityChange|string {
  const a=column.before,b=column.after;
  if(dialect!=='tsql') return 'Nullability impact is available for T-SQL only.';
  if(!a||!b||a.issue||b.issue||group.renamed||a.name!==b.name||column.changes?.length!==1){
    return 'Choose a verified nullability change with no rename or other edits to this column.';
  }
  const before=a.facts.Nullability,after=b.facts.Nullability;
  if(!before||!after) return 'Declare NULL or NOT NULL explicitly in both snapshots. Omission depends on database settings.';
  if(a.facts.Identity||b.facts.Identity||a.facts.Generated||b.facts.Generated||a.facts.Type?.value==='TIMESTAMP'){
    return 'Generated and identity columns need independent review.';
  }
  const keyed=(t:ComparisonTable)=>t.keys.some(k=>k.issue||
    (k.kind!=='Index'||k.unique)&&k.columns.some(c=>c.toUpperCase()===a.name.toUpperCase()));
  if(a.primary||b.primary||!group.before||!group.after||keyed(group.before)||keyed(group.after)){
    return 'Choose a non-key column with unambiguous key declarations in both snapshots.';
  }
  const value=b.facts.Default?.value;
  return {attribute:'Nullability',before,after,defaultKind:value===undefined?'absent':value==='NULL'?'NULL':'non-null literal',
    warning:after.value==='NOT NULL'?'Check stored NULLs and incoming writes. Existing rows were not inspected.':
      'Future values may be NULL. Review comparisons, counts and outputs. No row changes are assumed.'};
}

function assessmentScope(selected:SelectedImpact,result:ImpactResult) {
  return {changeId:selected.changeId,revision:selected.revision,excluded:selected.excludedIds,
    consumerCoverage:!result.coverage.length?'unsupplied':result.gaps.length?'partial':'checked'};
}

function nullabilityAssessment(selected:SelectedImpact,result:ImpactResult) {
  if(!selected.nullability) return undefined;
  return {...assessmentScope(selected,result),...selected.nullability,scope:'Selected nullability only · Before with unchanged consumers'};
}

function narrowingAssessment(selected:SelectedImpact,result:ImpactResult) {
  if(!selected.reduction) return undefined;
  return {...assessmentScope(selected,result),...selected.reduction,scope:'Selected length only · Before with unchanged consumers'};
}

/* Bind to the original parser spans. Display labels and folded comparison
   names need not match the diagram's spelling or its internal IDs. */
function comparisonProposal(schema:SchemaResult,review:SchemaReview,items:ComparisonChange[],item:ComparisonChange,
                            revision:number):SelectedImpact|string {
  const group=item.group,old=group.before,column=item.column,rename=item.verdict==='Renamed';
  if(review.blocked||!items.includes(item)||schema.text!==review.before.text) return 'Refresh and compare the current Before declaration.';
  const modified=column&&item.verdict==='Modified';
  if(!old||group.issue||item.key||(!modified&&!rename&&item.verdict!=='Removed'&&item.verdict!=='Table removed')){
    return 'Choose a verified removal, confirmed rename or supported T-SQL length or nullability change.';
  }
  var table=schema.entities.find(t=>t.kind==='table'&&!t.unresolved&&t.span.start===old.span.start);
  if(!table) return 'The Before table cannot be resolved in the diagram.';
  var original=column?.before;
  var field=table.columns.find(c=>c.span.start===original?.span.start);
  if(column&&!field) return 'The Before column cannot be resolved in the diagram.';
  var dialect=review.before.dialect||'tsql';
  const nullEdit=modified&&column.changes?.length===1&&column.changes[0].attribute==='Nullability';
  const nullability=nullEdit?nullabilityChange(group,column,dialect):undefined;
  if(typeof nullability==='string') return nullability;
  const reduction=modified&&!nullEdit?lengthReduction(group,column,dialect):undefined;
  if(typeof reduction==='string') return reduction;
  var proposal:SelectedImpact={revision,changeId:item.id,operation:nullability?'nullability':reduction?'narrow':rename?'rename':'drop',dialect,table,
    column:field?.name??null,declaration:original?.span||old.span,excluded:[],excludedIds:[],reduction,nullability};
  if(rename){
    var span=column?.after?.span||group.after?.nameSpan;
    if(!span) return 'Missing replacement name.';
    proposal.proposed=review.after.text.slice(span.start,span.end);
    if(!impactNewName(proposal.proposed,dialect)) return 'This name is outside the impact identifier rules.';
  }
  for(const other of items){
    if(other===item) continue;
    proposal.excludedIds.push(other.id);
    var name=other.column?.before?.name||other.column?.after?.name||other.key?.detail;
    proposal.excluded.push(other.id+' · '+other.group.name+(name?' · '+name:'')+' · '+other.verdict);
  }
  if(!modified&&column?.changes?.length) proposal.excluded.unshift('Other changes on this column · '+column.changes.map(c=>c.attribute).join(', '));
  if(original?.issue||column?.after?.issue) proposal.excluded.unshift('Unverified column attributes');
  return proposal;
}

function comparisonCoverage(side:ComparisonSnapshot){
  return {columns:side.complete,keys:!!side.keysComplete,completeInventories:Array.from(side.completeSchemas,assessmentName),
    tables:side.tables.size,partialInventory:[...side.tables.values()].some(t=>!side.completeSchemas.has(t.schema))};
}

function partialComparison(review:SchemaReview):boolean {
  return !!review.counts.gaps||[review.before,review.after].some(side=>
    !side.complete||!side.keysComplete||comparisonCoverage(side).partialInventory);
}

/* Export an allowlist of declaration facts. Raw snapshots, literal defaults,
   filenames, diagnostic messages and consumer documents stay in the tab. */
function comparisonAssessment(review:SchemaReview,decisions:RenameReview,revision:number,impact?:ComparisonImpactSummary){
  if(review.blocked) throw new Error('Resolve the blocked comparison before exporting.');
  function range(side:'Before'|'After',span?:SourceSpan){
    return span?{side,revision,start:span.start,end:span.end}:null;
  }
  function endpoint(side:'Before'|'After',table?:ComparisonTable,column?:ComparisonColumn,keys?:DeclaredKey[]){
    if(!table) return null;
    return {table:assessmentName(table.name),tableRange:range(side,table.span),
      column:assessmentName(column?.name),ordinal:column?.ordinal,columnRange:range(side,column?.declaration),
      nameRange:range(side,column?.span),unverified:!!(column?.issue||table.issue),
      keys:keys?.map(k=>({kind:k.kind,origin:k.origin,name:assessmentName(k.name),columns:k.columns.map(assessmentName),
        directions:k.directions,unique:k.unique,target:assessmentName(k.target),remote:k.remote?.map(assessmentName),
        implicit:k.implicit,onDelete:k.onDelete,onUpdate:k.onUpdate,deferral:k.deferral,
        unverified:!!k.issue,range:range(side,k.span)}))};
  }
  function decision(d:SchemaRename){
    return {from:assessmentName(d.from),to:assessmentName(d.to),column:assessmentName(d.column),replacement:assessmentName(d.replacement)};
  }
  var changes=comparisonChanges(review).map(function(item){
    var {id,group,column,key,verdict}=item;
    var facets=column?.changes?.map(c=>({attribute:c.attribute,
      before:c.before?(c.attribute==='Default'?'Present (redacted)':c.before.value):'Unspecified',
      after:c.after?(c.attribute==='Default'?'Present (redacted)':c.after.value):'Unspecified',
      beforeRange:range('Before',c.before?.span),afterRange:range('After',c.after?.span)}));
    return {id,kind:column?'Column':key?(key.before[0]||key.after[0]).kind:'Table',verdict,
      before:endpoint('Before',group.before,column?.before,key?.before),
      after:endpoint('After',group.after,column?.after,key?.after),facets,
      detail:key?.verdict==='Review'?'Unverified key coverage':key?.detail,
      unverified:!!(group.issue||column?.before?.issue||column?.after?.issue||
        ['Review','Case conflict','Only in Before','Only in After'].includes(verdict))};
  });
  const current=impact?.revision===revision?impact:undefined;
  const checked=current?.narrowing||current?.nullability;
  return {format:'sql-cartographer-comparison',version:checked?2:1,revision,direction:'Before → After',scope:'Full comparison · Same database',
    dialect:review.before.dialect,completion:partialComparison(review)?'partial':'complete',
    coverage:{before:comparisonCoverage(review.before),after:comparisonCoverage(review.after)},counts:review.counts,
    decisions:{confirmed:decisions.confirmed.map(decision),rejected:decisions.rejected.map(decision)},changes,
    impact:current?{...current,scope:'Selected change only · Before with unchanged consumers',
      excluded:changes.filter(c=>c.id!==current.changeId).map(c=>c.id),
      excludedFacets:changes.find(c=>c.id===current.changeId)?.facets?.map(c=>c.attribute)
        .filter(attribute=>attribute!==checked?.attribute)||[]}:null,
    limitations:['Supplied declarations and confirmed coverage only. No combined After assessment.',
      'Ranges are zero-based UTF-16 offsets with exclusive ends. Missing declarations have no token range.',
      'Names may be sensitive. Unsafe names and default literals are omitted.']};
}

function comparisonMarkdown(report:ReturnType<typeof comparisonAssessment>):string {
  var lines=['# Schema comparison','',report.direction+' · '+report.dialect+' · '+report.completion+' · revision '+report.revision,
    report.scope,'',...report.limitations,'','## Coverage and counts',''];
  for(const [side,coverage] of Object.entries(report.coverage)){
    lines.push('- '+side+' · '+coverage.tables+' tables · columns '+coverage.columns+' · keys '+coverage.keys+
      ' · complete inventories '+(coverage.completeInventories.join(', ')||'none'));
  }
  for(const [name,total] of Object.entries(report.counts)) lines.push('- '+name+' · '+total);
  lines.push('','## Decisions','');
  for(const [action,items] of Object.entries(report.decisions)){
    for(const d of items) lines.push('- '+action+' · '+d.from+(d.column?'.'+d.column:'')+' → '+d.to+(d.replacement?'.'+d.replacement:''));
  }
  if(report.impact) lines.push('','## Selected change only','',report.impact.changeId+' · '+report.impact.operation,
    '', '```json',JSON.stringify(report.impact,null,2),'```');
  lines.push('','## Differences','');
  for(const c of report.changes){
    lines.push('### '+c.id+' · '+c.kind+' · '+c.verdict+(c.unverified?' · Unverified':''),'');
    for(const [side,entry] of [['Before',c.before],['After',c.after]] as const){
      var span=entry?.columnRange||entry?.tableRange;
      lines.push('- '+side+' · '+(entry?entry.table+(entry.column?'.'+entry.column:''):'No declaration')+
        (span?' · ['+span.start+', '+span.end+')':''));
    }
    if(c.detail) lines.push('- '+c.detail);
    for(const f of c.facets||[]) lines.push('- '+f.attribute+' · '+f.before+' → '+f.after);
    if(c.facets?.length||c.before?.keys||c.after?.keys){
      lines.push('','```json',JSON.stringify({before:c.before?.keys,after:c.after?.keys,facets:c.facets},null,2),'```');
    }
    lines.push('');
  }
  return lines.join('\n');
}
