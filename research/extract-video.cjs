const fs = require('fs');
const http = require('http');
const {spawn} = require('child_process');
const path = require('path');
const source = 'C:/Users/mayan/Downloads/WhatsApp Video 2026-11-11 at 5.31.39 PM.mp4';
const out = path.resolve('research');
const server = http.createServer((req,res)=>{
 if(req.url === '/video.mp4'){
  const size=fs.statSync(source).size; const range=req.headers.range;
  if(range){const [a,b]=range.replace('bytes=','').split('-');const start=Number(a),end=b?Number(b):size-1;res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${size}`,'Accept-Ranges':'bytes','Content-Length':end-start+1,'Content-Type':'video/mp4'});fs.createReadStream(source,{start,end}).pipe(res);}
  else {res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':size});fs.createReadStream(source).pipe(res);}
 }else{res.writeHead(200,{'Content-Type':'text/html'});res.end('<video id="v" src="/video.mp4" muted preload="auto"></video>');}
});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 await new Promise(r=>server.listen(9224,'127.0.0.1',r));
 const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-sandbox','--remote-debugging-port=9223',`--user-data-dir=${path.join(out,'.video-browser')}`,'http://127.0.0.1:9224'],{stdio:'ignore',windowsHide:true});
 let pages;
 for(let i=0;i<60;i++){try{pages=await (await fetch('http://127.0.0.1:9223/json')).json();if(pages.some(p=>p.type==='page'))break;}catch{}await delay(500);}
 const ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 let seq=0;const pending=new Map();ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}});
 const cdp=(method,params={})=>new Promise(r=>{const id=++seq;pending.set(id,r);ws.send(JSON.stringify({id,method,params}));});
 console.log(await cdp('Page.navigate',{url:'http://127.0.0.1:9224'}));
 await delay(1500);
 const evalJS=async expression=>{const reply=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(reply.result.exceptionDetails)throw new Error(JSON.stringify(reply.result.exceptionDetails));return reply.result.result.value;};
 console.log(await evalJS('document.documentElement.outerHTML.slice(0,1500)'));
 const meta=await evalJS(`new Promise(resolve=>{const v=document.querySelector('video');if(v.readyState>=1)resolve({duration:v.duration,width:v.videoWidth,height:v.videoHeight});else v.onloadedmetadata=()=>resolve({duration:v.duration,width:v.videoWidth,height:v.videoHeight});})`);
 console.log(JSON.stringify(meta));fs.writeFileSync(path.join(out,'video-meta.json'),JSON.stringify(meta));
 const times=process.argv.slice(2).map(Number);if(!times.length)for(let t=0;t<meta.duration;t+=5)times.push(t);
 for(const t of times){
 const data=await evalJS(`new Promise(resolve=>{const v=document.querySelector('video');v.onseeked=()=>{const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;c.getContext('2d').drawImage(v,0,0);resolve(c.toDataURL('image/jpeg',0.85));};v.currentTime=${Math.min(t,meta.duration-0.05)};})`);
 fs.writeFileSync(path.join(out,`frame-${String(t).padStart(5,'0')}.jpg`),Buffer.from(data.split(',')[1],'base64'));console.log('Frame '+t);
 }
 await cdp('Browser.close');ws.close();server.close();
})().catch(e=>{console.error(e);process.exit(1)});
