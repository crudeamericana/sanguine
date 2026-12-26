// Trusted browser renderer; input is host projection, never arbitrary HTML.
export function mountWidget(container,view,document=container.ownerDocument){
 if(!container||!view||typeof view.title!=='string'||!Array.isArray(view.blocks)||view.blocks.length>32)throw Error('invalid view');
 const section=document.createElement('section'),heading=document.createElement('h2');
 heading.textContent=view.title;section.append(heading);
 for(const b of view.blocks){
  if(!b||!['text','value'].includes(b.type)||typeof b.text!=='string')throw Error('invalid block');
  const p=document.createElement('p');
  if(b.type==='value'){if(typeof b.label!=='string')throw Error('invalid label');const strong=document.createElement('strong');strong.textContent=b.label+': ';p.append(strong);}
  const span=document.createElement('span');span.textContent=b.text;p.append(span);section.append(p);
 }
 container.replaceChildren(section);
}
