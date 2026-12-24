type SchemaReview=ReturnType<typeof compareSchemaColumns> extends Generator<void,infer R>?R:never;
interface ComparisonChange {
  id:string;
  group:TableComparison;
  column?:ColumnDifference;
  key?:KeyDifference;
  verdict:string;
}
interface SelectedImpact {
  revision:number;
  changeId:string;
  operation:'drop'|'rename';
  dialect:ImpactDialect;
  table:SchemaEntity;
  column:string|null;
  proposed?:string;
  declaration:SourceSpan;
  excluded:string[];
}
interface ComparisonImpactSummary {
  revision:number;
  changeId:string;
  operation:'drop'|'rename';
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

/* Bind to the original parser spans. Display labels and folded comparison
   names need not match the diagram's spelling or its internal IDs. */
function comparisonProposal(schema:SchemaResult,review:SchemaReview,items:ComparisonChange[],item:ComparisonChange,
                            revision:number):SelectedImpact|string {
  const group=item.group,old=group.before,column=item.column,rename=item.verdict==='Renamed';
  if(review.blocked||!items.includes(item)||schema.text!==review.before.text) return 'Refresh and compare the current Before declaration.';
  if(!old||group.issue||item.key||(!rename&&item.verdict!=='Removed'&&item.verdict!=='Table removed')){
    return 'Impact requires a verified removal or a confirmed table or column rename.';
  }
  var table=schema.entities.find(t=>t.kind==='table'&&!t.unresolved&&t.span.start===old.span.start);
  if(!table) return 'The Before table cannot be resolved in the diagram.';
  var original=column?.before;
  var field=table.columns.find(c=>c.span.start===original?.span.start);
  if(column&&!field) return 'The Before column cannot be resolved in the diagram.';
  var dialect=review.before.dialect||'tsql';
  var proposal:SelectedImpact={revision,changeId:item.id,operation:rename?'rename':'drop',dialect,table,
    column:field?.name??null,declaration:original?.span||old.span,excluded:[]};
  if(rename){
    var span=column?.after?.span||group.after?.nameSpan;
    if(!span) return 'Missing replacement name.';
    proposal.proposed=review.after.text.slice(span.start,span.end);
    if(!impactNewName(proposal.proposed,dialect)) return 'This name is outside the impact identifier rules.';
  }
  for(const other of items){
    if(other===item) continue;
    var name=other.column?.before?.name||other.column?.after?.name||other.key?.detail;
    proposal.excluded.push(other.id+' · '+other.group.name+(name?' · '+name:'')+' · '+other.verdict);
  }
  if(column?.changes?.length) proposal.excluded.unshift('Other changes on this column · '+column.changes.map(c=>c.attribute).join(', '));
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
  return {format:'sql-cartographer-comparison',version:1,revision,direction:'Before → After',scope:'Full comparison · Same database',
    dialect:review.before.dialect,completion:partialComparison(review)?'partial':'complete',
    coverage:{before:comparisonCoverage(review.before),after:comparisonCoverage(review.after)},counts:review.counts,
    decisions:{confirmed:decisions.confirmed.map(decision),rejected:decisions.rejected.map(decision)},changes,
    impact:impact?.revision===revision?{...impact,scope:'Selected change only · Before with unchanged consumers',
      excluded:changes.filter(c=>c.id!==impact.changeId).map(c=>c.id),
      excludedFacets:changes.find(c=>c.id===impact.changeId)?.facets?.map(c=>c.attribute)||[]}:null,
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
