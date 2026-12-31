// Fixed CPU reference renderer; no shaders, callbacks from data or network.
import {LIMITS,isPointScene} from './point-cloud.mjs';
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
export function camera({yaw=0,pitch=0,zoom=1,panX=0,panY=0}={}){
 if(!finite(yaw,-Math.PI,Math.PI)||!finite(pitch,-Math.PI/2,Math.PI/2)||!finite(zoom,0.25,4)||!finite(panX,-1,1)||!finite(panY,-1,1))throw Error('camera');
 return Object.freeze({yaw,pitch,zoom,panX,panY});
}
export function renderPoints(scene,width,height,view={},moving=false){
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>LIMITS.width||height>LIMITS.width||width*height>LIMITS.pixels)throw Error('dimensions');
 if(!isPointScene(scene))throw Error('scene');
 const c=camera(view),b=scene.bounds,center=[0,1,2].map(i=>(b[i]+b[i+3])/2),span=Math.max(...[0,1,2].map(i=>b[i+3]-b[i]),1e-6),scale=Math.min(width,height)*0.7*c.zoom/span;
 // 8 bytes per pixel across color and z buffers; maxima stay below 64MiB.
 const pixels=new Uint8Array(width*height*4),zbuf=new Float32Array(width*height);zbuf.fill(-Infinity);
 for(let i=3;i<pixels.length;i+=4)pixels[i]=255;
 const cy=Math.cos(c.yaw),sy=Math.sin(c.yaw),cp=Math.cos(c.pitch),sp=Math.sin(c.pitch),step=moving?Math.max(1,Math.ceil(scene.count/20000)):1;
 for(let i=0;i<scene.count;i+=step){const [x,y,z,r,g,b]=scene.point(i);const dx=x-center[0],dy=y-center[1],dz=z-center[2];const X=cy*dx+sy*dz,Z=-sy*dx+cy*dz,Y=cp*dy-sp*Z,depth=sp*dy+cp*Z;
 const u=Math.round(width/2+c.panX*width/2+scale*X),v=Math.round(height/2+c.panY*height/2-scale*Y);if(u<0||v<0||u>=width||v>=height)continue;
 const idx=v*width+u,d=Math.fround(depth);if(d<zbuf[idx])continue;zbuf[idx]=d;pixels.set([r,g,b,255],idx*4);
 }
 return pixels;
}
