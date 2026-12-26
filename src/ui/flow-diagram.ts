/* sql-cartographer v3.2.0 — flow diagram rendering and viewport.
   This view decorates the existing semantic graph; it never analyses or
   changes graph data. Page-specific navigation remains with the controller. */
interface FlowDiagramViewport {
  scale: number;
  panX: number;
  panY: number;
}

interface FlowDiagramRenderer {
  render(id: string, source: string): Promise<{svg: string}>;
}

type FlowDiagramNodeAction = (node: GraphNode, event: Event) => void;
type FlowDiagramSourceAction = (span: SourceSpan) => void;

function flowDiagramConstrainScale(fit: number,
                                   mode: 'reading' | 'overview'='reading'): number {
  if(!Number.isFinite(fit)||fit<=0) return 1;
  return Math.min(1,mode==='overview'?fit:Math.max(0.93,fit));
}

function flowDiagramApply(stage: HTMLElement, view: FlowDiagramViewport): void {
  stage.style.transform='translate('+view.panX+'px,'+view.panY+'px) scale('+view.scale+')';
}

function flowDiagramCloneForExport(svg: SVGSVGElement): SVGSVGElement {
  var clone=svg.cloneNode(true) as SVGSVGElement;
  Array.prototype.forEach.call(clone.querySelectorAll(
    '.flow-node-selected,.flow-node-muted,.flow-edge-connected,.flow-edge-muted'),
    function(element:Element){
      element.classList.remove('flow-node-selected','flow-node-muted',
        'flow-edge-connected','flow-edge-muted');
    });
  Array.prototype.forEach.call(clone.querySelectorAll('.node'),function(element:Element){
    element.classList.remove('find-match');
    element.removeAttribute('data-selected');
    element.removeAttribute('aria-pressed');
    element.removeAttribute('tabindex');
    element.removeAttribute('role');
  });
  clone.querySelectorAll('[data-edge-index]').forEach(path=>{path.removeAttribute('data-edge-index');});
  return clone;
}

function flowDiagramFit(stage: HTMLElement, canvas: HTMLElement,
                        view: FlowDiagramViewport,
                        mode: 'reading' | 'overview'='reading'): void {
  stage.style.transform='none';
  view.scale=1; view.panX=0; view.panY=0;
  var svg=stage.querySelector('svg');
  if(!svg){ flowDiagramApply(stage,view); return; }
  var drawing=svg.getBoundingClientRect(), frame=canvas.getBoundingClientRect();
  var width=drawing.width||svg.viewBox.baseVal.width||1;
  var height=drawing.height||svg.viewBox.baseVal.height||1;
  var fit=Math.min(1,Math.max(1,frame.width-40)/width,
    Math.max(1,frame.height-40)/height);
  view.scale=flowDiagramConstrainScale(fit,mode);
  // Stage padding scales with the SVG. Centre each axis independently so
  // a tall chart can still use the available horizontal space.
  const offsetX=(drawing.left-frame.left)*view.scale;
  const offsetY=(drawing.top-frame.top)*view.scale;
  view.panX=(frame.width-width*view.scale)/2-offsetX;
  view.panY=(frame.height-height*view.scale)/2-offsetY;
  if(mode==='reading'){
    const entry=svg.querySelector('.node')?.getBoundingClientRect();
    if(width*view.scale>frame.width-40){
      view.panX=entry?frame.width/2-(entry.left+entry.width/2-frame.left)*view.scale:0;
    }
    if(height*view.scale>frame.height-40){
      view.panY=entry?Math.min(0,frame.height/2-(entry.top+entry.height/2-frame.top)*view.scale):0;
    }
  }
  flowDiagramApply(stage,view);
}

function flowDiagramHighlightSource(sql: HTMLTextAreaElement, gutter: HTMLElement,
                                    span?: SourceSpan | null): void {
  if(!span||span.start===undefined||span.end===undefined) return;
  diagnosticSelectSource(sql,gutter,span);
}

function flowDiagramFindNode(element: Element, graph: Graph): GraphNode | null {
  const match=/^flowchart-(.+)-\d+$/.exec(element.id);
  const id=match?match[1]:element.id;
  return graph.nodes.find(node=>node.id===id)||null;
}

function flowDiagramAttachNodes(stage: HTMLElement, graph: Graph,
                                onAction: FlowDiagramNodeAction, elements?:Map<string,Element>): void {
  // Mermaid numbers parallel edges per ordered pair in declaration order.
  const counts=new Map<string,number>();
  const paths=new Map<string,number>();
  graph.edges.forEach(({from,to},index)=>{
    const pair='L-'+from+'-'+to+'-';
    const ordinal=counts.get(pair)||0;
    paths.set(pair+ordinal,index);
    counts.set(pair,ordinal+1);
  });
  stage.querySelectorAll('.edgePaths path,.flowchart-link').forEach(path=>{
    const index=paths.get(path.id);
    if(index!==undefined) path.setAttribute('data-edge-index',String(index));
  });
  Array.prototype.forEach.call(stage.querySelectorAll('.node'),function(element: Element){
    var node=flowDiagramFindNode(element,graph);
    if(!node) return;
    elements?.set(node.id,element);
    var selectedNode:GraphNode=node;
    element.setAttribute('data-provenance',selectedNode.provenance||'source');
    if(selectedNode.source){
      element.setAttribute('data-source-start',String(selectedNode.source.start));
      element.setAttribute('data-source-end',String(selectedNode.source.end));
    }
    if(selectedNode.objectId) element.setAttribute('data-object-id',selectedNode.objectId);
    element.setAttribute('tabindex','0');
    element.setAttribute('role','button');
    element.setAttribute('aria-label','Select diagram step: '+selectedNode.text);
    element.setAttribute('aria-pressed','false');
    element.addEventListener('click',function(event){
      event.stopPropagation(); onAction(selectedNode,event);
    });
    element.addEventListener('keydown',function(event: Event){
      var keyEvent=event as KeyboardEvent;
      if(keyEvent.key==='Enter'||keyEvent.key===' '){
        keyEvent.preventDefault(); onAction(selectedNode,event);
      }
    });
  });
}

function flowDiagramEdgeForElement(element: Element, graph: Graph): GraphEdge | null {
  const index=element.getAttribute('data-edge-index');
  return index===null?null:graph.edges[Number(index)]||null;
}

function flowDiagramSetFocus(stage: HTMLElement, graph: Graph,
                             selectedId: string | null, trail?:EstateSlice): void {
  var relatedNodes: Record<string, 1>={};
  if(selectedId){
    relatedNodes[selectedId]=1;
    (graph.edges||[]).forEach(function(edge){
      if(edge.from===selectedId||edge.to===selectedId){
        relatedNodes[edge.from]=1; relatedNodes[edge.to]=1;
      }
    });
  }
  Array.prototype.forEach.call(stage.querySelectorAll('.node'),function(element: Element){
    var node=flowDiagramFindNode(element,graph);
    if(!node) return;
    var selected=node.id===selectedId;
    element.classList.toggle('flow-node-selected',selected);
    element.classList.toggle('flow-node-muted',!!selectedId&&!relatedNodes[node.id]&&!trail?.trailIds.has(node.id));
    element.setAttribute('data-selected',String(selected));
    element.setAttribute('aria-pressed',String(selected));
  });
  Array.prototype.forEach.call(stage.querySelectorAll('.edgePath,.edgePaths path,.flowchart-link'),function(element: Element){
    var edge=flowDiagramEdgeForElement(element,graph);
    const pinned=trail?.trailEdges.has(trail.edges[Number(element.getAttribute('data-edge-index'))]);
    var connected=!!(selectedId&&edge&&(pinned||edge.from===selectedId||edge.to===selectedId));
    element.classList.toggle('flow-edge-connected',connected);
    element.classList.toggle('flow-edge-muted',!!selectedId&&!connected);
  });
}

function flowDiagramFrameFocus(stage: HTMLElement, canvas: HTMLElement,
                               view: FlowDiagramViewport, graph: Graph,
                               selectedId: string, inspector?: HTMLElement): void {
  var related:Record<string,1>={};
  related[selectedId]=1;
  (graph.edges||[]).forEach(function(edge){
    if(edge.from===selectedId||edge.to===selectedId){
      related[edge.from]=1; related[edge.to]=1;
    }
  });
  /* Measure before the frame transform so repeated selections do not compound
     offsets or scale. A 93% floor keeps the default 13px labels at 12px. */
  stage.style.transform='none';
  var focusRects:DOMRect[]=[];
  Array.prototype.forEach.call(stage.querySelectorAll('.node'),function(element:Element){
    var node=flowDiagramFindNode(element,graph);
    if(!node||!related[node.id]) return;
    focusRects.push(element.getBoundingClientRect());
  });
  if(!focusRects.length){flowDiagramApply(stage,view);return;}
  var bounds=focusRects.reduce(function(current,rect){
    return {left:Math.min(current.left,rect.left),right:Math.max(current.right,rect.right),
      top:Math.min(current.top,rect.top),bottom:Math.max(current.bottom,rect.bottom)};
  },{left:focusRects[0].left,right:focusRects[0].right,
    top:focusRects[0].top,bottom:focusRects[0].bottom});
  var frame=canvas.getBoundingClientRect(), width=Math.max(1,bounds.right-bounds.left),
      height=Math.max(1,bounds.bottom-bounds.top);
  var availableRight=frame.right;
  if(inspector&&!inspector.hidden){
    var inspectorLeft=inspector.getBoundingClientRect().left;
    var candidateRight=Math.min(frame.right,inspectorLeft-12);
    if(candidateRight-frame.left>120) availableRight=candidateRight;
  }
  var focusCenterX=(frame.left+availableRight)/2;
  var focusWidth=Math.max(1,availableRight-frame.left);
  view.scale=flowDiagramConstrainScale(Math.min(1,(focusWidth*0.84)/width,
    (frame.height*0.72)/height),'reading');
  view.panX=focusCenterX-frame.left-((bounds.left+bounds.right)/2-frame.left)*view.scale;
  view.panY=frame.height/2-((bounds.top+bounds.bottom)/2-frame.top)*view.scale;
  flowDiagramApply(stage,view);
}

function flowDiagramRenderLegend(panel: HTMLDetailsElement, target: HTMLElement,
                                 graph: Graph | null): void {
  target.textContent='';
  var nodes=graph&&graph.nodes?graph.nodes:[], edges=graph&&graph.edges?graph.edges:[];
  var provenances:Record<string,1>={}, kinds:Record<string,1>={};
  nodes.forEach(function(node){provenances[node.provenance||'source']=1;});
  edges.forEach(function(edge){kinds[edge.kind||'dependency']=1;});
  var provenanceNames:Record<string,string>={
    source:'From supplied SQL', external:'Referenced object', synthetic:'Generated analysis step'
  };
  var kindNames:Record<string,string>={
    control:'Possible control order', exception:'Possible handler transfer',
    data:'Producer-to-consumer data flow', dependency:'Static object dependency',
    call:'Static invocation'
  };
  function addGroup(title: string, values: Record<string,1>, names: Record<string,string>): void {
    var keys=Object.keys(values);
    if(!keys.length) return;
    var heading=document.createElement('h4');
    heading.textContent=title;
    target.appendChild(heading);
    var list=document.createElement('ul');
    keys.sort().forEach(function(key){
      var item=document.createElement('li');
      var label=document.createElement('strong');
      label.textContent=key;
      item.appendChild(label);
      item.appendChild(document.createTextNode(' · '+(names[key]||'Relationship shown in the graph')));
      list.appendChild(item);
    });
    target.appendChild(list);
  }
  addGroup('Node evidence',provenances,provenanceNames);
  addGroup('Relationship kinds',kinds,kindNames);
  panel.hidden=nodes.length===0&&edges.length===0;
}

function flowDiagramRenderInspector(panel: HTMLElement, graph: Graph, node: GraphNode,
                                    sourceLength: number,
                                    onSource: FlowDiagramSourceAction,
                                    onOpenObject: (() => void) | null,
                                    definition?:ObjectIR): void {
  var doc=panel.ownerDocument;
  var body=doc.getElementById('flow-inspector-body');
  var title=doc.getElementById('flow-inspector-title');
  if(!body||!title) return;
  title.textContent=node.text||node.cls;
  body.textContent='';
  var type=doc.createElement('p');
  type.className='flow-inspector-type';
  type.textContent=definition?[definition.kind,definition.file,definition.id].join(' · '):
    [node.cls,node.provenance||'source'].filter(Boolean).join(' · ');
  body.appendChild(type);

  var evidence=doc.createElement('p');
  evidence.className='flow-inspector-evidence';
  if(node.ambiguous) evidence.textContent=node.reason||'The reference is ambiguous. Check the supplied definitions.';
  else if(node.provenance==='synthetic') evidence.textContent=node.reason
    ?'Generated by SQL Cartographer: '+node.reason
    :'Generated by SQL Cartographer; no source statement is claimed.';
  else if(node.provenance==='external') evidence.textContent=(node.resolution==='verified'||(!node.resolution&&!!node.resolvedName))&&node.resolvedName
    ?'Referenced here; the supplied catalogue resolves it as '+node.resolvedName+'.'
    :node.resolution==='conflict'
      ?'Catalogue entries conflict for this name; the object identity remains uncertain.'
      :node.resolution==='external'
        ?'Referenced here; no supplied definition or catalogue entry verifies its identity.'
        :'Referenced here; its definition is not included in this input.';
  else if(node.resolvedName) evidence.textContent='Resolved as '+node.resolvedName+'.';
  else evidence.textContent='This step comes from the supplied SQL.';
  body.appendChild(evidence);

  var related=(graph.edges||[]).filter(function(edge){
    return edge.from===node.id||edge.to===node.id;
  });
  var heading=doc.createElement('h4');
  heading.textContent='Connections';
  body.appendChild(heading);
  var list=doc.createElement('ul');
  list.className='flow-inspector-connections';
  related.forEach(function(edge){
    var peerId=edge.from===node.id?edge.to:edge.from;
    var peer=(graph.nodes||[]).filter(function(candidate){return candidate.id===peerId;})[0];
    var item=doc.createElement('li');
    var kind=doc.createElement('span');
    kind.className='flow-edge-kind';
    kind.textContent=edge.kind||edge.label||'connection';
    var direction=edge.from===node.id?'to':'from';
    item.appendChild(kind);
    item.appendChild(doc.createTextNode(' '+direction+' '));
    item.appendChild(doc.createTextNode(peer?peer.text:peerId));
    list.appendChild(item);
  });
  if(!related.length){
    var none=doc.createElement('li');
    none.textContent='No connected steps in this view.';
    list.appendChild(none);
  }
  body.appendChild(list);

  var spans=node.sources&&node.sources.length?node.sources:
    node.source?[node.source]:[];
  spans=spans.filter(function(span){
    return Number.isFinite(span.start)&&Number.isFinite(span.end)&&
      span.start>=0&&span.end>span.start&&span.end<=sourceLength;
  });
  var actions=doc.getElementById('flow-source-actions');
  if(actions){
    var actionPanel:HTMLElement=actions;
    actionPanel.textContent='';
    spans.forEach(function(span,index){
      var sourceSpan:SourceSpan=span;
      var button=doc.createElement('button');
      button.type='button'; button.className='btn';
      button.dataset.action='source';
      button.dataset.sourceStart=String(sourceSpan.start);
      button.dataset.sourceEnd=String(sourceSpan.end);
      button.textContent=spans.length>1?'Go to source '+(index+1):'Go to source';
      button.addEventListener('click',function(event){
        event.stopPropagation();
        onSource(sourceSpan);
      });
      actionPanel.appendChild(button);
    });
    if(onOpenObject){
      var open=doc.createElement('button');
      open.type='button'; open.className='btn'; open.textContent='Open object';
      open.dataset.action='object';
      var openObject:() => void=onOpenObject;
      open.addEventListener('click',openObject);
      actionPanel.appendChild(open);
    }
  }
}

function flowDiagramRender(stage: HTMLElement, source: string, graph: Graph,
                           renderer: FlowDiagramRenderer,
                           isCurrent: () => boolean,
                           onRendered: () => void,
                           onError: (message: string) => void): void {
  try{
    renderer.render('flow-'+Date.now(),source).then(function(result){
      if(!isCurrent()) return;
      stage.classList.remove('empty-stage');
      /* Rendered SQL labels stay safe only under Mermaid's strict security
         level. The security suite guards this insertion boundary. */
      stage.innerHTML=result.svg;
      onRendered();
    }).catch(function(error: unknown){
      if(isCurrent()) onError(error instanceof Error?error.message:String(error));
    });
  }catch(error){
    onError(error instanceof Error?error.message:String(error));
  }
}
