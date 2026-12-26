const status=document.querySelector('#status'), empty=document.querySelector('#empty'), posts=document.querySelector('#posts'), refresh=document.querySelector('#refresh');
async function load() {
  refresh.disabled=true; posts.replaceChildren(); status.textContent='Checking connection…'; empty.textContent='Waiting for network.';
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),8000);
  try {
    const s=await fetch('./api/status',{signal:controller.signal,cache:'no-store'});
    if(!s.ok || (await s.json()).connected!==true) throw new Error();
    const b=await fetch('./api/board',{signal:controller.signal,cache:'no-store'});
    if(!b.ok) throw new Error();
    const data=await b.json();
    for(const p of data.posts){
      const li=document.createElement('li'), author=document.createElement('strong'), text=document.createElement('p');
      author.textContent=p.author; text.textContent=p.text; li.append(author,text);posts.append(li);
    }
    status.textContent='Gateway node connected.';
    empty.textContent=data.posts.length?'':'No public posts returned.';
  } catch {status.textContent='Network unavailable.';empty.textContent='No network state displayed.';posts.replaceChildren();}
  finally{clearTimeout(timer);refresh.disabled=false;}
}
refresh.addEventListener('click',load);load();
