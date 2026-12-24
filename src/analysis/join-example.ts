/* Synthetic bag model. Values are built from small domains, never from
   user records. Only reviewed integer equalities reach the evaluator. */
type ExampleValue = number | string | null;
type ExampleRow = ExampleValue[];

interface ExampleTable {
  entity: SchemaEntity;
  primary: number;
  foreign: number;
  unique: number[];
  join?: QueryJoinType;
}

interface ExampleFixture {
  inputs: ExampleRow[][];
  output: ExampleRow[];
  owners: number[];
  counts: number[];
}

interface JoinExample {
  status: 'found' | 'unsupported' | 'exhausted' | 'interrupted' | 'inconsistent';
  message: string;
  tried: number;
  tables: ExampleTable[];
  projection: {table: number; column: number; label: string}[];
  fixture?: ExampleFixture;
  compact?: ExampleFixture;
}

const EXAMPLE_ROWS=3;
const EXAMPLE_COLUMNS=24;
const EXAMPLE_BUDGET=600;

/* Positive grammar over existing tokens. The schema reader intentionally
   skips unsupported DDL, so a successful parse alone cannot qualify data. */
function exampleDeclarations(statements: Token[][]): boolean {
  var identifier='[A-Z_][A-Z_0-9]*';
  var table=identifier+'(?: \\. '+identifier+')?';
  var single='\\( '+identifier+' \\)';
  var reference='REFERENCES '+table+'(?: '+single+')?';
  var column=identifier+' (?:INT|INTEGER|TEXT|VARCHAR \\( [1-9][0-9]{0,3} \\))'+
    '(?: NOT NULL| NULL)?(?: PRIMARY KEY| UNIQUE)?(?: (?:CONSTRAINT '+identifier+' )?'+reference+')?';
  var constraint='(?:CONSTRAINT '+identifier+' )?(?:(?:PRIMARY KEY|UNIQUE) '+single+
    '|FOREIGN KEY '+single+' '+reference+')';
  var item=new RegExp('^(?:'+column+'|'+constraint+')$');
  var header=new RegExp('^CREATE TABLE '+table+'$');
  var index=new RegExp('^CREATE UNIQUE INDEX '+identifier+' ON '+table+' '+single+'$');
  return statements.length>0&&statements.every(function(tokens){
    var words=tokens.map(function(t){return t.v.toUpperCase();});
    if(words[2]==='INDEX') return index.test(words.join(' '));
    var start=words.indexOf('(');
    if(start<0||!header.test(words.slice(0,start).join(' '))||words[words.length-1]!==')') return false;
    var items=words.slice(start+1,-1).join(' ').split(' , ');
    return items.length<=EXAMPLE_COLUMNS*2&&items.every(function(value){return item.test(value);});
  });
}

function exampleColumn(entity: SchemaEntity, name: string): number {
  return entity.columns.findIndex(function(c){return c.name===name;});
}

function exampleTable(entity: SchemaEntity, join?: Pick<QueryJoin,'rightColumns'|'attachToId'|'joinType'>): ExampleTable | null {
  if(entity.kind!=='table'||entity.reviewLimit||entity.unresolved||
      entity.columns.length>EXAMPLE_COLUMNS) return null;
  var primary=-1, foreign=-1, unique: number[]=[];
  for(const key of entity.keys){
    if(key.columns.length!==1) return null;
    var column=exampleColumn(entity,key.columns[0]);
    if(column<0) return null;
    if(key.kind==='fk'){
      if(!join||foreign!==-1||join.rightColumns[0]!==key.columns[0]||
          key.referenced?.entityId!==join.attachToId) return null;
      foreign=column;
    } else {
      unique.push(column);
      if(key.kind==='pk'){
        if(primary!==-1) return null;
        primary=column;
      }
    }
  }
  if(join&&foreign===-1) return null;
  if(!join&&primary===-1) return null;
  return {entity:entity,primary:primary,foreign:foreign,unique:unique,join:join?.joinType};
}

function exampleValue(column: SchemaColumn, ordinal: number, key: boolean): ExampleValue {
  if(/^(INT|INTEGER)$/i.test(column.type)) return key?ordinal+1:5000;
  var width=/^VARCHAR\s*\(\s*(\d+)/i.exec(column.type);
  return ['Alice','Bob','Charlie'][ordinal].slice(0,width?Number(width[1]):undefined);
}

function exampleInputs(tables: ExampleTable[], matches: number[][]): ExampleRow[][] {
  return tables.map(function(table,t){
    var rows: ExampleRow[]=[];
    matches[0].forEach(function(_,owner){
      var n=t===0?1:matches[t-1][owner];
      for(var i=0;i<n;i++){
        rows.push(table.entity.columns.map(function(column,c){
          if(c===table.foreign) return owner+1;
          return exampleValue(column,rows.length,table.unique.includes(c));
        }));
      }
    });
    return rows;
  });
}

/* Check the completed instance independently of the match-count template. */
function validExample(tables: ExampleTable[], inputs: ExampleRow[][]): boolean {
  return inputs.length===tables.length&&tables.every(function(table,t){
    var rows=inputs[t];
    if(rows.length>EXAMPLE_ROWS) return false;
    if(!table.unique.every(function(c){
      return new Set(rows.map(function(row){return row[c];})).size===rows.length;
    })) return false;
    return rows.every(function(row){
      if(row.length!==table.entity.columns.length) return false;
      if(t&&!inputs[0].some(function(p){return p[tables[0].primary]===row[table.foreign];})) return false;
      return table.entity.columns.every(function(column,c){
        var value=row[c];
        if(typeof value==='number') return /^(INT|INTEGER)$/i.test(column.type)&&Number.isSafeInteger(value);
        if(typeof value!=='string') return false;
        var width=/^VARCHAR\s*\(\s*(\d+)\s*\)$/i.exec(column.type);
        return /^TEXT$/i.test(column.type)||!!width&&value.length<=Number(width[1]);
      });
    });
  });
}

function evaluateExample(model: JoinExample,inputs: ExampleRow[][]): ExampleFixture {
  var tables=model.tables;
  var output: ExampleRow[]=[], owners: number[]=[], counts: number[]=[];
  inputs[0].forEach(function(parent,owner){
    var tuples: ExampleRow[][]=[[parent]];
    for(var t=1;t<tables.length;t++){
      var table=tables[t];
      var matches=inputs[t].filter(function(child){
        return child[table.foreign]!==null&&child[table.foreign]===parent[tables[0].primary];
      });
      if(!matches.length&&table.join==='left') matches.push(table.entity.columns.map(function(){return null;}));
      var expanded: ExampleRow[][]=[];
      for(const tuple of tuples) for(const row of matches) expanded.push(tuple.concat([row]));
      tuples=expanded;
    }
    counts.push(tuples.length);
    for(const tuple of tuples){
      owners.push(owner);
      output.push(model.projection.map(function(p){return tuple[p.table][p.column];}));
    }
  });
  return {inputs:inputs,output:output,owners:owners,counts:counts};
}

/* Represent child keys by counts per parent. Renaming small integer IDs
   cannot affect these equalities. Three parents and two children give at
   most 4² + 10² + 20² = 516 count combinations. */
function exampleShapes(size: number, unique: boolean): number[][] {
  var shapes: number[][]=[];
  function append(prefix: number[], remaining: number): void {
    if(prefix.length===size){ shapes.push(prefix); return; }
    for(var n=unique?Math.min(1,remaining):remaining;n>=0;n--) append(prefix.concat(n),remaining-n);
  }
  append([],EXAMPLE_ROWS);
  return shapes;
}
// Yield after each batch so the dialog can cancel longer sibling searches.
function* searchJoinExamples(schema: SchemaResult, plan: QueryPlan, expectation: RowExpectation,
                             options: {distinct: boolean; rowLimit: number; grouped: boolean},
                             statements: Token[][], budget=EXAMPLE_BUDGET): Generator<number,JoinExample> {
  var model: JoinExample={status:'unsupported',message:'',tried:0,tables:[],projection:[]};
  var review=reviewJoin(schema,plan,expectation,options);
  if(!expectation||review.message||review.findings.some(function(f){return f.state==='unsupported';})){
    model.message=review.message||'Choose an expectation for a fully supported join first.';
    return model;
  }
  if(schema.diagnostics.length||!exampleDeclarations(statements)){
    model.message='Examples require complete, plain CREATE TABLE declarations with simple integer or text columns and single-column keys.';
    return model;
  }
  var ids=[plan.fromId].concat(plan.joins.map(function(j){return j.entityId;}));
  for(const id of ids){
    var entity=schema.entities.find(function(e){return e.id===id;});
    if(entity&&entity.keys.filter(function(k){return k.kind==='pk';}).length>1){
      model.status='inconsistent';
      model.message=entity.name+' declares more than one primary key. Resolve the conflict before generating rows.';
      return model;
    }
    var table=entity&&exampleTable(entity,plan.joins[model.tables.length-1]);
    if(!table){
      model.message='Use a parent without other foreign keys and one direct foreign key per child. Only simple keys and up to 24 columns per table are supported.';
      return model;
    }
    model.tables.push(table);
  }
  for(const pick of plan.selections){
    var t=ids.indexOf(pick.entityId);
    var c=t<0?-1:exampleColumn(model.tables[t].entity,pick.column);
    if(c<0){ model.message='The selected columns could not be bound exactly.'; return model; }
    model.projection.push({table:t,column:c,label:model.tables[t].entity.name+'.'+pick.column});
  }

  return yield* searchBoundExamples(model,expectation,budget);
}

// Every caller has already bound the exact tables, keys, join types and
// projected positions. Keep the search state private to this invocation.
function* searchBoundExamples(source:JoinExample,expectation:RowExpectation,budget=EXAMPLE_BUDGET):Generator<number,JoinExample> {
  const model={...source};
  var children=model.tables.slice(1);
  var unique=children.map(function(child){return child.unique.includes(child.foreign);});
  var fanout=children.length===2&&unique.every(function(u){return !u;});
  var loss=expectation==='exactly'&&children.some(function(child){return child.join==='inner';});
  var repeat=unique.includes(false);
  // Hold the failure type constant while minimising. For a direct INNER
  // join, prefer a lost and a repeated key with an unchanged total count.
  function witness(matches: number[][]): ExampleFixture | undefined {
    var inputs=exampleInputs(model.tables,matches);
    if(!validExample(model.tables,inputs)) return undefined;
    var fixture=evaluateExample(model,inputs);
    var missing=fixture.counts.includes(0);
    var repeated=fixture.counts.some(function(n){return n>1;});
    if(repeat&&!repeated) return undefined;
    if(!repeat&&(!loss||!missing)) return undefined;
    if(fanout&&!matches[0].some(function(n,i){return n>1&&matches[1][i]>1;})) return undefined;
    if(children.length===1&&loss&&repeat&&(!missing||fixture.output.length!==inputs[0].length)) return undefined;
    return fixture;
  }
  function size(f: ExampleFixture): number {
    return f.inputs.reduce(function(n,rows){return n+rows.length;},0);
  }
  var preferred=fanout?[[2],[3]]:unique.map(function(u){return u?[1,1,1]:[2,0,1];});
  var teaching=witness(preferred);
  for(var n=1;n<=EXAMPLE_ROWS;n++){
    var first=exampleShapes(n,unique[0]);
    var second=children.length===2?exampleShapes(n,unique[1]):[[]];
    for(const a of first) for(const b of second){
      if(model.tried>=budget){
        model.status='interrupted';
        model.message='Search budget reached. The result is inconclusive.';
        return model;
      }
      if(model.tried&&model.tried%64===0) yield model.tried;
      model.tried++;
      var candidate=witness(children.length===2?[a,b]:[a]);
      if(candidate&&(!model.compact||size(candidate)<size(model.compact))) model.compact=candidate;
    }
  }
  if(!model.compact){
    model.status='exhausted';
    model.message='No counterexample found with up to three rows per table. This does not prove correctness.';
    return model;
  }
  model.status='found';
  model.fixture=teaching||model.compact;
  return model;
}
