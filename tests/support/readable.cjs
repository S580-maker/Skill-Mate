// Runs in the page: visible text under WCAG AA contrast, and controls without a name.
const readable = `(()=>{const c=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
  const rgba=v=>{c.clearRect(0,0,1,1);c.fillStyle=v;c.fillRect(0,0,1,1);const d=c.getImageData(0,0,1,1).data;return [d[0],d[1],d[2],d[3]/255]};
  const over=(a,b)=>a.slice(0,3).map((x,k)=>x*a[3]+b[k]*(1-a[3]));
  const lum=r=>{const v=r.map(x=>{x/=255;return x<=.03928?x/12.92:((x+.055)/1.055)**2.4});return .2126*v[0]+.7152*v[1]+.0722*v[2]};
  const out=[],w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  while(w.nextNode()){const t=w.currentNode,e=t.parentElement;if(!t.textContent.trim()||!e.getClientRects().length||e.closest("[disabled],script,style,.visually-hidden,option"))continue;
    const s=getComputedStyle(e);if(s.visibility==="hidden")continue;const stack=[];for(let n=e;n;n=n.parentElement){const b=rgba(getComputedStyle(n).backgroundColor);if(b[3]){stack.push(b);if(b[3]===1)break}}
    let bg=[255,255,255];for(const b of stack.reverse())bg=over(b,bg);const a=lum(over(rgba(s.color),bg)),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05),size=parseFloat(s.fontSize);
    if(ratio<(size>=24||(size>=18.66&&+s.fontWeight>=700)?3:4.5))out.push("contrast "+ratio.toFixed(2)+" "+t.textContent.trim().slice(0,30))}
  for(const e of document.querySelectorAll("button,a,input,select,textarea"))if(e.getClientRects().length&&!e.textContent.trim()&&!e.getAttribute("aria-label")&&!e.getAttribute("aria-labelledby")&&!e.labels?.length&&!e.title)out.push("no name "+e.outerHTML.slice(0,80));
  return out})()`;
module.exports = { readable };
