/* Structural bounds for one declared parent-to-child equality, assuming
   the supplied keys hold. Never infer population or intent from FK names. */
type RowExpectation = '' | 'exactly' | 'at-most';
type ReviewState = 'proven' | 'possible' | 'unresolved' | 'unsupported';

interface RowFinding {
  rule: 'inclusion' | 'repetition';
  state: ReviewState;
  warning: boolean;
  title: string;
  reason: string;
}

interface JoinReview {
  key?: string;
  expectation: RowExpectation;
  joinType?: QueryJoinType;
  message?: string;
  state?: ReviewState;
  findings: RowFinding[];
  evidence: {label: string; span: SourceSpan}[];
}

function reviewableInteger(column: SchemaColumn): boolean {
  return !!column.explicitNotNull&&!column.nullable&&/^(INT|INTEGER)$/i.test(column.type)&&
    !column.computed&&!column.generated;
}

function reviewJoin(schema: SchemaResult, plan: QueryPlan, expectation: RowExpectation,
                    options: {distinct: boolean; rowLimit: number; grouped: boolean}): JoinReview {
  var result: JoinReview={expectation:expectation,findings:[],evidence:[]};
  function stop(state: ReviewState, message: string, span?: SourceSpan | null): JoinReview {
    result.state=state;
    result.message=message;
    if(span) result.evidence.push({label:'Show declaration',span:span});
    return result;
  }
  const parent=schema.entities.find(function(e){return e.id===plan.fromId;});
  if(!parent||parent.unresolved||plan.problems.length||plan.ambiguities.length){
    return stop('unresolved','Choose an unambiguous path between two declared tables.');
  }
  if(plan.joins.length>1||plan.bridges.length){
    return stop('unsupported','Check one direct join without bridge tables or additional joins.');
  }
  var join=plan.joins[0];
  if(join&&(join.kind!=='declared'||join.predicate||join.selfJoin||!join.reverse||
      join.attachToId!==parent.id||(join.joinType!=='left'&&join.joinType!=='inner'))){
    return stop('unsupported','Pick the parent first and use a declared LEFT or INNER join to its child.');
  }
  var keys=parent.keys.filter(function(k){return k.kind==='pk';});
  if(keys.length!==1) return stop('unresolved','The base table needs one declared primary key.',parent.span);
  var pk=keys[0];
  if(pk.columns.length!==1) return stop('unsupported','Composite primary keys are outside this check.',pk.span);
  var key=parent.name+'.'+pk.columns[0];
  if(!plan.selections.some(function(p){return p.entityId===parent.id&&p.column===pk.columns[0];})){
    return stop('unresolved','Pick '+key+' to identify each result row.',pk.span);
  }
  result.key=key;
  if(!join) return stop('unresolved','Pick a column from a child table to check its join.');
  if(options.grouped||options.distinct||options.rowLimit){
    return stop('unsupported','Aggregates, DISTINCT and row limits can change the final rows. Turn them off to check this join.');
  }
  const child=schema.entities.find(function(e){return e.id===join.entityId;});
  var rel=schema.relationships.find(function(r){return r.id===join.edgeId;});
  if(!child||child.unresolved||!rel||rel.fromId!==parent.id||rel.toId!==child.id||
     rel.resolution!=='exact'||join.resolution!=='exact'){
    return stop('unresolved','The foreign key needs an exact table match. Check schema qualification.',rel?.span);
  }
  if(parent.kind!=='table'||child.kind!=='table'||child===parent||
     join.leftColumns.length!==1||join.rightColumns.length!==1||
     rel.fromColumns.length!==1||rel.toColumns.length!==1){
    return stop('unsupported','Use two distinct tables and one single-column foreign key.',rel.span);
  }
  var fk=join.rightColumns[0];
  var left=parent.columns.find(function(c){return c.name===pk.columns[0];});
  var right=child.columns.find(function(c){return c.name===fk;});
  if(!left||!right||join.leftColumns[0]!==left.name||rel.fromColumns[0]!==left.name||
     rel.toColumns[0]!==fk){
    return stop('unresolved','The complete join pair must match the base primary key and child column exactly.',rel.span);
  }
  var issue=schema.diagnostics.find(function(d){
    return d.code==='schema_duplicate_entity'||d.code==='schema_duplicate_column'||
      d.severity==='error'||d.code==='schema_unparsed_statement';
  });
  if(issue) return stop('unresolved',issue.message,issue.span);
  if(!reviewableInteger(left)||!reviewableInteger(right)){
    return stop('unsupported','Both join columns must explicitly declare INT or INTEGER and NOT NULL.',
      !reviewableInteger(left)?left.span:right.span);
  }
  result.joinType=join.joinType;
  if(!expectation) return result;

  var unique=child.keys.find(function(k){
    return (k.kind==='pk'||k.kind==='unique')&&k.columns.length===1&&k.columns[0]===fk;
  });
  if(!unique&&rel.unique){
    return stop('unresolved','The child key spelling differs from the declared join column.',rel.span);
  }
  var limit=child.reviewLimit||parent.reviewLimit;
  var preserved=join.joinType==='left';
  var required=expectation==='exactly';
  var childKey=child.name+'.'+fk;
  result.evidence.push({label:'Show relationship',span:rel.span},{label:'Show primary key',span:pk.span});
  result.findings.push({
    rule:'inclusion',state:preserved?'proven':'possible',warning:required&&!preserved,
    title:preserved?'All base rows included':required?'Missing rows':'Missing rows (allowed)',
    reason:preserved?'LEFT JOIN keeps unmatched '+parent.name+' rows with NULL child values.':
      'INNER JOIN drops unmatched rows from '+parent.name+'. The foreign key does not require a matching row in '+child.name+'.'
  });
  if(limit){
    result.evidence.push({label:'Show limitation',span:limit});
    result.findings.push({rule:'repetition',state:'unsupported',warning:false,
      title:'Repetition unknown',reason:'A constraint, index or alteration is outside this check. No unconditional match bound is assumed.'});
  } else if(unique){
    result.evidence.push({label:'Show child key',span:unique.span});
    result.findings.push({rule:'repetition',state:'proven',warning:false,
      title:'At most one match',reason:childKey+' is a declared single-column key. Two child rows cannot match the same '+key+'.'});
  } else {
    result.findings.push({rule:'repetition',state:'possible',warning:true,
      title:'Repeated rows',reason:'No single-column key limits '+childKey+'. Two matches would return two rows for the same '+key+'.'});
  }
  return result;
}
