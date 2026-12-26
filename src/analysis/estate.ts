/* A read-only view of the supplied definitions. Direction always starts at
   the referencing table or acting SQL unit, independent of layout arrows. */
interface EstateMember {
  id:string;
  name:string;
  kind:string;
  parts:string[];
  origin?:string;
}
interface EstateLink {
  from:string;
  to?:string;
  target:string;
  role:'references'|'reads'|'writes'|'calls';
  declarations:SchemaKey[];
  uses?:SourceSpan[];
  pairs?:string[];
  issue?:string;
}
interface EstateModel {
  members:EstateMember[];
  links:EstateLink[];
}
type EstateGrouping='schema'|'database'|'component';

function schemaEstate(schema:SchemaResult):EstateModel {
  const members:EstateMember[]=[], links:EstateLink[]=[];
  const relationships=new Map(schema.relationships.map(r=>[r.span.start,r] as const));
  const entities=new Map(schema.entities.map(e=>[e.id,e] as const));
  for(const child of schema.entities){
    if(child.unresolved) continue;
    members.push({id:child.id,name:child.name,kind:child.kind,parts:child.nameParts||child.name.split('.')});
    const grouped=new Map<string,EstateLink>();
    for(const key of child.keys.concat(child.additionalForeignKeys||[])){
      const ref=key.referenced;
      if(key.kind!=='fk'||!ref) continue;
      const parent=entities.get(ref.norm);
      const remote=ref.columns.length?ref.columns:parent?.keys.find(k=>k.kind==='pk')?.columns||[];
      // The renderer can collapse keys with different remote columns.
      // Only share evidence when the entire ordered pairing agrees.
      const signature=JSON.stringify([ref.norm,key.columns.map(schemaNormColumn),remote.map(schemaNormColumn)]);
      const same=grouped.get(signature);
      if(same){
        same.declarations.push(key);
        continue;
      }
      const rel=relationships.get(key.span.start);
      const link:EstateLink={from:child.id,target:ref.name,role:'references',declarations:[key]};
      if(rel&&rel.toId===child.id&&rel.resolution==='exact'&&parent&&!parent.unresolved&&
         rel.fromId===parent.id&&parent.kind==='table'&&child.kind==='table'){
        link.to=parent.id;
        link.pairs=rel.toColumns.map((name,i)=>name+' → '+rel.fromColumns[i]);
      }else if(rel?.resolution==='heuristic'){
        link.issue='Name only · possible match '+entities.get(rel.fromId)?.name;
      }else if(entities.get(ref.entityId)?.unresolved){
        link.issue='Missing definition';
      }else if(!ref.entityId&&!parent){
        link.issue='Ambiguous or unresolved reference';
      }else{
        link.issue='No exact relationship with a complete column pairing';
      }
      grouped.set(signature,link);
      links.push(link);
    }
  }
  return {members,links};
}

function dependencyEstate(graph:Graph,objects:ObjectIR[]):EstateModel {
  const definitions=new Map(objects.map(o=>[o.id,o] as const));
  const nodes=new Map(graph.nodes.map(node=>[node.id,node] as const));
  const members:EstateMember[]=[], links:EstateLink[]=[];
  const local=new Set<string>();
  const occurrences=new Map<string,SourceSpan[]>();
  function useKey(id:string,role:string,name:string){
    return JSON.stringify([id,role,name.toUpperCase()]);
  }
  for(const node of graph.nodes){
    const object=node.provenance==='source'&&definitions.get(node.objectId);
    if(!object) continue;
    local.add(node.id);
    for(const statement of object.statements){
      const span=statement.span;
      if(!span||span.start<0||span.end<=span.start||span.end>object.source.length) continue;
      for(const role of ['reads','writes','calls'] as const){
        for(const name of new Set(statement[role])){
          const key=useKey(node.id,role,name);
          if(!occurrences.has(key)) occurrences.set(key,[]);
          occurrences.get(key).push(span);
        }
      }
    }
    members.push({id:node.id,name:object.name,kind:object.kind,origin:object.file+' · '+object.id,
      parts:object.kind==='SCRIPT'?[object.name]:displayNameParts(object.name)});
  }
  for(const edge of graph.edges){
    const role=edge.label;
    if(!local.has(edge.from)||(role!=='reads'&&role!=='writes'&&role!=='calls')) continue;
    const target=nodes.get(edge.to);
    const link:EstateLink={from:edge.from,target:target.lines?.[0]||target.text,role,declarations:[]};
    const original=target.provenance==='external'&&target.objectId||link.target;
    link.uses=occurrences.get(useKey(edge.from,role,original))||[];
    if(local.has(edge.to)) link.to=edge.to;
    else link.issue=target.reason||(target.resolution==='verified'?
      'Catalogue identity only · definition outside this workspace':'External · definition unavailable');
    links.push(link);
  }
  return {members,links};
}

interface EstateGroup {
  key:string;
  name:string;
  ids:string[];
  inside:number;
  outgoing:number;
  incoming:number;
  uncertain:number;
}

function compareEstateMembers(a:EstateMember,b:EstateMember){
  for(const field of ['name','kind','origin','id'] as const){
    if(a[field]!==b[field]) return a[field]<b[field]?-1:1;
  }
  return 0;
}

function indexEstate(model:EstateModel){
  const members=model.members.slice().sort(compareEstateMembers);
  const byId=new Map(members.map(m=>[m.id,m] as const));
  const incident=new Map<string,EstateLink[]>(), neighbours=new Map<string,Set<string>>();
  for(const member of members){
    incident.set(member.id,[]);
    neighbours.set(member.id,new Set());
  }
  let confirmed=0, uncertain=0, declarations=0;
  for(const link of model.links){
    declarations+=link.declarations.length;
    incident.get(link.from).push(link);
    if(!link.to){uncertain++;continue;}
    confirmed++;
    if(link.to===link.from) continue;
    incident.get(link.to).push(link);
    neighbours.get(link.from).add(link.to);
    neighbours.get(link.to).add(link.from);
  }

  // Start at the first sorted member, so input order and grouping do not
  // determine the component labels. A singleton remains a component.
  const component=new Map<string,string>();
  let components=0;
  for(const member of members){
    if(component.has(member.id)) continue;
    const label='Component '+(++components)+' · '+member.name;
    const pending=[member.id];
    component.set(member.id,label);
    while(pending.length){
      for(const next of neighbours.get(pending.pop())){
        if(component.has(next)) continue;
        component.set(next,label);
        pending.push(next);
      }
    }
  }

  function groupBy(mode:EstateGrouping){
    const groups=new Map<string,EstateGroup>(), membership=new Map<string,EstateGroup>();
    for(const member of members){
      const parts=member.parts.slice(0,mode==='database'?-2:-1);
      const key=mode==='component'?component.get(member.id):JSON.stringify(parts);
      const name=mode==='component'?key:parts.length?
        parts.map(p=>p.includes('.')?'['+p.replace(/\]/g,']]')+']':p||'Unspecified').join('.'):
        'Unspecified '+mode;
      if(!groups.has(key)) groups.set(key,{key,name,ids:[],inside:0,outgoing:0,incoming:0,uncertain:0});
      const group=groups.get(key);
      group.ids.push(member.id);
      membership.set(member.id,group);
    }
    let bridges=0;
    for(const link of model.links){
      const source=membership.get(link.from);
      if(!link.to){source.uncertain++;continue;}
      const target=membership.get(link.to);
      if(source===target) source.inside++;
      else {source.outgoing++;target.incoming++;bridges++;}
    }
    return {groups:Array.from(groups.values()),membership,bridges};
  }
  return {members,byId,incident,neighbours,confirmed,uncertain,declarations,components,groupBy};
}

interface EstateOrderGroup {
  members:EstateMember[];
  prerequisites:number[];
  witness:EstateLink[];
}

type EstateFamily='references'|'calls';

// Compute on the complete scoped model, before any grouping, search or
// neighbourhood paging. An unresolved edge cannot close a confirmed path.
function estateOrder(model:EstateModel,family:EstateFamily){
  const members=model.members.slice().sort(compareEstateMembers);
  const rank=new Map(members.map((member,i)=>[member.id,i] as const));
  const outgoing=members.map(():EstateLink[]=>[]);
  const incoming=members.map(():number[]=>[]);
  let confirmed=0,unverified=0,missingSource=0;
  for(const link of model.links){
    if(link.role!==family) continue;
    const from=rank.get(link.from),to=rank.get(link.to);
    if(link.issue||from===undefined||to===undefined){
      unverified++;
      continue;
    }
    outgoing[from].push(link);
    incoming[to].push(from);
    confirmed++;
    if(family==='calls'?!link.uses?.length:!link.declarations.length) missingSource++;
  }
  for(const edges of outgoing){
    edges.sort((a,b)=>rank.get(a.to)-rank.get(b.to));
  }

  // Iterative Kosaraju. Each frame resumes at its next outgoing edge,
  // so a long chain never consumes the JavaScript call stack.
  const seen=new Set<number>(),finished:number[]=[];
  for(let root=0;root<members.length;root++){
    if(seen.has(root)) continue;
    seen.add(root);
    const stack=[{node:root,next:0}];
    while(stack.length){
      const top=stack[stack.length-1];
      const edge=outgoing[top.node][top.next++];
      if(!edge){
        finished.push(top.node);
        stack.pop();
        continue;
      }
      const node=rank.get(edge.to);
      if(!seen.has(node)){
        seen.add(node);
        stack.push({node,next:0});
      }
    }
  }
  const component=new Map<number,number>();
  const parts:number[][]=[];
  while(finished.length){
    const root=finished.pop();
    if(component.has(root)) continue;
    const part:number[]=[],pending=[root];
    component.set(root,parts.length);
    while(pending.length){
      const node=pending.pop();
      part.push(node);
      for(const next of incoming[node]){
        if(component.has(next)) continue;
        component.set(next,parts.length);
        pending.push(next);
      }
    }
    parts.push(part.sort((a,b)=>a-b));
  }

  // Find one closed path through the first member. Ignore a trivial loop
  // in a multi-member component. Keep the actual edges for SQL navigation.
  function witness(part:number[]):EstateLink[]{
    const root=part[0];
    if(part.length===1){
      const loop=outgoing[root].find(edge=>rank.get(edge.to)===root);
      return loop?[loop]:[];
    }
    const via=new Map<number,EstateLink>(),queue=[root];
    for(let head=0;head<queue.length;head++){
      const from=queue[head];
      for(const edge of outgoing[from]){
        const to=rank.get(edge.to);
        if(component.get(to)!==component.get(root)||via.has(to)) continue;
        if(to===root){
          if(from===root) continue;
          const path=[edge];
          for(let at=from;at!==root;at=rank.get(via.get(at).from)) path.push(via.get(at));
          return path.reverse();
        }
        via.set(to,edge);
        queue.push(to);
      }
    }
    throw new Error('Missing return path inside a strongly connected component');
  }

  // The transpose pass discovers dependants first. Reverse its order so
  // every edge between groups points to an earlier prerequisite.
  const position=(node:number)=>parts.length-1-component.get(node);
  const groups:EstateOrderGroup[]=parts.reverse().map((part,i)=>{
    const prerequisites=new Set<number>();
    for(const node of part){
      for(const edge of outgoing[node]){
        const target=position(rank.get(edge.to));
        if(target!==i) prerequisites.add(target);
      }
    }
    return {members:part.map(node=>members[node]),witness:witness(part),
      prerequisites:[...prerequisites].sort((a,b)=>a-b)};
  });
  return {groups,confirmed,unverified,missingSource,cycles:groups.filter(g=>g.witness.length).length};
}
