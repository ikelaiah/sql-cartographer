/* sql-cartographer v3.2.0 — ERD page controller.
   Parses schema DDL into the shared schema IR and draws an entity map of
   declared tables, views, and foreign keys. Declared constraints only: this
   page never infers a relationship from query text. */
(function(){
  if(typeof document==='undefined') return;
  var $=function(id: string): any { return document.getElementById(id); };
  var sql=$('erd-sql'), gutter=$('erd-gutter'),
      cardsHost=$('erd-cards'), overlay=$('erd-overlay'), canvas=$('erd-canvas'),
      space=$('erd-space'),
      empty=$('erd-empty'), mermaidOut=$('erd-mermaid-out'),
      inspector=$('erd-inspector'), largeNotice=$('erd-large-notice'),
      compactInput=$('erd-compact');
  var result: SchemaResult | null=null;
  let drawing:SchemaResult|null=null;
  const entitiesById=new Map<string,SchemaEntity>();
  let savedPositions:Record<string,ErdLayoutPosition>={};
  let restoredLayout=false;
  var cardEls: Record<string, HTMLElement>={};
  var adjacency: Record<string, string[]>={};
  var relCounts: Record<string, number>={};
  var selectedId: string | null=null;
  var impact=createImpactView();
  var comparison=createSchemaComparison(impact);
  var pastedJoin=createPastedJoinView(()=>result&&sql.value===result.text?result:null,qbViewReview);
  $('btn-compare').onclick=function(){
    if(result&&sql.value===result.text) comparison.open(result);
  };
  var renderSeq=0;
  var compactMode=false, compactTouched=false;
  var compactBeforeQuery=false;
  var queryPicking=false;
  var queryPickedKeys: Record<string, 1 | undefined>={};

  function queryTeachingNow(): boolean {
    var decoration=typeof window.erdQueryPanelState==='function'
      ?window.erdQueryPanelState():null;
    return !!(decoration&&decoration.active&&decoration.teaching);
  }
  var panning=false, panStartX=0, panStartY=0,
      panStartViewX=0, panStartViewY=0, didPan=false;
  var panOffsetX=0, panOffsetY=0;
  var dragMode: 'pan' | 'card' | null=null, dragCardId: string | null=null,
      dragBaseX=0, dragBaseY=0, dragLastDx=0, dragLastDy=0;
  var cardPositions: Record<string, ErdLayoutPosition>={};
  var cardSizes: Record<string, ErdLayoutSize>={};
  var layoutKind: 'default' | 'auto' | 'manual'='default';
  var layoutOrientation: 'auto' | 'LR' | 'TB'='auto';
  var layoutOrientationUsed: 'LR' | 'TB'='LR';
  var layoutDensity: 'compact' | 'normal' | 'roomy'='normal';
  var layoutBands: string[][][]=[];
  var columnOf: Record<string, number>={};
  var bandOf: Record<string, number>={};
  var pinned: StringSet={};
  var stageWidth=0, stageHeight=0;
  var overlayRaf=0;
  let updatingDiagram=false;
  let drawnWidth=0,drawnHeight=0;

  var refreshHighlight=sqlHighlight(sql);
  function drawGutter(): void {
    if(!gutter||!sql) return;
    refreshHighlight();
    var lines=sql.value.split('\n').length, out='';
    for(var i=1;i<=lines;i++) out+=(i>1?'\n':'')+i;
    gutter.textContent=out; gutter.scrollTop=sql.scrollTop;
  }

  function setStat(id: string, value: number): void {
    var el=$(id); if(el) el.textContent=String(value);
  }

  function showDiagnostics(): void {
    if(!result) return;
    renderDiagnosticPanel($('erd-diagnostic-summary'),$('erd-diagnostics'),
      $('erd-diagnostic-list'),result.diagnostics||[],function(span){
        diagnosticSelectSource(sql,gutter,span);
      });
  }

  function buildCard(entity: SchemaEntity): HTMLElement {
    return erdBuildCard(entity,{
      compact:compactMode,pinned:!!pinned[entity.id],
      relationshipCount:relCounts[entity.id]||0,queryPicking:queryPicking,
      isTeaching:queryTeachingNow,
      isPicked:function(id,column){return !!queryPickedKeys[id+'|'+schemaNormColumn(column)];},
      columnKeys:erdColumnKeys,
      togglePin:function(selected){
        if(pinned[selected.id]){
          delete pinned[selected.id]; layoutStatus('Unpinned '+selected.name+'.');
        } else {
          pinned[selected.id]=1;
          layoutStatus('Pinned '+selected.name+' · Auto arrange keeps this position.');
        }
        return !!pinned[selected.id];
      },
      teachColumn:function(id,column){window.erdQueryPanelTeachColumn(id,column);},
      toggleColumn:function(id,column,checked){window.erdQueryPanelTogglePick(id,column,checked);},
      toggleSelection:function(id){selectEntity(selectedId===id?null:id);}
    });
  }
  function selectEntity(id: string | null,fromFind=false): void {
    if(!fromFind&&found){
      markedRows.get(found.column)?.classList.remove('find-current');
      found=null;
      beforeFind=null;
      erdFind.release();
      neighbourhood.release();
    }
    selectedId=id;
    var related: Record<string, 1>={};
    if(selectedId){
      (adjacency[selectedId]||[]).forEach(function(other){ related[other]=1; });
    }
    Object.keys(cardEls).forEach(function(entityId){
      var card=cardEls[entityId];
      card.classList.toggle('focus',entityId===selectedId);
      card.classList.toggle('related',
        !!selectedId&&entityId!==selectedId&&related[entityId]===1);
      card.classList.toggle('dim',
        !queryPicking&&!!selectedId&&entityId!==selectedId&&related[entityId]!==1&&
        !neighbourhood.trail?.trailIds.has(entityId));
    });
    renderInspector();
    drawOverlay();
  }

  interface ErdHit {entity:SchemaEntity;column?:SchemaColumn}
  let found:ErdHit|null=null;
  let beforeFind:{id:string|null;zoom:number;x:number;y:number;diagram:boolean}|null=null;
  const markedRows=new Map<SchemaColumn,HTMLElement>();
  const markedCards=new Set<HTMLElement>();
  const erdOverview=createEstateView();
  const neighbourhood=createEstateBrowser($('view-erd-diagram'),erdOverview,
    ()=>({zoom:currentZoom(),x:panOffsetX-canvas.scrollLeft,y:panOffsetY-canvas.scrollTop,
      selected:selectedId,positions:{...cardPositions},bands:layoutBands,kind:layoutKind,orientation:layoutOrientationUsed}),
    (slice,camera)=>updateDiagram(()=>{
      Object.assign(savedPositions,cardPositions);
      cardPositions=camera?.positions||{};
      drawing={...result,entities:slice?slice.ids.map(id=>entitiesById.get(id)):[],
        relationships:slice?slice.edges.map(i=>result.relationships[i]):[]};
      drawing.stats=schemaStats(drawing);
      if(camera){
        layoutKind=camera.kind;
        setLayoutGeometry(camera.bands,camera.orientation);
      }else if(restoredLayout){
        layoutKind='manual';
        for(const {id} of drawing.entities){
          if(savedPositions[id]) cardPositions[id]=savedPositions[id];
        }
      }
      selectedId=null;
      renderCards();
      window.erdQueryPanelDecorate?.();
      selectEntity(camera?camera.selected:slice?.anchor||null,true);
      erdFind.repaint();
      if(slice){
        setZoom(camera?.zoom||1);
        if(camera) setCanvasPan(camera.x,camera.y);
        else centreDeclaration(slice.anchor);
      }
      mermaidOut.textContent=slice?'%% '+slice.scope+'\n'+toMermaidER(drawing):
        '%% Choose an object in the overview to draw a neighbourhood. Copy full Mermaid exports the entire schema.';
    }),()=>{
      found=null;
      beforeFind=null;
      erdFind.release();
    });
  function centreDeclaration(id:string,row?:HTMLElement){
    const card=cardEls[id], zoom=currentZoom();
    const y=row?row.getBoundingClientRect().top-card.getBoundingClientRect().top+
      row.offsetHeight*zoom/2:card.offsetHeight*zoom/2;
    let width=canvas.clientWidth,height=canvas.clientHeight;
    if(neighbourhood.active&&!inspector.hidden&&inspector.getBoundingClientRect().top<canvas.getBoundingClientRect().bottom){
      const space=width-inspector.offsetWidth-28;
      if(space>card.offsetWidth*zoom) width=space;
      else height=Math.max(card.offsetHeight*zoom,height-inspector.offsetHeight-24);
    }
    setCanvasPan((width-card.offsetWidth*zoom)/2-card.offsetLeft*zoom,
      height/2-card.offsetTop*zoom-y);
  }
  const erdFind=createDiagramFind<ErdHit>('erd',{
    summary(hits){
      const cards=new Set(hits.map(hit=>hit.entity.id)).size;
      const columns=hits.filter(hit=>hit.column).length;
      return hits.length+(hits.length===1?' hit':' hits')+' · '+cards+(cards===1?' card':' cards')+
        (columns?' · '+columns+(columns===1?' column':' columns'):'');
    },
    mark(hits){
      for(const card of markedCards) card.classList.remove('match');
      markedCards.clear();
      for(const row of markedRows.values()) row.classList.remove('col-match','find-current');
      markedRows.clear();
      for(const {entity,column} of hits){
        const card=cardEls[entity.id];
        if(!card) continue;
        card.classList.add('match');
        markedCards.add(card);
        if(!column||compactMode) continue;
        const row=card.querySelector<HTMLElement>('.erd-cols')?.children[column.ordinal-1] as HTMLElement;
        if(row?.dataset.column===column.name){
          row.classList.add('col-match');
          row.classList.toggle('find-current',found?.column===column);
          markedRows.set(column,row);
        }
      }
    },
    reveal:hit=>updateDiagram(()=>{
      if(!result||sql.value!==result.text) return;
      if(!beforeFind) beforeFind={id:selectedId,zoom:currentZoom(),x:panOffsetX-canvas.scrollLeft,
        y:panOffsetY-canvas.scrollTop,diagram:$('view-erd-diagram').classList.contains('active')};
      tab('diagram');
      if(found?.column) markedRows.get(found.column)?.classList.remove('find-current');
      found=hit;
      neighbourhood.reveal(hit.entity.id,true);
      const row=hit.column&&markedRows.get(hit.column);
      row?.classList.add('find-current');
      selectEntity(hit.entity.id,true);
      centreDeclaration(hit.entity.id,row);
    }),
    restore:()=>updateDiagram(()=>{
      const previous=beforeFind;
      if(!previous) return;
      beforeFind=null;
      found=null;
      neighbourhood.restore();
      selectEntity(previous.id);
      setZoom(previous.zoom);
      setCanvasPan(previous.x,previous.y);
      tab(previous.diagram?'diagram':'mermaid');
    })
  });

  function indexDeclarations(schema:SchemaResult){
    found=null;
    beforeFind=null;
    const items:DiagramFindItem<ErdHit>[]=[];
    const display=(part:string)=>part.includes('.')?'['+part.replace(/\]/g,']]')+']':part;
    for(const entity of schema.entities){
      const parts=entity.nameParts||entity.name.split('.');
      const name=parts.map(display).join('.');
      items.push({value:{entity},name,kind:entity.kind,owner:'',parts});
      for(const column of entity.columns){
        items.push({value:{entity,column},name:name+'.'+display(column.name),kind:'column',
          owner:'',parts:parts.concat(column.name)});
      }
    }
    if(items.length) erdOverview.enable(()=>({
      model:schemaEstate(schema),scope:'Current DDL · tables, views and foreign keys',selectedId,
      reveal(id){
        if(schema!==result||sql.value!==schema.text) return;
        tab('diagram');
        if(neighbourhood.active){
          neighbourhood.reveal(id);
          return;
        }
        selectEntity(id);
        centreDeclaration(id);
      },
      declaration(span){
        if(schema!==result||sql.value!==schema.text||span.start<0||span.end>schema.text.length) return;
        diagnosticSelectSource(sql,gutter,span);
        evidenceTrigger=$('btn-estate');
      }
    }));
    erdFind.set(items,'Current DDL · tables, views and columns',items.length?'':'No declarations');
  }

  function invalidateFind(message:string){
    renderSeq++;
    cancelOverlay();
    erdOverview.invalidate();
    if(neighbourhood.active){
      neighbourhood.reset();
      selectedId=null;
      drawing=null;
      entitiesById.clear();
      savedPositions={};
      cardPositions={};
      dragMode=null;
      dragCardId=null;
      panning=false;
      canvas.classList.remove('dragging');
      cardsHost.replaceChildren();
      overlay.replaceChildren();
      cardEls={};
      inspector.hidden=true;
      inspector.replaceChildren();
      $('btn-erd-copy').textContent='Copy Mermaid';
      mermaidOut.textContent='';
    }
    evidenceTrigger=null;
    if(found) selectEntity(null);
    beforeFind=null;
    erdFind.set([],'Current DDL',message);
  }

  function showFoundDeclaration(schema:SchemaResult,hit:ErdHit){
    const {entity,column}=hit, span=(column||entity).span;
    const actions=document.createElement('div');
    actions.className='find-declaration';
    actions.textContent=column?column.name+' · '+column.type+' ':entity.kind+' ';
    const picker=$('impact-column');
    if(column&&picker) picker.value=column.name;
    if(!entity.unresolved&&span&&span.start>=0&&span.end>span.start&&span.end<=schema.text.length){
      const source=document.createElement('button');
      source.className='btn';
      source.type='button';
      source.textContent='Go to source';
      source.onclick=()=>{
        if(found!==hit||schema!==result||sql.value!==schema.text) return;
        diagnosticSelectSource(sql,gutter,span);
        evidenceTrigger=source;
      };
      actions.append(source);
    }else actions.append('Declaration unavailable');
    inspector.firstElementChild.after(actions);
  }

  /* Keep graph state here; the view builder receives only the selected entity,
     declared relationships, and explicit navigation callbacks. */
  function renderInspector(): void {
    if(!inspector||!result||!drawing) return;
    var selected=selectedId?drawing.entities.filter(function(entity){
      return entity.id===selectedId;
    })[0]:null;
    if(!selected){inspector.hidden=true;inspector.replaceChildren();return;}
    inspector.hidden=false;
    erdRenderInspector(inspector,{
      selected:selected,entities:drawing.entities,relationships:drawing.relationships,
      investigate:function(column){
        if(!result||!result.entities.includes(selected)||selectedId!==selected.id) return;
        if(sql.value!==result.text){
          $('btn-impact').textContent='Refresh DDL first';
          return;
        }
        impact.open(result,selected,column);
      },
      clear:function(){selectEntity(null);},
      select:function(otherId){
        selectEntity(otherId);
        var card=cardEls[otherId];
        if(card&&card.scrollIntoView)
          card.scrollIntoView({block:'nearest',inline:'nearest',behavior:'smooth'});
      }
    });
    if(found&&found.entity===selected) showFoundDeclaration(result,found);
  }
  /* Adjacency and degree are precomputed so selecting a hub table in an
     800-table estate stays O(degree) instead of O(tables × relationships). */
  function renderCards(): void {
    if(!cardsHost||!drawing) return;
    var decoration=typeof window.erdQueryPanelState==='function'
      ?window.erdQueryPanelState():null;
    queryPicking=!!(decoration&&decoration.active);
    queryPickedKeys=(decoration&&decoration.pickedKeys)||{};
    cardsHost.classList.toggle('qb-picking',queryPicking);
    adjacency={};
    relCounts={};
    drawing.relationships.forEach(function(rel){
      (adjacency[rel.fromId]=adjacency[rel.fromId]||[]).push(rel.toId);
      (adjacency[rel.toId]=adjacency[rel.toId]||[]).push(rel.fromId);
      relCounts[rel.fromId]=(relCounts[rel.fromId]||0)+1;
      relCounts[rel.toId]=(relCounts[rel.toId]||0)+1;
    });
    if(!compactTouched&&result.entities.length>150&&!queryPicking){
      compactMode=true;
      if(compactInput) compactInput.checked=true;
    }
    cardsHost.classList.toggle('compact',compactMode);
    if(Object.keys(cardPositions).length){
      var kept: Record<string, ErdLayoutPosition>={};
      drawing.entities.forEach(function(entity){
        if(cardPositions[entity.id]) kept[entity.id]=cardPositions[entity.id];
      });
      cardPositions=kept;
    }
    cardEls={};
    cardSizes={};
    cardsHost.textContent='';
    var frag=document.createDocumentFragment();
    drawing.entities.forEach(function(entity){
      var card=buildCard(entity);
      cardEls[entity.id]=card;
      frag.appendChild(card);
    });
    cardsHost.appendChild(frag);
    if(empty) empty.hidden=drawing.entities.length>0;
    drawing.entities.forEach(function(entity){
      var card=cardEls[entity.id];
      cardSizes[entity.id]={w:card.offsetWidth||260,h:card.offsetHeight||140};
    });
    if(!Object.keys(cardPositions).length&&drawing.entities.length){
      /* First parse of a schema auto-arranges; Reset returns to declaration
         order, and any drag, restore, or import switches to manual. */
      var firstLayout=erdAutoLayout(drawing,cardSizes,
        {orientation:layoutOrientation,density:layoutDensity,pinned:pinnedPositions()});
      applyLayout(firstLayout,'auto');
      layoutStatus('Auto-arranged '+drawing.entities.length+' entities \u00b7 '+
        (firstLayout.crossings||0)+' crossings \u00b7 '+(firstLayout.orientation||'LR')+
        ' \u00b7 Reset layout for declaration order.');
    } else {
      placeMissingEntities();
      applyPositions();
    }
  }

  function applyPositions(): void {
    if(!drawing) return;
    drawing.entities.forEach(function(entity){
      var card=cardEls[entity.id], position=cardPositions[entity.id];
      if(!card||!position) return;
      card.style.left=Math.round(position.x)+'px';
      card.style.top=Math.round(position.y)+'px';
    });
    updateStageBounds();
  }

  function updateStageBounds(): void {
    if(!cardsHost||!drawing) return;
    var maxX=0, maxY=0;
    drawing.entities.forEach(function(entity){
      var position=cardPositions[entity.id];
      if(!position) return;
      var size=cardSizes[entity.id]||{w:260,h:140};
      maxX=Math.max(maxX,position.x+size.w);
      maxY=Math.max(maxY,position.y+size.h);
    });
    stageWidth=maxX+40;
    stageHeight=maxY+40;
    cardsHost.style.width=stageWidth+'px';
    cardsHost.style.height=stageHeight+'px';
    applyZoomLayout();
  }

  /* New or unmatched entities are appended below the current stage instead of
     being stacked on top of existing cards. */
  function placeMissingEntities(): void {
    if(!drawing) return;
    var bottom=0;
    drawing.entities.forEach(function(entity){
      var position=cardPositions[entity.id];
      if(!position) return;
      var size=cardSizes[entity.id]||{w:260,h:140};
      bottom=Math.max(bottom,position.y+size.h);
    });
    var y=bottom?bottom+56:0;
    drawing.entities.forEach(function(entity){
      if(cardPositions[entity.id]) return;
      var size=cardSizes[entity.id]||{w:260,h:140};
      cardPositions[entity.id]={x:0,y:y};
      y+=size.h+56;
    });
  }

  interface ErdBox {
    cx: number; cy: number;
    left: number; top: number; right: number; bottom: number;
  }

  function entityBox(entityId: string, cr: DOMRect): ErdBox | null {
    var el=cardEls[entityId], c=canvas;
    if(!el||!c) return null;
    var r=el.getBoundingClientRect();
    if(!r.width&&!r.height) return null;
    var left=r.left-cr.left+c.scrollLeft, top=r.top-cr.top+c.scrollTop;
    return {left:left,top:top,right:left+r.width,bottom:top+r.height,
            cx:left+r.width/2,cy:top+r.height/2};
  }

  function svgEl(name: string, attrs?: Record<string, string|number>): SVGElement {
    var el=document.createElementNS('http://www.w3.org/2000/svg',name);
    if(attrs) Object.keys(attrs).forEach(function(k){ el.setAttribute(k,String(attrs[k])); });
    return el;
  }

  // Find can open a new neighbourhood, select a column, zoom and pan in
  // one action. Publish the final geometry synchronously, even off screen.
  function updateDiagram(update:()=>void): void {
    if(updatingDiagram){
      update();
      return;
    }
    updatingDiagram=true;
    try{ update(); }
    finally{ updatingDiagram=false; }
    drawOverlay();
  }

  function cancelOverlay(): void {
    if(overlayRaf) cancelAnimationFrame(overlayRaf);
    overlayRaf=0;
  }

  function scheduleOverlay(): void {
    if(updatingDiagram||overlayRaf) return;
    overlayRaf=requestAnimationFrame(function(){
      overlayRaf=0;
      drawOverlay();
    });
  }

  function setLayoutGeometry(bands:string[][][],orientation:'LR'|'TB'): void {
    layoutBands=bands||[];
    layoutOrientationUsed=orientation||'LR';
    columnOf={};
    bandOf={};
    layoutBands.forEach(function(band,bandIndex){
      band.forEach(function(column,columnIndex){
        column.forEach(function(id){
          columnOf[id]=columnIndex;
          bandOf[id]=bandIndex;
        });
      });
    });
  }

  function applyLayout(layout: ErdLayoutResult, kind: 'default' | 'auto' | 'manual'): void {
    cardPositions=layout.positions;
    layoutKind=kind;
    setLayoutGeometry(layout.bands,layout.orientation);
    applyPositions();
    scheduleOverlay();
  }

  function defaultLayout(): void {
    if(!drawing) return;
    pinned={};
    Object.keys(cardEls).forEach(function(id){
      cardEls[id].classList.remove('pinned');
      var pin=cardEls[id].querySelector('.erd-pin');
      if(pin) pin.classList.remove('pinned');
    });
    applyLayout(erdDefaultLayout(drawing,cardSizes),'default');
    layoutStatus('Declaration-order layout \u00b7 pins cleared.');
  }

  function pinnedPositions(): Record<string, ErdLayoutPosition> {
    var positions: Record<string, ErdLayoutPosition>={};
    Object.keys(pinned).forEach(function(id){
      const point=cardPositions[id]||savedPositions[id];
      if(point&&cardEls[id]) positions[id]=point;
    });
    return positions;
  }

  function autoArrange(): void {
    if(!drawing) return;
    var pins=pinnedPositions();
    var layout=erdAutoLayout(drawing,cardSizes,
      {orientation:layoutOrientation,density:layoutDensity,pinned:pins});
    applyLayout(layout,'auto');
    layoutStatus('Auto-arranged '+drawing.entities.length+' entities \u00b7 '+
      (layout.crossings||0)+' crossing'+((layout.crossings||0)===1?'':'s')+
      ' \u00b7 '+(layout.orientation||'LR')+' \u00b7 '+layoutDensity+
      (Object.keys(pins).length?' \u00b7 '+Object.keys(pins).length+' pinned':'')+'.');
  }

  function layoutStatus(text: string): void {
    var el=$('erd-layout-status');
    if(el) el.textContent=text;
  }

  /* Saved layouts are opt-in, versioned, and fingerprint-checked; unmatched
     entities are appended rather than dropped or overlapped. */
  function layoutFile(){
    if(!result||!drawing) return null;
    const positions={...savedPositions,...cardPositions};
    if(neighbourhood.active&&!Object.keys(positions).length){
      layoutStatus('Open a neighbourhood before saving positions.');
      return null;
    }
    return erdLayoutToJSON(result,positions);
  }

  function saveLayoutToBrowser(): void {
    const text=layoutFile();
    if(!text) return;
    var ok=writeErdLayout(text);
    layoutStatus(ok?'Layout saved to this browser.':'Could not save the layout in this browser.');
  }

  function restoreLayoutFromBrowser(): void {
    var raw=readErdLayout();
    if(!raw){ layoutStatus('No layout saved in this browser.'); return; }
    var parsed=erdLayoutFromJSON(raw);
    if(!parsed.file){
      layoutStatus(parsed.diagnostics[0]?parsed.diagnostics[0].message:'Saved layout is unreadable.');
      return;
    }
    applyLayoutFile(parsed.file,'Restored');
  }

  function applyLayoutFile(file: ErdLayoutFile, source: string): void {
    if(!result||!drawing) return;
    var current=erdLayoutFingerprint(result);
    var applied: Record<string, ErdLayoutPosition>={};
    var matched=0;
    result.entities.forEach(function(entity){
      var position=file.positions[entity.id];
      if(position){ applied[entity.id]=position; matched++; }
    });
    if(!matched){
      layoutStatus(source+': no entity ids matched the current schema.');
      return;
    }
    restoredLayout=true;
    savedPositions=applied;
    cardPositions={};
    for(const entity of drawing.entities){
      if(applied[entity.id]) cardPositions[entity.id]=applied[entity.id];
    }
    layoutKind='manual';
    placeMissingEntities();
    applyPositions();
    scheduleOverlay();
    var note=(file.fingerprint&&file.fingerprint!==current)
      ? ' (schema changed since save; unmatched entities were appended)'
      : '';
    layoutStatus(source+': '+matched+' positions applied'+note+'.');
  }

  function exportLayoutFile(): void {
    const text=layoutFile();
    if(!text) return;
    var blob=new Blob([text],{type:'application/json'});
    var url=URL.createObjectURL(blob);
    var anchor=document.createElement('a');
    anchor.href=url;
    anchor.download='sql-cartographer-erd-layout-'+erdLayoutFingerprint(result)+'.json';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(function(){ URL.revokeObjectURL(url); },1000);
    layoutStatus('Layout exported.');
  }

  function importLayoutFile(file: File): void {
    const revision=renderSeq;
    file.text().then(function(text){
      if(revision!==renderSeq) return;
      var parsed=erdLayoutFromJSON(text);
      if(!parsed.file){
        layoutStatus(parsed.diagnostics[0]?parsed.diagnostics[0].message:'Layout file is unreadable.');
        return;
      }
      applyLayoutFile(parsed.file,'Imported');
    },error=>{
      if(revision===renderSeq) layoutStatus('Layout import failed · '+error.message);
    });
  }

  var ERD_MIN_ZOOM=0.02, ERD_MAX_ZOOM=2;

  function currentZoom(): number {
    if(!canvas) return 1;
    var value=parseFloat(canvas.style.getPropertyValue('--erd-zoom'));
    return Number.isNaN(value)?1:value;
  }

  /* Card positions are absolute canvas pixels at 100%; zoom scales the whole
     stage with a transform, so it never reflows while zooming. A spacer
     carries the scaled scroll area. Positive viewport offsets leave space
     before the diagram, so dragging right/down is not clamped at scroll zero. */
  function applyZoomLayout(scrollX: number=canvas?canvas.scrollLeft:0,
                           scrollY: number=canvas?canvas.scrollTop:0): void {
    if(!canvas||!cardsHost||!space) return;
    var zoom=currentZoom();
    var width=Math.ceil(cardsHost.offsetWidth*zoom)+40+panOffsetX;
    var height=Math.ceil(cardsHost.offsetHeight*zoom)+40+panOffsetY;
    cardsHost.style.left=panOffsetX+'px';
    cardsHost.style.top=panOffsetY+'px';
    space.style.width=Math.max(width,canvas.clientWidth+scrollX)+'px';
    space.style.height=Math.max(height,canvas.clientHeight+scrollY)+'px';
  }

  function setCanvasPan(x: number, y: number): void {
    if(!canvas) return;
    panOffsetX=Math.max(0,x); panOffsetY=Math.max(0,y);
    var scrollX=Math.max(0,-x), scrollY=Math.max(0,-y);
    applyZoomLayout(scrollX,scrollY);
    canvas.scrollLeft=scrollX;
    canvas.scrollTop=scrollY;
    scheduleOverlay();
  }

  function setZoom(value: number): void {
    if(!canvas) return;
    var zoom=Math.max(ERD_MIN_ZOOM,Math.min(ERD_MAX_ZOOM,value));
    canvas.style.setProperty('--erd-zoom',String(zoom));
    canvas.classList.toggle('zoomed-out',zoom<0.5);
    var label=$('erd-zoom-val');
    if(label) label.textContent=Math.round(zoom*100)+'%';
    applyZoomLayout();
    scheduleOverlay();
  }

  /* Zoom keeping the point under the cursor fixed. */
  function zoomAt(clientX: number, clientY: number, factor: number): void {
    if(!canvas) return;
    var from=currentZoom();
    var to=Math.max(ERD_MIN_ZOOM,Math.min(ERD_MAX_ZOOM,from*factor));
    if(to===from) return;
    var rect=canvas.getBoundingClientRect();
    var offsetX=clientX-rect.left, offsetY=clientY-rect.top;
    var logicalX=(canvas.scrollLeft+offsetX-panOffsetX)/from;
    var logicalY=(canvas.scrollTop+offsetY-panOffsetY)/from;
    setZoom(to);
    setCanvasPan(offsetX-logicalX*to,offsetY-logicalY*to);
  }

  function zoomBy(factor: number): void {
    if(!canvas) return;
    var rect=canvas.getBoundingClientRect();
    zoomAt(rect.left+canvas.clientWidth/2,rect.top+canvas.clientHeight/2,factor);
  }

  /* Fit the whole estate, or — with a table selected — that table and its
     declared neighbours, so the highlighted entity is immediately readable. */
  function fitView(): void {
    if(!drawing||!canvas) return;
    var ids: string[]=selectedId
      ? [selectedId].concat(adjacency[selectedId]||[])
      : drawing.entities.map(function(entity){ return entity.id; });
    var minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
    // Scrolling the page can move the canvas since the last overlay draw.
    const canvasRect=canvas.getBoundingClientRect();
    ids.forEach(function(id){
      var box=entityBox(id,canvasRect);
      if(!box) return;
      minX=Math.min(minX,box.left);
      minY=Math.min(minY,box.top);
      maxX=Math.max(maxX,box.right);
      maxY=Math.max(maxY,box.bottom);
    });
    if(minX===Infinity) return;
    var pad=40;
    var from=currentZoom();
    var width=maxX-minX+pad*2*from, height=maxY-minY+pad*2*from;
    var to=Math.max(ERD_MIN_ZOOM,Math.min(ERD_MAX_ZOOM,
      from*Math.min(canvas.clientWidth/width,canvas.clientHeight/height)));
    var ratio=to/from;
    var centerX=(minX+maxX)/2-panOffsetX;
    var centerY=(minY+maxY)/2-panOffsetY;
    setZoom(to);
    setCanvasPan(canvas.clientWidth/2-centerX*ratio,
      canvas.clientHeight/2-centerY*ratio);
  }

  /* v2.3.0 — port-anchored orthogonal routing. Edges leave the card at the row
     of the referenced column and travel in the gutter between columns, with a
     per-parent stagger so hub fan-outs read as a bundle. */
  function portOffset(entityId: string, box: ErdBox,
                      columnName: string | undefined): number {
    if(!columnName) return box.cy;
    var card=cardEls[entityId];
    if(!card) return box.cy;
    var rows=card.querySelectorAll('.erd-cols li[data-column]');
    for(var i=0;i<rows.length;i++){
      if(rows[i].getAttribute('data-column')===columnName){
        var rowRect=rows[i].getBoundingClientRect();
        var cardRect=card.getBoundingClientRect();
        return box.top+(rowRect.top+rowRect.height/2-cardRect.top);
      }
    }
    return box.cy;
  }

  var portCache: Record<string, number>={};

  function portAt(entityId: string, box: ErdBox, columnName: string | undefined): number {
    if(!columnName) return box.cy;
    var key=entityId+'|'+columnName;
    if(portCache[key]===undefined){
      portCache[key]=portOffset(entityId,box,columnName);
    }
    return portCache[key];
  }

  function edgeDirection(from: ErdBox, to: ErdBox): 'right' | 'left' | 'down' | 'up' | 'around' {
    if(to.left-from.right>=8) return 'right';
    if(from.left-to.right>=8) return 'left';
    if(to.top-from.bottom>=8) return 'down';
    if(from.top-to.bottom>=8) return 'up';
    return 'around';
  }

  function routeFromPoints(points: Array<{x: number; y: number}>):
      {d: string; labelAt: {x: number; y: number}[]; midAt: {x: number; y: number}} {
    var d='M '+points[0].x+' '+points[0].y;
    for(var i=1;i<points.length;i++) d+=' L '+points[i].x+' '+points[i].y;
    function along(a: {x: number; y: number}, b: {x: number; y: number},
                   distance: number): {x: number; y: number} {
      var dx=b.x-a.x, dy=b.y-a.y;
      var length=Math.sqrt(dx*dx+dy*dy)||1;
      return {x:a.x+dx/length*distance,y:a.y+dy/length*distance};
    }
    var last=points.length-1, middle=Math.floor(last/2);
    return {d:d,
            labelAt:[along(points[0],points[1],16),along(points[last],points[last-1],16)],
            midAt:{x:(points[middle].x+points[middle+1].x)/2,
                   y:(points[middle].y+points[middle+1].y)/2}};
  }

  /* Card-safe routing for auto layouts: every bend travels in the card-free
     gutters between layout columns, or in the horizontal corridor between
     bands, so edge paths cannot cross an entity card. Manual layouts fall
     back to the best-effort router. */
  function structuredRoute(rel: SchemaRelationship, from: ErdBox, to: ErdBox,
                           stagger: number,
                           bandExtents: Array<{left: number[]; right: number[];
                                               top: number; bottom: number}>):
      {d: string; labelAt: {x: number; y: number}[]; midAt: {x: number; y: number}} | null {
    if(layoutOrientationUsed!=='LR'||layoutKind==='manual'||!layoutBands.length){
      return null;
    }
    var bandA=bandOf[rel.fromId], bandB=bandOf[rel.toId];
    if(bandA===undefined||bandB===undefined) return null;
    var colA=columnOf[rel.fromId], colB=columnOf[rel.toId];
    if(colA===undefined||colB===undefined) return null;
    var fromY=portAt(rel.fromId,from,rel.fromColumns[0]);
    var toY=portAt(rel.toId,to,rel.toColumns[0]);
    function rightGutterSafe(ext: {left: number[]; right: number[]},
                             column: number): number {
      var raw=ext.right[column]+24+stagger;
      if(column+1<ext.left.length){
        raw=Math.min(raw,(ext.right[column]+ext.left[column+1])/2);
      }
      return raw;
    }
    var points: Array<{x: number; y: number}>=[];
    if(bandA===bandB){
      var ext=bandExtents[bandA];
      if(!ext) return null;
      if(colB===colA+1){
        var rightGutter=(ext.right[colA]+ext.left[colB])/2+stagger;
        points=[{x:from.right,y:fromY},{x:rightGutter,y:fromY},
                {x:rightGutter,y:toY},{x:to.left,y:toY}];
      } else if(colB===colA-1){
        var leftGutter=(ext.right[colB]+ext.left[colA])/2-stagger;
        points=[{x:from.left,y:fromY},{x:leftGutter,y:fromY},
                {x:leftGutter,y:toY},{x:to.right,y:toY}];
      } else {
        /* Same column or skipped columns: travel in the card-free right
           gutters and use the corridor below the band, so the path never
           crosses an intermediate column or negative canvas space. */
        var bandCorridor=(bandA+1<bandExtents.length)
          ?(ext.bottom+bandExtents[bandA+1].top)/2
          :ext.bottom+24;
        var gutterFrom=rightGutterSafe(ext,colA);
        var gutterTo=rightGutterSafe(ext,colB);
        points=[{x:from.right,y:fromY},
                {x:gutterFrom,y:fromY},
                {x:gutterFrom,y:bandCorridor},
                {x:gutterTo,y:bandCorridor},
                {x:gutterTo,y:toY},
                {x:to.right,y:toY}];
      }
    } else {
      var extA=bandExtents[bandA], extB=bandExtents[bandB];
      if(!extA||!extB) return null;
      var delta=bandB-bandA;
      var gutterA=rightGutterSafe(extA,colA);
      var gutterB=rightGutterSafe(extB,colB);
      if(delta===1||delta===-1){
        var corridorY=delta===1?(extA.bottom+extB.top)/2:(extB.bottom+extA.top)/2;
        points=[{x:from.right,y:fromY},
                {x:gutterA,y:fromY},
                {x:gutterA,y:corridorY},
                {x:gutterB,y:corridorY},
                {x:gutterB,y:toY},
                {x:to.right,y:toY}];
      } else {
        /* Non-adjacent bands: run long horizontal segments only through band
           gaps, connect them with a vertical channel outside all cards. */
        var gapA=delta>0?(extA.bottom+bandExtents[bandA+1].top)/2
                         :(bandExtents[bandA-1].bottom+extA.top)/2;
        var gapB=delta>0?(bandExtents[bandB-1].bottom+extB.top)/2
                         :(extB.bottom+bandExtents[bandB+1].top)/2;
        var outerX=0;
        bandExtents.forEach(function(band){
          band.right.forEach(function(right){ outerX=Math.max(outerX,right); });
        });
        outerX+=40+stagger;
        points=[{x:from.right,y:fromY},
                {x:gutterA,y:fromY},
                {x:gutterA,y:gapA},
                {x:outerX,y:gapA},
                {x:outerX,y:gapB},
                {x:gutterB,y:gapB},
                {x:gutterB,y:toY},
                {x:to.right,y:toY}];
      }
    }
    return routeFromPoints(points);
  }

  function orthogonalRoute(rel: SchemaRelationship, from: ErdBox, to: ErdBox,
                           stagger: number):
      {d: string; labelAt: {x: number; y: number}[]; midAt: {x: number; y: number}} {
    var fromY=portAt(rel.fromId,from,rel.fromColumns[0]);
    var toY=portAt(rel.toId,to,rel.toColumns[0]);
    var direction=edgeDirection(from,to);
    var points: Array<{x: number; y: number}>=[];
    if(direction==='right'||direction==='left'){
      var right=direction==='right';
      var gx=right?(from.right+to.left)/2+stagger
                   :(to.right+from.left)/2-stagger;
      points=[{x:right?from.right:from.left,y:fromY},
              {x:gx,y:fromY},
              {x:gx,y:toY},
              {x:right?to.left:to.right,y:toY}];
    } else if(direction==='down'||direction==='up'){
      var down=direction==='down';
      var gy=down?(from.bottom+to.top)/2+stagger
                  :(to.bottom+from.top)/2-stagger;
      points=[{x:from.cx,y:down?from.bottom:from.top},
              {x:from.cx,y:gy},
              {x:to.cx,y:gy},
              {x:to.cx,y:down?to.top:to.bottom}];
    } else {
      var aroundX=Math.max(from.right,to.right)+30+stagger;
      points=[{x:from.right,y:fromY},
              {x:aroundX,y:fromY},
              {x:aroundX,y:toY},
              {x:to.right,y:toY}];
    }
    return routeFromPoints(points);
  }

  function drawOverlay(): void {
    if(updatingDiagram||!overlay||!canvas||!drawing) return;
    cancelOverlay();
    // Keep the live SVG unchanged while reading card and row rectangles.
    // Inserting each path between reads forces repeated browser layout.
    const routes=document.createDocumentFragment();
    drawnWidth=cardsHost.offsetWidth;
    drawnHeight=cardsHost.offsetHeight;
    var width=Math.max(space?space.scrollWidth:cardsHost.scrollWidth+40,canvas.clientWidth);
    var height=Math.max(space?space.scrollHeight:cardsHost.scrollHeight+40,canvas.clientHeight);
    overlay.setAttribute('width',String(width));
    overlay.setAttribute('height',String(height));
    overlay.setAttribute('viewBox','0 0 '+width+' '+height);
    const canvasRect=canvas.getBoundingClientRect();
    portCache={};
    var boxCache: Record<string, ErdBox | null>={};
    function boxOf(id: string): ErdBox | null {
      if(!(id in boxCache)) boxCache[id]=entityBox(id,canvasRect);
      return boxCache[id];
    }
    var bandExtents: Array<{left: number[]; right: number[];
                            top: number; bottom: number}>=[];
    if(layoutBands.length){
      layoutBands.forEach(function(band){
        var lefts: number[]=[], rights: number[]=[];
        var top=Infinity, bottom=-Infinity;
        band.forEach(function(column,columnIndex){
          var left=Infinity, right=-Infinity;
          column.forEach(function(id){
            var box=boxOf(id);
            if(!box) return;
            left=Math.min(left,box.left);
            right=Math.max(right,box.right);
            top=Math.min(top,box.top);
            bottom=Math.max(bottom,box.bottom);
          });
          lefts[columnIndex]=left===Infinity?0:left;
          rights[columnIndex]=right===-Infinity?0:right;
        });
        bandExtents.push({left:lefts,right:rights,
                          top:top===Infinity?0:top,
                          bottom:bottom===-Infinity?0:bottom});
      });
    }
    var bundleCounts: Record<string, number>={};
    var decoration=typeof window.erdQueryPanelState==='function'
      ?window.erdQueryPanelState():null;
    var queryActive=!!(decoration&&decoration.active);
    var usedEdges=(decoration&&decoration.usedEdges)||{};
    const trail=neighbourhood.trail;
    drawing.relationships.forEach(function(rel,index){
      var from=boxOf(rel.fromId), to=boxOf(rel.toId);
      if(!from||!to) return;
      var inPlan=queryActive&&usedEdges[rel.id]===1;
      var active=!!selectedId||queryActive;
      var connected=queryActive
        ?inPlan
        :(!active||rel.fromId===selectedId||rel.toId===selectedId||trail?.trailEdges.has(trail.edges[index]));
      var dash=rel.resolution==='exact'?'':(rel.resolution==='heuristic'?'7 4':'2 4');
      var color=rel.resolution==='opaque'?'var(--coral)':
        (rel.resolution==='heuristic'?'var(--marigold)':'var(--steel)');
      var bundle=bundleCounts[rel.fromId]||0;
      bundleCounts[rel.fromId]=bundle+1;
      var stagger=(bundle%6)*6;
      var routed: {d: string; labelAt: {x: number; y: number}[]; midAt: {x: number; y: number}};
      if(rel.fromId===rel.toId){
        var startY=portAt(rel.fromId,from,rel.fromColumns[0]);
        var endY=portAt(rel.toId,to,rel.toColumns[0]);
        var loopX=from.right+10+stagger;
        routed={
          d:'M '+from.right+' '+startY+' C '+(loopX+40)+' '+(startY-24)+', '+
            (loopX+40)+' '+(endY+24)+', '+from.right+' '+endY,
          labelAt:[{x:loopX+34,y:startY-12},{x:loopX+34,y:endY+12}],
          midAt:{x:loopX+40,y:(startY+endY)/2}
        };
      } else {
        routed=structuredRoute(rel,from,to,stagger,bandExtents)||
               orthogonalRoute(rel,from,to,stagger);
      }
      var d=routed.d, labelAt=routed.labelAt, midAt=routed.midAt;
      var path=svgEl('path',{d:d,fill:'none',stroke:color,
        'stroke-width':inPlan?3:(active&&connected?2.6:(connected?2:1.4)),
        'stroke-dasharray':dash,
        opacity:queryActive?(inPlan?0.95:0.12):(active?(connected?0.95:0.07):0.95),
        'stroke-linecap':'round','stroke-linejoin':'round'});
      path.setAttribute('data-relationship',rel.id);
      routes.appendChild(path);
      if(!active||connected){
        var leftLabel=rel.optional?'0..1':'1', rightLabel=rel.unique?'1':'N';
        [{text:leftLabel,at:labelAt[0]},{text:rightLabel,at:labelAt[1]}].forEach(function(item){
          var text=svgEl('text',{x:item.at.x,y:item.at.y,fill:color,'font-size':11,
            stroke:'var(--canvas)','stroke-width':3,'paint-order':'stroke',
            'font-family':'ui-monospace,Consolas,monospace',
            opacity:active?(connected?1:0.1):1,
            'text-anchor':'middle','dominant-baseline':'middle'});
          text.textContent=item.text;
          routes.appendChild(text);
        });
      }
      if(active&&connected){
        var label=rel.name||(rel.toColumns.join(',')+ ' \u2192 '+
          (rel.fromColumns.join(',')||'PK'));
        var mid=svgEl('text',{x:midAt.x,y:midAt.y,fill:color,'font-size':10,
          'font-family':'ui-monospace,Consolas,monospace',
          stroke:'var(--canvas)','stroke-width':3,'paint-order':'stroke',
          'text-anchor':'middle','dominant-baseline':'middle'});
        mid.textContent=label;
        routes.appendChild(mid);
      }
    });
    /* At estate zoom the card ring scales away; the overlay is unzoomed, so
       draw the selection highlight here instead. */
    if(selectedId&&currentZoom()<0.5){
      var ring=boxOf(selectedId);
      if(ring){
        routes.appendChild(svgEl('rect',{x:ring.left-5,y:ring.top-5,
          width:ring.right-ring.left+10,height:ring.bottom-ring.top+10,rx:6,
          fill:'none',stroke:'var(--marigold)','stroke-width':2,'stroke-dasharray':'7 5'}));
      }
    }
    /* Tables the declared graph cannot reach get a coral ring that matches
       their problem card in the floating window. */
    if(queryActive&&decoration){
      Object.keys(decoration.problemTables||{}).forEach(function(id){
        var problemRing=boxOf(id);
        if(!problemRing) return;
        routes.appendChild(svgEl('rect',{x:problemRing.left-5,y:problemRing.top-5,
          width:problemRing.right-problemRing.left+10,
          height:problemRing.bottom-problemRing.top+10,rx:6,
          fill:'none',stroke:'var(--coral)','stroke-width':2,'stroke-dasharray':'6 4'}));
      });
    }
    overlay.replaceChildren(routes);
  }

  function render(): void {
    if(scheduleTimer!==null){clearTimeout(scheduleTimer);scheduleTimer=null;}
    drawGutter();
    if(!sql) return;
    impact.invalidate();
    var text=sql.value;
    if(result?.text!==text||comparison.inImpact()) comparison.invalidate();
    $('btn-compare').disabled=false;
    $('btn-compare').textContent='Compare schemas';
    invalidateFind('Refresh DDL first');
    result=parseSchema(text);
    pastedJoin.refresh();
    setStat('erd-tables',result.stats.tables);
    setStat('erd-views',result.stats.views);
    setStat('erd-columns',result.stats.columns);
    setStat('erd-relationships',result.stats.relationships);
    setStat('erd-unresolved',result.stats.unresolved);
    setStat('erd-diagnostic-count',result.diagnostics.length);
    selectedId=null;
    savedPositions={};
    restoredLayout=false;
    entitiesById.clear();
    drawing=result;
    showDiagnostics();
    indexDeclarations(result);
    updateLargeInputNotice();
    if(largeDiagram(result.entities.length,result.relationships.length)){
      cardPositions={};
      for(const entity of result.entities) entitiesById.set(entity.id,entity);
      $('btn-erd-copy').textContent='Copy full Mermaid';
      neighbourhood.open(estateNeighbourhood(result.entities,result.relationships.map(rel=>
        ({from:rel.toId,to:rel.fromId,label:'references'}))));
    }else{
      renderCards();
      renderInspector();
      if(mermaidOut) mermaidOut.textContent=toMermaidER(result);
    }
    if(typeof window.erdQueryPanelSetSchema==='function'){
      window.erdQueryPanelSetSchema(result);
    }
    scheduleOverlay();
  }

  /* Large, exported-estate DDL must not reparse and rebuild hundreds of cards
     on every keystroke: auto-draw pauses above the shared local threshold and
     resumes when the input shrinks or Refresh is pressed. */
  function updateLargeInputNotice(): boolean {
    if(!sql) return false;
    var policy=largeInputPolicy(sql.value.length);
    if(largeNotice){
      largeNotice.hidden=!policy.large;
      if(policy.large){
        largeNotice.textContent='Large DDL ('+policy.length.toLocaleString('en-US')+
          ' characters). Auto-draw is paused — press Refresh (Ctrl+Enter) or edit below '+
          policy.threshold.toLocaleString('en-US')+' characters to resume live updates.';
      }
    }
    return policy.large;
  }

  function schedule(): void {
    invalidateFind('Refresh DDL first');
    pastedJoin.invalidate();
    impact.invalidate();
    comparison.invalidate();
    $('btn-compare').disabled=true;
    $('btn-compare').textContent='Refresh DDL first';
    if(scheduleTimer!==null) clearTimeout(scheduleTimer);
    if(typeof window.erdQueryPanelInvalidate==='function') window.erdQueryPanelInvalidate();
    if(updateLargeInputNotice()) return;
    scheduleTimer=setTimeout(render,220);
  }
  var scheduleTimer: ReturnType<typeof setTimeout> | null=null;

  function tab(which: 'diagram'|'mermaid'): void {
    var views: Record<string, HTMLElement>={diagram:$('view-erd-diagram'),
      mermaid:$('view-erd-mermaid')};
    var tabs: Record<string, HTMLElement>={diagram:$('tab-erd-diagram'),
      mermaid:$('tab-erd-mermaid')};
    Object.keys(views).forEach(function(name){
      var view=views[name], tabEl=tabs[name];
      if(!view||!tabEl) return;
      var active=name===which;
      view.classList.toggle('active',active);
      tabEl.setAttribute('aria-selected',String(active));
    });
    if(which==='diagram') scheduleOverlay();
  }

  function flash(btn: HTMLElement, word: string): void {
    if(!btn) return;
    var old=btn.textContent;
    btn.textContent=word;
    setTimeout(function(){ if(btn.textContent===word) btn.textContent=old; },1400);
  }

  function copyMermaid(): void {
    var text=neighbourhood.active?toMermaidER(result):mermaidOut?.textContent||'';
    var done=function(): void { flash($('btn-erd-copy'),'Copied'); };
    copyText(text,done);
  }

  var evidenceTrigger: HTMLElement | null=null;
  if(sql){
    sql.value='';
    sql.addEventListener('input',drawGutter);
    sql.addEventListener('input',schedule);
    sql.addEventListener('scroll',function(){ if(gutter) gutter.scrollTop=sql.scrollTop; });
    sql.addEventListener('keydown',function(event: KeyboardEvent){
      if(event.key==='Escape'&&erdOverview.backFromSource()){
        event.preventDefault();
        event.stopPropagation();
        evidenceTrigger=null;
        return;
      }
      if(event.key==='Escape'&&evidenceTrigger){
        event.stopPropagation();
        evidenceTrigger.focus();
        evidenceTrigger=null;
      }
      if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){ event.preventDefault(); render(); }
    });
    sql.addEventListener('blur',function(){ evidenceTrigger=null; });
  }
  lessonPickerAttach({
    inputId:'erd-sql',menuId:'guided-lesson-menu',dialogId:'lesson-confirm',
    confirmId:'lesson-confirm-apply',cancelId:'lesson-confirm-cancel',
    closePanelId:'guided-lesson-close',panelId:'guided-lesson-panel',
    titleId:'guided-lesson-title',goalId:'guided-lesson-goal',
    stepsId:'guided-lesson-steps',lessons:SQL_CARTOGRAPHER_LESSONS,
    extraButtons:[
      {id:'btn-erd-sample',createLesson:function(){return {
        id:'advanced-tsql-schema',title:'T-SQL schema sample',
        goal:'Representative T-SQL schema with declared constraints.',
        dialect:'tsql',view:'erd',source:SQL_CARTOGRAPHER_ERD_SAMPLE_TSQL,
        steps:[],showPanel:false};}},
      {id:'btn-erd-sample-db2',createLesson:function(){return {
        id:'advanced-db2-schema',title:'DB2 schema sample',
        goal:'Representative DB2 schema with declared constraints.',
        dialect:'db2',view:'erd',source:SQL_CARTOGRAPHER_ERD_SAMPLE_DB2,
        steps:[],showPanel:false};}}
    ],
    onLoad:function(lesson){
      if(!sql) return;
      if(scheduleTimer!==null){clearTimeout(scheduleTimer);scheduleTimer=null;}
      sql.value=lesson.source;
      sql.setSelectionRange(0,0);
      sql.scrollTop=sql.scrollLeft=0;
      drawGutter(); render(); sql.focus();
    }
  });
  var clear=$('btn-erd-clear');
  if(clear) clear.addEventListener('click',function(){
    if(!sql) return;
    sql.value=''; drawGutter(); render(); sql.focus();
  });
  var draw=$('btn-erd-draw');
  if(draw) draw.addEventListener('click',render);
  var copy=$('btn-erd-copy');
  if(copy) copy.addEventListener('click',copyMermaid);
  var tabDiagram=$('tab-erd-diagram');
  if(tabDiagram) tabDiagram.addEventListener('click',function(){ tab('diagram'); });
  var tabMermaid=$('tab-erd-mermaid');
  if(tabMermaid) tabMermaid.addEventListener('click',function(){ tab('mermaid'); });
  /* ARIA tabs pattern: Arrow Left/Right move between tabs, Home/End jump to
     the ends, and the newly focused tab is selected. */
  function tablistKeys(event: KeyboardEvent): void {
    var order: Array<'diagram' | 'mermaid'>=['diagram','mermaid'];
    var current=event.currentTarget===tabMermaid?1:0;
    var next=-1;
    if(event.key==='ArrowRight') next=(current+1)%order.length;
    else if(event.key==='ArrowLeft') next=(current-1+order.length)%order.length;
    else if(event.key==='Home') next=0;
    else if(event.key==='End') next=order.length-1;
    else return;
    event.preventDefault();
    tab(order[next]);
    var target=order[next]==='diagram'?tabDiagram:tabMermaid;
    if(target) target.focus();
  }
  if(tabDiagram) tabDiagram.addEventListener('keydown',tablistKeys);
  if(tabMermaid) tabMermaid.addEventListener('keydown',tablistKeys);

  // Reveal the whole row when Tab reaches a partially visible checkbox.
  // Scroll only the viewport, leaving saved card coordinates untouched.
  function revealPick(event:Event):void {
    if(!queryPicking||!(event.target instanceof Element)) return;
    if(event.type==='focusin'&&!event.target.matches(':focus-visible')) return;
    const row=event.target.closest('.erd-cols li[data-column]');
    if(!row) return;
    const box=row.getBoundingClientRect(), frame=canvas.getBoundingClientRect();
    const dx=box.left-frame.left, dy=box.top-frame.top;
    canvas.scrollLeft+=dx<0||box.width>canvas.clientWidth?dx:Math.max(0,dx+box.width-canvas.clientWidth);
    canvas.scrollTop+=dy<0?dy:Math.max(0,dy+box.height-canvas.clientHeight);
  }
  cardsHost.addEventListener('focusin',revealPick);
  cardsHost.addEventListener('click',revealPick,true);
  /* Query mode adds column checkboxes to the cards, so it needs a card
     rebuild and a redraw; compact mode is suspended while picking. */
  document.addEventListener('sql-cartographer-query-mode',function(event: Event){
    var modeActive=!!(event as CustomEvent).detail.active;
    if(modeActive&&compactMode){
      compactBeforeQuery=true;
      compactTouched=true;
      compactMode=false;
      if(compactInput) compactInput.checked=false;
    } else if(!modeActive&&compactBeforeQuery){
      compactBeforeQuery=false;
      compactMode=true;
      if(compactInput) compactInput.checked=true;
    }
    if(compactInput) compactInput.disabled=modeActive;
    renderCards();
    if(typeof window.erdQueryPanelDecorate==='function'){
      window.erdQueryPanelDecorate();
    }
    selectEntity(selectedId,true);
    erdFind.repaint();
  });
  /* Query state changes are low-frequency and must be visible immediately;
     animation frames can be starved in headless and off-screen contexts. */
  document.addEventListener('sql-cartographer-query-changed',drawOverlay);

  if(compactInput) compactInput.addEventListener('change',function(){
    compactTouched=true;
    compactMode=!!compactInput.checked;
    renderCards();
    if(layoutKind==='auto'&&drawing) autoArrange();
    else if(layoutKind==='default'&&drawing) applyLayout(erdDefaultLayout(drawing,cardSizes),'default');
    else layoutStatus('Box sizes changed; use Auto arrange to re-pack.');
    erdFind.repaint();
    renderInspector();
    scheduleOverlay();
  });
  var autoArrangeBtn=$('btn-erd-auto-arrange');
  if(autoArrangeBtn) autoArrangeBtn.addEventListener('click',autoArrange);
  var resetLayoutBtn=$('btn-erd-reset-layout');
  if(resetLayoutBtn) resetLayoutBtn.addEventListener('click',defaultLayout);
  var saveLayoutBtn=$('btn-erd-save-layout');
  if(saveLayoutBtn) saveLayoutBtn.addEventListener('click',saveLayoutToBrowser);
  var restoreLayoutBtn=$('btn-erd-restore-layout');
  if(restoreLayoutBtn) restoreLayoutBtn.addEventListener('click',restoreLayoutFromBrowser);
  var forgetLayoutBtn=$('btn-erd-forget-layout');
  if(forgetLayoutBtn) forgetLayoutBtn.addEventListener('click',function(){
    clearErdLayout();
    layoutStatus('Saved layout forgotten.');
  });
  var exportLayoutBtn=$('btn-erd-export-layout');
  if(exportLayoutBtn) exportLayoutBtn.addEventListener('click',exportLayoutFile);
  var importLayoutBtn=$('btn-erd-import-layout');
  var layoutFileInput=$('erd-layout-file-input');
  if(importLayoutBtn&&layoutFileInput) importLayoutBtn.addEventListener('click',function(){
    layoutFileInput.click();
  });
  if(layoutFileInput) layoutFileInput.addEventListener('change',function(){
    var files=Array.prototype.slice.call(layoutFileInput.files||[]);
    if(files.length) importLayoutFile(files[0]);
    layoutFileInput.value='';
  });
  var orientationSelect=$('erd-layout-orientation');
  if(orientationSelect){
    layoutOrientation=orientationSelect.value as 'auto' | 'LR' | 'TB';
    orientationSelect.addEventListener('change',function(){
      layoutOrientation=orientationSelect.value as 'auto' | 'LR' | 'TB';
      if(layoutKind==='auto') autoArrange();
      else layoutStatus('Direction '+layoutOrientation+': press Auto arrange to apply.');
    });
  }
  var densitySelect=$('erd-layout-density');
  if(densitySelect){
    layoutDensity=densitySelect.value as 'compact' | 'normal' | 'roomy';
    densitySelect.addEventListener('change',function(){
      layoutDensity=densitySelect.value as 'compact' | 'normal' | 'roomy';
      if(layoutKind==='auto') autoArrange();
      else layoutStatus('Spacing '+layoutDensity+': press Auto arrange to apply.');
    });
  }
  var unpinAll=$('btn-erd-unpin-all');
  if(unpinAll) unpinAll.addEventListener('click',function(){
    pinned={};
    Object.keys(cardEls).forEach(function(id){
      cardEls[id].classList.remove('pinned');
      var marker=cardEls[id].querySelector('.erd-pin');
      if(marker) marker.classList.remove('pinned');
    });
    layoutStatus('All positions unpinned.');
  });
  var zoomOut=$('erd-z-out');
  if(zoomOut) zoomOut.addEventListener('click',function(){ zoomBy(1/1.15); });
  var zoomIn=$('erd-z-in');
  if(zoomIn) zoomIn.addEventListener('click',function(){ zoomBy(1.15); });
  var zoomFit=$('erd-z-fit');
  if(zoomFit) zoomFit.addEventListener('click',fitView);

  var fileInput=$('erd-file-input');
  var importBtn=$('btn-erd-import');
  if(importBtn&&fileInput) importBtn.addEventListener('click',function(){ fileInput.click(); });
  if(fileInput) fileInput.addEventListener('change',function(){
    var files=Array.prototype.slice.call(fileInput.files||[]);
    if(!files.length) return;
    if(scheduleTimer!==null) clearTimeout(scheduleTimer);
    invalidateFind('Reading files…');
    const ticket=renderSeq;
    Promise.all(files.map(function(file: File){
      return file.text();
    })).then(function(texts: string[]){
      if(!sql||ticket!==renderSeq) return;
      var joined=sql.value.trim();
      texts.forEach(function(text){
        joined=(joined?joined+'\nGO\n':'')+text;
      });
      sql.value=joined; drawGutter(); render();
    }).catch(error=>{
      if(ticket===renderSeq) invalidateFind('Import failed · '+error.message);
    });
    fileInput.value='';
  });

  window.addEventListener('resize',function(){
    applyZoomLayout();
    scheduleOverlay();
  });
  if(typeof ResizeObserver!=='undefined'&&cardsHost){
    new ResizeObserver(function(){
      if(cardsHost.offsetWidth!==drawnWidth||cardsHost.offsetHeight!==drawnHeight) drawOverlay();
    }).observe(cardsHost);
  }

  /* Drag on empty canvas pans; drag on a card moves that card so crowded
     relationships can be separated. Click still selects: a drag shorter than
     the threshold never suppresses the click, and a real drag always does. */
  if(canvas){
    canvas.addEventListener('pointerdown',function(event: PointerEvent){
      didPan=false;
      if(event.button!==0) return;
      var target=event.target as HTMLElement;
      if(target&&target.closest&&target.closest('button,input,select,textarea,a,summary,.qb-float,.erd-inspector')) return;
      var cardEl=target&&target.closest?target.closest('.erd-card') as HTMLElement:null;
      dragMode=cardEl?'card':'pan';
      dragCardId=cardEl?cardEl.getAttribute('data-entity-id'):null;
      panning=true;
      dragLastDx=0; dragLastDy=0;
      panStartX=event.clientX; panStartY=event.clientY;
      panStartViewX=panOffsetX-canvas.scrollLeft;
      panStartViewY=panOffsetY-canvas.scrollTop;
      if(dragMode==='card'&&dragCardId){
        var position=cardPositions[dragCardId]||{x:0,y:0};
        dragBaseX=position.x; dragBaseY=position.y;
        if(cardEl) cardEl.classList.add('moving');
      } else {
        canvas.classList.add('dragging');
      }
    });
    document.addEventListener('pointermove',function(event: PointerEvent){
      if(!panning) return;
      var dx=event.clientX-panStartX, dy=event.clientY-panStartY;
      dragLastDx=dx; dragLastDy=dy;
      if(dragMode==='card'){
        if(Math.abs(dx)>4||Math.abs(dy)>4) didPan=true;
        if(didPan&&dragCardId&&cardEls[dragCardId]){
          var zoom=currentZoom();
          cardPositions[dragCardId]={x:dragBaseX+dx/zoom,y:dragBaseY+dy/zoom};
          applyPositions();
          scheduleOverlay();
        }
        return;
      }
      if(Math.abs(dx)>6||Math.abs(dy)>6) didPan=true;
      if(didPan) setCanvasPan(panStartViewX+dx,panStartViewY+dy);
    });
    var endDrag=function(): void {
      if(!panning) return;
      if(dragMode==='card'&&dragCardId&&didPan){
        layoutKind='manual';
        if(cardEls[dragCardId]) cardEls[dragCardId].classList.remove('moving');
      } else if(dragCardId&&cardEls[dragCardId]){
        cardEls[dragCardId].classList.remove('moving');
      }
      panning=false; dragMode=null; dragCardId=null;
      canvas.classList.remove('dragging');
    };
    document.addEventListener('pointerup',endDrag);
    document.addEventListener('pointercancel',endDrag);
    canvas.addEventListener('click',function(event: MouseEvent){
      if(didPan){ didPan=false; event.stopPropagation(); event.preventDefault(); }
    },true);
    /* Smooth wheel zoom: continuous and cursor-anchored, instead of stepped
       button jumps. Trackpad pinch (ctrl+wheel) works through the same path. */
    canvas.addEventListener('wheel',function(event: WheelEvent){
      event.preventDefault();
      zoomAt(event.clientX,event.clientY,Math.exp(-event.deltaY*0.0015));
    },{passive:false});
  }
  document.addEventListener('keydown',function(event: KeyboardEvent){
    // A hidden modal control can briefly leave the key target on the body.
    if(event.key==='Escape'&&selectedId&&!queryTeachingNow()&&!document.querySelector('dialog[open]')) selectEntity(null);
  });

  if(typeof window.erdQueryPanelInit==='function'){
    window.erdQueryPanelInit({showDeclaration:function(source,span,trigger){
      if(source!==result||sql.value!==source.text){
        window.erdQueryPanelInvalidate();
        return;
      }
      diagnosticSelectSource(sql,gutter,span);
      evidenceTrigger=trigger;
    },focusEntity:function(id: string){
      tab('diagram');
      if(!cardEls[id]) neighbourhood.reveal(id);
      selectEntity(id);
      var card=cardEls[id];
      if(card&&card.scrollIntoView){
        card.scrollIntoView({block:'center',inline:'nearest',behavior:'smooth'});
      }
    }});
  }
  drawGutter();
  render();
  document.documentElement.setAttribute('data-sql-cartographer-ready',String(
    typeof parseSchema==='function'&&typeof toMermaidER==='function'&&
    typeof queryBuildPlan==='function'));
})();

