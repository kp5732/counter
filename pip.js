// A silent, local AVC video for Safari's native PiP player. Only changed 16 px
// blocks are stored between keyframes. This module never writes counts.
function counterMovie(first,perMinute,makeTile=numberTile,seconds=3600){
 const cols=2*Math.max(9,String(Math.ceil(first+perMinute*seconds/60)).length),rows=9,W=cols*16,H=rows*16;
 const fps=Math.min(5,perMinute/60);
 if(!Number.isFinite(fps)||fps<=0||first<0)throw Error('Start Auto with a positive speed first.');
 const frames=Math.min(18000,Math.ceil(seconds*fps));
 const scale=60000,at=i=>Math.min(seconds*scale,Math.round(i*scale/fps));
 const u16=n=>[n>>8&255,n&255],u32=n=>[n>>>24,n>>>16&255,n>>>8&255,n&255];
 const ascii=s=>Array.from(s,c=>c.charCodeAt(0)),zeros=n=>Array(n).fill(0);
 function join(...args){
  const out=new Uint8Array(args.reduce((s,a)=>s+a.length,0));
  let n=0;for(const a of args){out.set(a,n);n+=a.length}return out;
 }
 function box(name,...args){
  const size=args.reduce((s,a)=>s+a.length,8);
  return join(u32(size),ascii(name),...args);
 }
 const full=(name,...args)=>box(name,zeros(4),...args);
 class Bits{
  constructor(){this.bytes=[];this.n=0;this.v=0}
  bit(v){this.v=(this.v<<1)|(v&1);if(++this.n===8){this.bytes.push(this.v);this.n=this.v=0}}
  bits(v,n){for(let i=n-1;i>=0;i--)this.bit(v>>i)}
  ue(n){const b=31-Math.clz32(n+1);this.bits(0,b);this.bits(n+1,b+1)}
  pad(){while(this.n)this.bit(0)}
  pcm(a){this.pad();for(let j=0;j<a.length;j++)this.bytes.push(a[j])}
  done(head){
   this.bit(1);this.pad();
   const result=[head];let zero=0;
   for(const b of this.bytes){
    if(zero===2&&b<=3){result.push(3);zero=0}
    result.push(b);zero=b===0?zero+1:0;
   }
   return new Uint8Array(result)
  }
 }
 const s=new Bits();s.bits(66,8);s.bits(192,8);s.bits(30,8);s.ue(0);s.ue(0);s.ue(2);s.ue(1);s.bit(0);
 s.ue(cols-1);s.ue(rows-1);s.bit(1);s.bit(1);s.bit(0);s.bit(0);
 const p=new Bits();p.ue(0);p.ue(0);p.bits(0,2);p.ue(0);p.ue(0);p.ue(0);p.bits(0,3);
 p.ue(0);p.ue(0);p.ue(0);p.bit(1);p.bits(0,2);
 const sp=s.done(103),pp=p.done(104);
 const avcc=box('avcC',[1,66,192,30,255,225],u16(sp.length),sp,[1],u16(pp.length),pp);
 const avc=box('avc1',zeros(6),u16(1),zeros(16),u16(W),u16(H),u32(72<<16),u32(72<<16),zeros(4),u16(1),zeros(32),u16(24),u16(65535),avcc);
 const tiles=Array.from('0123456789 ',makeTile),blank=tiles[10][0];
 const previous=Array(cols*rows).fill(blank),next=previous.slice();
 const samples=[],sizes=[],keys=[],times=[];
 let length=0;
 for(let i=0;i<frames;i++){
  const time=at(i),delay=at(i+1)-time;
  if(times.length&&times[times.length-1]===delay)times[times.length-2]++;
  else times.push(1,delay);
  const str=String(first+Math.floor(i*perMinute/(fps*60)+1e-7));
  if(str.length*2>cols)throw Error('Number too large for PiP.');
  next.fill(blank);
  const x=cols/2-str.length;
  for(let k=0;k<str.length;k++)for(let j=0;j<6;j++)
   next[(3+(j>>1))*cols+x+2*k+(j&1)]=tiles[Number(str[k])][j];
  const idr=i%240===0,b=new Bits();
  b.ue(0);b.ue(idr?2:0);b.ue(0);b.bits(i%16,4);
  if(idr){keys.push(i+1);b.ue(Math.floor(i/240)%2);b.bits(0,2)}
  else b.bits(0,3);
  b.ue(0);b.ue(1);
  let skipped=0;
  for(let j=0;j<next.length;j++){
   if(!idr&&previous[j]===next[j]){skipped++;continue}
   if(!idr){b.ue(skipped);skipped=0}
   b.ue(idr?25:30);b.pcm(next[j]);previous[j]=next[j];
  }
  if(skipped)b.ue(skipped);
  const nal=b.done(idr?101:65),size=nal.length+4;
  samples.push(new Uint8Array(u32(nal.length)),nal);length+=size;sizes.push(size);
 }
 const duration=at(frames),matrix=[65536,0,0,0,65536,0,0,0,1073741824].flatMap(u32);
 const ftyp=box('ftyp',ascii('isom'),u32(512),ascii('isomiso2avc1mp41'));
 const mvhd=full('mvhd',zeros(8),u32(scale),u32(duration),u32(65536),u16(256),zeros(10),matrix,zeros(24),u32(2));
 const tkhd=box('tkhd',u32(7),zeros(8),u32(1),zeros(4),u32(duration),zeros(16),matrix,u32(W*65536),u32(H*65536));
 const mdhd=full('mdhd',zeros(8),u32(scale),u32(duration),u16(21956),zeros(2));
 const hdlr=full('hdlr',zeros(4),ascii('vide'),zeros(12),ascii('Counter'),[0]);
 const dinf=box('dinf',full('dref',u32(1),box('url ',u32(1))));
 const stbl=box('stbl',full('stsd',u32(1),avc),full('stts',u32(times.length/2),times.flatMap(u32)),
  full('stss',u32(keys.length),keys.flatMap(u32)),full('stsc',u32(1),u32(1),u32(frames),u32(1)),
  full('stsz',u32(0),u32(frames),sizes.flatMap(u32)),full('stco',u32(1),u32(ftyp.length+8)));
 const minf=box('minf',box('vmhd',u32(1),zeros(8)),dinf,stbl);
 const moov=box('moov',mvhd,box('trak',tkhd,box('mdia',mdhd,hdlr,minf)));
 return new Blob([ftyp,new Uint8Array([...u32(length+8),...ascii('mdat')]),...samples,moov],{type:'video/mp4'});
}
function numberTile(char){
 const canvas=document.createElement('canvas');canvas.width=32;canvas.height=48;
 const ctx=canvas.getContext('2d');
 ctx.fillStyle='#101010';ctx.fillRect(0,0,32,48);
 ctx.font='bold 50px -apple-system, sans-serif';ctx.textBaseline='alphabetic';ctx.textAlign='left';
 const m=ctx.measureText(char),w=(m.actualBoundingBoxLeft+m.actualBoundingBoxRight)||m.width;
 const h=(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent)||36;
 const scale=Math.min(1,30/w,46/h);
 ctx.translate(16,24);ctx.scale(scale,scale);
 ctx.fillStyle='white';ctx.fillText(char,(m.actualBoundingBoxLeft||0)-w/2,(m.actualBoundingBoxAscent||36)-h/2);
 const data=ctx.getImageData(0,0,32,48).data;
 return Array.from({length:6},(_,block)=>{
  const arr=new Uint8Array(384).fill(128);
  for(let i=0;i<256;i++)arr[i]=16+Math.round((data[4*((block>>1)*512+(block&1)*16+(i>>4)*32+(i&15))]-16)*219/239);
  return arr
 });
}
if(typeof document==='undefined'&&typeof self!=='undefined'){
 self.onmessage=({data:{first,rate,tiles}})=>{
  try{self.postMessage({movie:counterMovie(first,rate,(_,i)=>tiles[i])})}
  catch(e){self.postMessage({error:e.message})}
 };
}
