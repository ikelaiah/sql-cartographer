/* Shared workspace navigation and resizable pane divider.
   Works on any page with a `.wrap` grid and a `#splitter` element between the
   two panes. Pointer, double-click reset, and arrow-key resizing; the width is
   session-only and never persisted. */
(function(){
  if(typeof document==='undefined') return;
  var wrap=document.querySelector('.wrap') as HTMLElement | null;
  var splitter=document.getElementById('splitter');
  if(!wrap||!splitter) return;
  const editor=wrap.querySelector<HTMLTextAreaElement>('.editor textarea');
  const diagramTab=wrap.querySelector<HTMLButtonElement>('.output-head [role="tab"]');
  const header=document.querySelector<HTMLElement>('.top');
  function reveal(target:HTMLElement):void {
    const top=header&&getComputedStyle(header).position==='sticky'?header.offsetHeight:0;
    const pane=target.closest('.pane');
    target.focus({preventScroll:true});
    window.scrollBy(0,pane.getBoundingClientRect().top-top);
  }
  document.getElementById('go-diagram')?.addEventListener('click',()=>{
    diagramTab.click();
    reveal(diagramTab);
  });
  document.getElementById('back-sql')?.addEventListener('click',()=>{
    // Focus can scroll the textarea to the caret even with preventScroll.
    const {scrollTop,scrollLeft}=editor;
    reveal(editor);
    editor.scrollTop=scrollTop;
    editor.scrollLeft=scrollLeft;
  });
  var MIN_LEFT=240, MIN_RIGHT=260, SPLITTER=7;
  var dragging=false, startX=0, startLeft=0;
  function leftWidth(): number {
    var pane=wrap.querySelector('.pane');
    return pane?pane.getBoundingClientRect().width:0;
  }
  function setLeft(width: number): void {
    var rect=wrap.getBoundingClientRect();
    var max=Math.max(MIN_LEFT,rect.width-MIN_RIGHT-SPLITTER);
    var value=Math.max(MIN_LEFT,Math.min(width,max));
    wrap.style.setProperty('--pane-left',value+'px');
  }
  function reset(): void {
    wrap.style.removeProperty('--pane-left');
  }
  splitter.addEventListener('pointerdown',function(event: PointerEvent){
    if(event.button!==0) return;
    dragging=true;
    startX=event.clientX;
    startLeft=leftWidth();
    splitter.classList.add('active');
    event.preventDefault();
  });
  document.addEventListener('pointermove',function(event: PointerEvent){
    if(!dragging) return;
    setLeft(startLeft+event.clientX-startX);
  });
  var stop=function(): void {
    if(!dragging) return;
    dragging=false;
    splitter.classList.remove('active');
  };
  document.addEventListener('pointerup',stop);
  document.addEventListener('pointercancel',stop);
  splitter.addEventListener('dblclick',reset);
  splitter.addEventListener('keydown',function(event: KeyboardEvent){
    if(event.key==='ArrowLeft'){ event.preventDefault(); setLeft(leftWidth()-24); }
    else if(event.key==='ArrowRight'){ event.preventDefault(); setLeft(leftWidth()+24); }
    else if(event.key==='Home'){ event.preventDefault(); reset(); }
  });
  window.addEventListener('resize',function(){
    // A stacked pane spans the page. Retain the last desktop width.
    const width=wrap.style.getPropertyValue('--pane-left');
    if(splitter.offsetWidth&&width) setLeft(parseFloat(width));
  });
})();
