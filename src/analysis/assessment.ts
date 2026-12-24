/* One ordered index for the list, one-hop graph and exports. A path ID
   identifies a predecessor link. Following first links yields a shortest
   route without enumerating every combination in a diamond or a cycle. */
interface ImpactLink {
  id: string;
  from: number;
  to: number;
  references: ImpactReference[];
}
const IMPACT_ROOT=-1;
const IMPACT_PAGE_SIZE=12;

function impactIndex(result: ImpactResult){
  var direct: number[]=[], downstream: number[]=[], constraints: number[]=[];
  var children=new Map<number,ImpactLink[]>();
  var references=0;
  var incoming=result.findings.map(function(f,index){
    if(f.constraint) constraints.push(index);
    else if(f.distance===1) direct.push(index);
    else downstream.push(index);
    var links: ImpactLink[]=[];
    function connect(from: number,refs: ImpactReference[]): void {
      var link={id:'P'+(index+1)+'.'+(links.length+1),from:from,to:index,references:refs};
      links.push(link);
      var edges=children.get(from)||[];
      edges.push(link);
      children.set(from,edges);
      references+=refs.length;
    }
    if(f.constraint||f.distance===1) connect(IMPACT_ROOT,f.references);
    for(const p of f.parents||[]) connect(p.index,p.references);
    return links;
  });
  var order=direct.concat(downstream,constraints);
  return {order:order,incoming:incoming,children:children,counts:{
    direct:direct.length,downstream:downstream.length,constraints:constraints.length,
    unknown:result.gaps.length,references:references,findings:order.length
  }};
}
type ImpactIndex=ReturnType<typeof impactIndex>;

function impactRoute(index: ImpactIndex,link: ImpactLink): ImpactLink[] {
  var route=[link];
  while(link.from!==IMPACT_ROOT){
    link=index.incoming[link.from][0];
    route.push(link);
  }
  return route.reverse();
}

interface AssessmentContext {
  operation: 'uses' | SelectedImpact['operation'];
  narrowing?:ReturnType<typeof narrowingAssessment>;
  dialect: ImpactDialect;
  table: string;
  column: string | null;
  catalogue: boolean;
}

/* The export has its own allowlist. Inputs, filenames, raw diagnostics,
   catalogue values and embedded commands never cross this boundary. */
function assessmentName(value?: string | null): string | null {
  if(!value) return null;
  if(!/^[A-Za-z_][A-Za-z_0-9. ]*$/.test(value)||
     /\b(password|pwd|secret|token|credentials?|connectionstring|select|insert|update|delete|exec)\b/i.test(value)){
    return '(omitted)';
  }
  return value;
}

function assessmentGap(reason: string): string {
  if(/could not be read/i.test(reason)) return 'Input read failed';
  if(/dynamic|EXEC/i.test(reason)) return 'Dynamic or unresolved call';
  if(/conflict|ambiguous|duplicate/i.test(reason)) return 'Ambiguous identity';
  if(/report|dataset|command|data source/i.test(reason)) return 'Unverified report dependency';
  if(/foreign key|column pairing/i.test(reason)) return 'Unverified constraint';
  if(/declaration|exact source|named column/i.test(reason)) return 'Missing or inexact binding';
  return 'Unsupported syntax or scope';
}

// A narrower column still binds. Distinguish value paths from dependencies
// on a definition, including when only an alternate path carries the value.
function narrowingReason(f: ImpactFinding): string {
  if(f.constraint) return 'Check the byte limits on both sides of this foreign key.';
  if(f.kind==='report') return 'Contains a dependent dataset. No report field failure is established.';
  if(f.effect==='exposure'){
    return f.parents?.some(p=>p.references.some(r=>r.mapped))?
      'Uses a mapped output of the narrowed column. Review the expected width.':
      'Depends on an affected definition. No value mapping to the narrowed column is established.';
  }
  const roles=new Set(f.references.map(r=>r.role));
  const reasons:string[]=[];
  if(roles.has('Insert')||roles.has('Update')) reasons.push('Write target · Check incoming values for possible truncation or rejection.');
  if(roles.has('Assignment input')) reasons.push('Assignment input · Check the receiving expression.');
  if(roles.has('Projection')) reasons.push(f.references.some(r=>r.mapped&&r.output)?
    'Mapped output · Review consumers of this field.':'Projection · Review the expected output width.');
  if(roles.has('Join')||roles.has('Filter')||roles.has('Having')) reasons.push('Comparison · Review assumptions about matching values.');
  if(roles.has('Wildcard')||roles.has('Positional insert')) reasons.push('Review column positions. No individual value mapping is assumed.');
  return reasons.join(' ')||'Review how this reference uses the narrower column.';
}

function assessmentReason(f: ImpactFinding): string {
  if(f.constraint) return 'Declared foreign key pair. No cascade assumed.';
  switch(f.effect){
    case 'comparison': return 'The same reference was checked against both names.';
    case 'exposure': return 'An upstream definition is affected. Availability needs review.';
    case 'retained': return 'The supplied output or object name still resolves.';
    case 'lost': return 'The unchanged consumer loses a binding under the proposed drop.';
    case 'shape': return 'A wildcard or positional insert depends on column shape.';
    default: return 'Direct reference to a supplied declaration.';
  }
}

/* A completed analysis may contain unknowns. A cancelled or blocked job
   has no exportable result. Presentation filters never alter the scope. */
function buildImpactAssessment(result: ImpactResult,index: ImpactIndex,context: AssessmentContext){
  if(result.blocked) throw new Error('Resolve the blocked investigation before exporting.');
  function range(span: SourceSpan){return {start:span.start,end:span.end};}
  function location(item: ImpactFinding | ImpactGap){
    return {sourceId:item.sourceId,space:item.command?'decoded SQL':'source',
      dataset:assessmentName(item.command?.name),commandXml:item.command?range(item.command.xml):null};
  }
  function reference(r: ImpactReference){
    return {role:r.role,span:range(r),column:assessmentName(r.column),
      provenance:r.evidence?'catalogue':'declaration',
      output:r.output&&r.mapped?{name:assessmentName(r.output.name),span:range(r.output)}:null,
      change:r.change?{verdict:r.change.verdict,before:assessmentName(r.change.before),after:assessmentName(r.change.after)}:null};
  }
  var findings=index.order.map(function(i){
    var f=result.findings[i];
    var paths=index.incoming[i].map(function(edge){
      return {id:edge.id,from:edge.from===IMPACT_ROOT?'target':'F'+(edge.from+1),
        references:edge.references.map(reference)};
    });
    return {id:'F'+(i+1),name:assessmentName(f.name),
      keyPairs:f.keyPairs?.map(function(p){return {local:assessmentName(p.local),referenced:assessmentName(p.referenced)};}),
      kind:f.kind||(f.constraint?'constraint':'statement'),group:f.constraint?'constraint':f.distance===1?'direct':'downstream',
      distance:f.distance||1,effect:f.effect,reason:context.narrowing?narrowingReason(f):assessmentReason(f),...location(f),
      paths:paths,alternatePaths:paths.length-1};
  });
  return {
    format:'sql-cartographer-impact',version:context.narrowing?2:1,analysisVersion:1,scope:'full',
    narrowing:context.narrowing,
    completion:result.gaps.length||context.narrowing?.consumerCoverage==='unsupplied'?'incomplete':'complete',
    operation:context.operation,dialect:context.dialect,database:'Same database as DDL',catalogue:context.catalogue,
    target:{table:assessmentName(context.table),column:assessmentName(context.column),
      proposed:assessmentName(result.rename?.after),declaration:result.rename?range(result.rename.declaration):null},
    assumptions:['Only supplied inputs and supported bindings are checked. Consumer SQL stays unchanged.',
      'No execution, cascading changes or report field failures are inferred. Review unresolved uses separately.',
      'Source IDs are local. -1 is DDL, 0 is pasted SQL and positive numbers identify attachments.',
      'Spans are zero-based UTF-16 ranges with exclusive ends. Each path ID denotes one incoming link.',
      'Names and locations may be sensitive. Review before sharing.'],
    coverage:result.coverage.map(function(c){return {sourceId:c.sourceId,status:c.status};}),
    counts:index.counts,findings:findings,
    gaps:result.gaps.map(function(g){return {...location(g),span:range(g.span),reason:assessmentGap(g.reason)};})
  };
}

function impactMarkdown(a: ReturnType<typeof buildImpactAssessment>): string {
  function span(s: SourceSpan): string {return s.start+'–'+s.end;}
  var c=a.counts;
  var lines=['# Change impact assessment','',
    'Format '+a.version+' · Analysis '+a.analysisVersion+' · '+a.scope+' · '+a.completion,'',
    'Operation **'+a.operation+'** · '+a.dialect+' · '+a.database+' · Catalogue '+(a.catalogue?'attached':'absent'),'',
    'Target `'+a.target.table+(a.target.column?'.'+a.target.column:'')+'`'+
      (a.target.proposed?' → `'+a.target.proposed+'`':'')+(a.target.declaration?' · DDL '+span(a.target.declaration):''),'',
    c.findings+' findings · '+c.direct+' direct · '+c.downstream+' downstream · '+c.constraints+' constraints · '+
      c.references+' references · '+c.unknown+' unknown','',
    '## Assumptions and coverage','',...a.assumptions.map(function(s){return '- '+s;})];
  for(const source of a.coverage) lines.push('- Source '+source.sourceId+' · '+source.status);
  if(a.narrowing) {
    const n=a.narrowing;
    lines.push('','## Maximum length reduced','',n.type+' · '+n.before.value+' → '+n.after.value+' '+n.unit,
      '',n.warning,'',n.scope+' · Consumer coverage '+n.consumerCoverage,
      '',n.changeId+' · Revision '+n.revision+' · '+n.attribute+' · Before '+span(n.before)+' · After '+span(n.after),
      'Excluded changes · '+(n.excluded.join(', ')||'none'));
  }
  lines.push('','## Findings','');
  for(const f of a.findings){
    lines.push('### '+f.id+' · `'+(f.name||f.kind)+'`','',
      f.group+' · '+f.effect+' · '+f.distance+' hops · '+f.alternatePaths+' alternate paths','',
      f.reason,'','Source '+f.sourceId+' · '+f.space+(f.commandXml?' · XML '+span(f.commandXml):''),'');
    for(const pair of f.keyPairs||[]) lines.push('- Foreign key `'+pair.local+'` → `'+pair.referenced+'`');
    for(const path of f.paths){
      lines.push('- '+path.id+' · '+path.from+' → '+f.id);
      for(const r of path.references){
        lines.push('  - '+r.role+(r.column?' `'+r.column+'`':'')+' · '+span(r.span)+' · '+r.provenance+
          (r.output?' → `'+r.output.name+'` '+span(r.output.span):'')+
          (r.change?' · '+r.change.verdict+' · `'+r.change.before+'` → `'+r.change.after+'`':''));
      }
    }
    lines.push('');
  }
  if(a.gaps.length) lines.push('## Unknown dependencies','');
  for(const gap of a.gaps) lines.push('- Source '+gap.sourceId+' · '+gap.space+' '+span(gap.span)+
    (gap.commandXml?' · XML '+span(gap.commandXml):'')+' · '+gap.reason);
  return lines.join('\n')+'\n';
}
