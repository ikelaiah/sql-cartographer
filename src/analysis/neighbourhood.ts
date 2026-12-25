// Summaries and paging are text controls outside the graph. Every slot in
// the layout budget therefore represents an actual object or relationship.
const estateLimits={nodes:60,edges:120,trail:30};
function largeDiagram(nodes:number,edges:number){
  return nodes>estateLimits.nodes||edges>estateLimits.edges;
}

interface EstateStep {id:string; via?:number}
interface EstateCursor {
  trail:EstateStep[];
  position:number;
  filter:string;
  page:number;
}
interface EstateArc {from:string;to:string;label:string}
interface EstatePeer {id:string;edge:number;direction:string}
interface EstateSlice {
  anchor:string;
  trailIds:Set<string>;
  trailEdges:Set<number>;
  ids:string[];
  edges:number[];
  peers:EstatePeer[];
  pages:number;
  neighbours:number;
  links:number;
  start:number;
  end:number;
  scope:string;
}

function estateCursor(id:string):EstateCursor {
  return {trail:[{id}],position:0,filter:'',page:0};
}

// Index the actual drawing input, including external endpoints. Keep original
// edge offsets so parallel relationships never collapse to a single pair.
function estateNeighbourhood(nodes:{id:string;name:string}[],edges:EstateArc[]){
  const names=new Map(nodes.map(node=>[node.id,node.name] as const));
  const adjacent=new Map<string,EstatePeer[]>();
  const roles=new Set<string>();
  function add(anchor:string,id:string,edge:number,direction:string){
    if(!adjacent.has(anchor)) adjacent.set(anchor,[]);
    adjacent.get(anchor).push({id,edge,direction});
  }
  edges.forEach(({from,to,label},i)=>{
    roles.add(label);
    add(from,to,i,label);
    if(from!==to) add(to,from,i,'-'+label);
  });
  const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
  for(const peers of adjacent.values()){
    peers.sort((a,b)=>compare(names.get(a.id),names.get(b.id))||compare(a.id,b.id)||
      compare(a.direction,b.direction)||a.edge-b.edge);
  }

  function project({trail,position,filter,page}:EstateCursor):EstateSlice {
    const anchor=trail[position].id;
    const start=Math.max(0,position-estateLimits.trail+1);
    const end=Math.min(trail.length,start+estateLimits.trail);
    const segment=trail.slice(start,end);
    const pathIds=new Set(segment.map(step=>step.id));
    const pathEdges=new Set(segment.slice(1).map(step=>step.via));
    const groups=new Map<string,EstatePeer[]>();
    let links=0;
    for(const peer of adjacent.get(anchor)||[]){
      const arc=edges[peer.edge];
      if(filter&&peer.direction!==filter&&!(arc.from===arc.to&&filter==='-'+arc.label)) continue;
      if(!groups.has(peer.id)) groups.set(peer.id,[]);
      groups.get(peer.id).push(peer);
      links++;
    }
    // Keep neighbours together unless a single pair exceeds a page. Pinned
    // links already occupy their slots, even outside the active filter.
    const capacity=estateLimits.edges-pathEdges.size;
    let ids=new Set(pathIds), selected=new Set(pathEdges), peers:EstatePeer[]=[];
    let pages=0, visible:Pick<EstateSlice,'ids'|'edges'|'peers'>;
    function flush(){
      if(pages<=page) visible={ids:[...ids],edges:[...selected],peers};
      pages++;
      ids=new Set(pathIds);
      selected=new Set(pathEdges);
      peers=[];
    }
    for(const [id,group] of groups){
      const extra=group.filter(p=>!pathEdges.has(p.edge)).length;
      if((!ids.has(id)&&ids.size===estateLimits.nodes)||
        (peers.length&&selected.size+Math.min(extra,capacity)>estateLimits.edges)) flush();
      for(const peer of group){
        if(!selected.has(peer.edge)&&selected.size===estateLimits.edges) flush();
        ids.add(id);
        selected.add(peer.edge);
        peers.push(peer);
      }
    }
    flush();
    const n=visible.ids.length,e=visible.edges.length;
    const scope='Diagram · '+n+'/'+nodes.length+' objects · '+e+'/'+edges.length+' links · '+
      (nodes.length-n)+' objects and '+(edges.length-e)+' links omitted';
    return {...visible,anchor,pages,trailIds:pathIds,trailEdges:pathEdges,
      neighbours:groups.size-Number(groups.has(anchor)),links,start,end,scope};
  }
  return {names,roles,project};
}
