// Canonical bounded integer geometry; independent of rendering framework.
const check=(ok,m='invalid board geometry')=>{if(!ok)throw Error(m)};
export function checkedRect(r){
 check(r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).length===4&&['x','y','w','h'].every(k=>Object.hasOwn(r,k)&&Number.isSafeInteger(r[k])&&!Object.is(r[k],-0)));
 const {x,y,w,h}=r;check(x>=0&&y>=0&&w>=100&&h>=100&&x+w<=1000&&y+h<=1000);return {x,y,w,h}
}
export function defaultRect(index){check(Number.isInteger(index)&&index>=0&&index<4);return {x:(index%2)*500,y:Math.floor(index/2)*500,w:490,h:490}}
