// The Popcorn mascot's pixel art: poses, the procedural 32x32 frame (R), emotes and idle acts.
// Grid 32x32, so it scales to 32, 64 and 96 px (1x, 2x, 3x) without uneven pixels.
const W=32,H=32,CX=16,BOTTOM=28,BH=11,TICK=110,TOP0=BOTTOM-BH+1;
// I/i: the inside of an empty bucket, near wall darker, far wall lighter, so the opening reads as a hole
// and never merges with the outline.
const PAL={K:'#fff3d1',k:'#eeb54a',R:'#ffffff',r:'#d9d9de',S:'#e63946',s:'#fafafa',Lb:'#fafafa',E:'#1c0f0a',W:'#ffffff',T:'#ff7b8c',C:'#ff9fb0',L1:'#ff3b3b',L2:'#2ec5e6',D:'#1c0f0a',I:'#5e2a31',i:'#9a4b55',J:'#c9ccd6',j:'#8d92a3',H:'#e63946',h:'#a4161a',Y:'#ffd23f',y:'#d99a1a',B:'#7cc8ff',b:'#3a8fd9',G:'#d4d4d8',g:'#a1a1aa'};
const OUTLINE={dark:'#000000',light:'#18181b'};
const BASE={sq:0,dy:0,eyes:'open',mouth:'smile',crown:'full',aL:'down',aR:'down',legs:'stand',cheeks:false,parts:[],spill:false,turn:0,back:false,tears:0};
// Arm poses: [outward distance from the bucket edge of that row, row offset from the shoulder].
const AO={down:[[0,0],[1,1],[1,2]],out:[[0,0],[1,-1],[2,-1]],up:[[0,0],[1,-1],[1,-2],[2,-3]],hip:[[0,0],[2,0],[1,2]],fwd:[[0,0],[1,0],[2,0]],w1:[[0,0],[1,-1],[1,-2],[1,-3],[0,-4]],w2:[[0,0],[1,-1],[2,-2],[2,-3]],low:[[0,0],[1,1],[2,2]]};
const PUFF=[[-6,-6.5,2.4],[-1.5,-8,2.6],[3.5,-7.5,2.5],[8,-5.5,2.3],[-9.5,-3.5,2.2],[-4.5,-4.5,2.7],[1,-5,2.8],[6,-4,2.6],[10,-2,2.1],[-7,-1.2,2.3],[-2.2,-1.6,2.5],[2.6,-1.6,2.5],[7.4,-1,2.3]];
// Overflowing crown: one broad mound, a little higher on the right, not two ears or a chimney.
const OVER=[[-2.5,-9.6,2.9],[2.2,-10.1,2.6],[-11.5,0,1.9],[11.5,0.5,1.9]];
// Popcorn spilled on the floor at both sides of a bucket that lost it (error); anchored on the ground row,
// two rows high, so it never reaches the hands (arm, pile and outline merged into a tent shape).
const SPILL=[[-13.4,0.4,1.5],[-11.2,0.2,1.8],[-8.8,0.6,1.3],[8.8,0.6,1.3],[11.2,0.2,1.8],[13.3,0.4,1.4]];
// Side stripes from the outer edge in, by side width: the outer red band never drops to 1 px,
// a red band always separates the white stripe from the white label, and narrow rows lose the white stripe.
const SIDE={1:['S'],2:['S','S'],3:['S','S','S'],4:['S','S','s','S'],5:['S','S','s','S','S'],6:['S','S','s','s','S','S']};
const PILE={};
// Crown levels 0..13 (13 = full, 0 = the open empty bucket): with less popcorn the same bumpy pile sits lower in
// the bucket and is cut at the rim, so its top keeps the full crown's outline and only narrows as it sinks.
// (Taking single puffs away left towers and ears.)
const levelPuffs=n=>PUFF.map(([a,b,r])=>[a,b+(13-n)*10/13,r]);
// A pile of kernels rasterised once at rest, relative to its anchor (rows y<=yMax).
// Puffs are listed back to front; every pixel remembers the puff that drew it last.
// (1) Cracks are sealed, so the outline pass never leaves a dark dot inside: an empty pixel boxed in
//     on 4 sides, or on 3 sides with pile beside its mouth, becomes kernel (repeated, so a crack fills
//     from the bottom up). A notch open on both sides of its mouth is a V between two lumps and stays.
//     For the crown (solid) the rows below yMax are the bucket rim and count as filled.
// (2) 1 px spikes are cut off.
// (3) Shade: the lower visible edge of every puff (its left end stays lit), where it meets a puff in
//     front of it or open air, so each lump gets its own short arc under it. The crown does not shade where it rests on the
//     rim except under the middle of each front lump: separate arcs with lit gaps (a continuous band read as cupcake icing). A heap on the floor (not solid) is
//     shaded on the lower right of every lump instead. Arcs of 1-2 px are dropped: alone they read as specks.
function pile(name,P,yMax=0,solid=true){if(PILE[name])return PILE[name];const id=new Map();
P.forEach(([a,b,r],i)=>{for(let y=Math.floor(b-r);y<=Math.ceil(b+r);y++)for(let x=Math.floor(a-r);x<=Math.ceil(a+r);x++){const u=x+0.5-a,v=y+0.5-b;if(u*u+v*v<=r*r&&y<=yMax)id.set(x+','+y,i)}});
const at=(x,y)=>id.has(x+','+y)||(solid&&y>yMax),xy=k=>k.split(',').map(Number),N4=[[1,0],[-1,0],[0,1],[0,-1]];
for(let pass=0;pass<6;pass++){let x0=99,x1=-99,y0=99;id.forEach((c,k)=>{const [x,y]=xy(k);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y)});const add=[];
for(let y=y0;y<=yMax;y++)for(let x=x0;x<=x1;x++){if(at(x,y))continue;const open=N4.filter(([a,b])=>!at(x+a,y+b));
if(!open.length){add.push(x+','+y);continue}if(open.length>1)continue;const [ox,oy]=open[0],px=Math.abs(oy),py=Math.abs(ox);
if(at(x+ox+px,y+oy+py)||at(x+ox-px,y+oy-py))add.push(x+','+y)}
add.forEach(k=>id.set(k,-1));if(!add.length)break}
for(let pass=0;pass<2;pass++){const cut=[];id.forEach((c,k)=>{const [x,y]=xy(k);if(N4.filter(([a,b])=>at(x+a,y+b)).length<=1&&y<yMax)cut.push(k)});cut.forEach(k=>id.delete(k))}
const own=new Map();id.forEach((i,k)=>{const [x,y]=xy(k);if(i<0){own.set(k,'K');return}const [a,b,r]=P[i],u=x+0.5-a,v=y+0.5-b;
const dn=id.get(x+','+(y+1));
const rest=y===yMax&&solid,edgeDn=rest?u>-r*0.45&&u<r*0.75:dn!==i;own.set(k,solid?(v>0&&u>-r*0.45&&edgeDn?'k':'K'):(v*0.7+u*0.4>0?'k':'K'))});
const seen=new Set();own.forEach((c,k)=>{if(c!=='k'||seen.has(k))return;const run=[k],q=[k];seen.add(k);
while(q.length){const [x,y]=xy(q.pop());for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){const k2=(x+a)+','+(y+b);if(own.get(k2)==='k'&&!seen.has(k2)){seen.add(k2);run.push(k2);q.push(k2)}}}
if(solid&&run.length<3)run.forEach(k2=>own.set(k2,'K'))});
return PILE[name]=own}
function R(st){st=Object.assign({},BASE,st);const m=new Map();let ly='body';const lm=new Map();R.drop=0;R.ov=[];
const S=(x,y,c)=>{x=Math.round(x);y=Math.round(y);if(x>=0&&x<W&&y>=0&&y<H){const key=x+','+y;if(m.has(key)&&lm.get(key)!==ly)R.ov.push(lm.get(key)+'>'+ly);m.set(key,c);lm.set(key,ly)}else R.drop++};
const sq=st.sq,cx=CX,big=Math.abs(sq)>=0.75,kx=big?1+0.1*sq:1,ky=big?1-0.12*sq:1;
const bh=Math.round(BH*(1-0.12*sq)),wT=2*Math.round(11*(1+0.1*sq)),wB=2*Math.round(8*(1+0.1*sq));
const bottom=BOTTOM+Math.round(st.dy),top=bottom-bh+1;const rows={};const tn=Math.max(-2,Math.min(2,Math.round(st.turn))),back=st.back;
// A loose kernel: a 7 px lump around (x,y), lit top left. Modes:
// merge (default): drawn over whatever is there with no rim of its own, so a kernel leaving or landing
//   on the crown is part of the pile while they touch;
// 'behind': fills only empty pixels (a kernel falling into the bucket disappears behind the lip);
// 'inside': a kernel lying in the open bucket, drawn only above the front rim, rim cut into the inside;
// front (true): cuts its own dark rim into what it crosses (the face), never into popcorn.
const kern=(x,y,mode)=>{x=Math.round(x);y=Math.round(y);const pts=[[x-1,y-1,'K'],[x,y-1,'K'],[x-1,y,'K'],[x,y,'K'],[x+1,y,'k'],[x,y+1,'k'],[x+1,y+1,'k']];
if(mode==='behind'){pts.forEach(([a,b,c])=>{if(!m.has(a+','+b))S(a,b,c)});return}
if(!mode){pts.forEach(([a,b,c])=>S(a,b,c));return}
const use=mode==='inside'?pts.filter(p=>p[1]<top):pts,own=new Set(use.map(p=>p[0]+','+p[1]));
const cut=c=>mode==='inside'?['I','i','R'].includes(c):!['O','K','k'].includes(c);
use.forEach(([a,b])=>[[1,0],[-1,0],[0,1],[0,-1]].forEach(([u,v])=>{const k2=(a+u)+','+(b+v);if(own.has(k2)||!m.has(k2)||(mode==='inside'&&b+v>=top))return;if(cut(m.get(k2)))S(a+u,b+v,'O')}));use.forEach(([a,b,c])=>S(a,b,c))};
const drawPile=(name,P,ax,ay,kx,ky,under)=>{const src=pile(name,P,name==='spill'?0:-1,name!=='spill');if(kx===1&&ky===1){src.forEach((c,k)=>{const [x,y]=k.split(',').map(Number);if(!under||!m.has((ax+x)+','+(ay+y)))S(ax+x,ay+y,c)});return}
let x0=99,x1=-99,y0=99;src.forEach((c,k)=>{const [x,y]=k.split(',').map(Number);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y)});
for(let ty=Math.floor(1+(y0-1)*ky)-1;ty<=0;ty++)for(let tx=Math.floor(x0*kx)-1;tx<=Math.ceil((x1+1)*kx);tx++){const c=src.get(Math.floor((tx+0.5)/kx)+','+Math.floor(1+(ty+0.5-1)/ky));if(c)S(ax+tx,ay+ty,c)}};
for(let y=top;y<=bottom;y++){const t=(y-top)/(bh-1);const w=2*Math.round((wT+(wB-wT)*t)/2);const L=cx-w/2,Rr=L+w-1;rows[y]=[L,Rr];
for(let x=L;x<=Rr;x++){let c;if(y===top)c='R';else if(y===top+1)c='r';else if(back)c=(x-cx+tn+48)%8<5?'S':'s';else if(x>=cx-6+tn&&x<=cx+5+tn)c='Lb';
else{const lf=x<cx+tn,p=lf?x-L:Rr-x,n=lf?cx-6+tn-L:Rr-(cx+5+tn);c=SIDE[Math.max(1,Math.min(6,n))][Math.min(p,5)]||'S'}S(x,y,c)}
if(y<=top+1){S(L-1,y,y===top?'R':'r');S(Rr+1,y,y===top?'R':'r')}}
const edge=(y,side)=>{const yy=Math.max(top,Math.min(bottom,y));const [L,Rr]=rows[yy];const ext=yy<=top+1?1:0;return side<0?L-ext:Rr+ext};
ly='crown';const lv=typeof st.crown==='number'?Math.max(0,Math.min(13,Math.round(st.crown))):null,cdx=Math.round(st.cdx||0),cdy=Math.min(0,Math.round(st.cdy||0));
if(lv>7&&lv<13)drawPile('lv'+lv,levelPuffs(lv),cx+cdx,top+cdy,kx,ky);
else if(st.crown==='full'||st.crown==='over'||lv===13)drawPile(st.crown==='over'?'over':'full',st.crown==='over'?[...OVER,...PUFF]:PUFF,cx+cdx,top+cdy,kx,ky);
else{// open, empty bucket seen from slightly above: a narrow back lip, the far wall lit, the near wall dark;
// a low crown (level 7 or less) lies inside it, so the opening shows at its sides instead of a bare rim
const [L,Rr]=rows[top];for(let x=L+2;x<=Rr-2;x++)S(x,top-3,'R');S(L,top-2,'R');S(L+1,top-2,'R');S(Rr,top-2,'R');S(Rr-1,top-2,'R');for(let x=L+2;x<=Rr-2;x++)S(x,top-2,'i');
S(L-1,top-1,'R');S(Rr+1,top-1,'R');for(let x=L;x<=Rr;x++)S(x,top-1,'I');
if(lv>0)drawPile('lv'+lv,levelPuffs(lv),cx+cdx,top+cdy,kx,ky)}
// Face laid out from the bottom of the bucket: a free label row under the mouth, the mouth, a gap row,
// the eyes; so the mouth never touches the bottom outline or the eyes at 1x, whatever the squash.
// Eyes never climb onto the rim shade row (top+1).
let head=99;m.forEach((c,k)=>{const y=+k.slice(k.indexOf(',')+1);if(y<head)head=y});
ly='face';if(!back){const e=st.eyes,ey=Math.max(bottom-7,e==='glasses'?top+3:top+2),exL=cx-5+tn,exR=cx+2+tn;let ox=0,oy=0;if(e==='left')ox=-1;if(e==='right')ox=1;if(e==='up'&&ey-1>=top+2)oy=-1;if(e==='down')oy=1;if(st.look&&e==='open'){ox=st.look[0];oy=st.look[1]<0?(ey-1>=top+2?-1:0):st.look[1]>0?1:0}
// Eyes: 3x4 with the catchlight in the top-left corner (in the middle the eye read as a ring).
const eye=(x,y,side)=>{if(e==='mad'){for(let i=0;i<3;i++)for(let j=0;j<4;j++){const d=side<0?i:2-i;if(j>=d)S(x+i,y+j,'E')}return}
if(['open','left','right','up','down'].includes(e)){for(let i=0;i<3;i++)for(let j=0;j<4;j++)S(x+i+ox,y+j+oy,'E');S(x+ox,y+oy,'W')}
else if(e==='blink'){for(let i=0;i<3;i++)S(x+i,y+2,'E')}
else if(e==='happy'){S(x,y+2,'E');S(x+1,y+1,'E');S(x+2,y+2,'E');S(x,y+3,'E');S(x+2,y+3,'E')}
else if(e==='wink'){if(side<0){for(let i=0;i<3;i++)for(let j=0;j<4;j++)S(x+i,y+j,'E');S(x,y,'W')}else{S(x,y+2,'E');S(x+1,y+1,'E');S(x+2,y+2,'E')}}
else if(e==='squint'){const q=side<0?[[0,1],[1,2],[2,2],[0,3]]:[[2,1],[1,2],[0,2],[2,3]];q.forEach(([i,j])=>S(x+i,y+j,'E'))}
else if(e==='heart'){[[0,0],[2,0],[0,1],[1,1],[2,1],[0,2],[1,2],[2,2],[1,3]].forEach(([i,j])=>S(x+i,y+j,'H'));S(x,y,'C')}
else if(e==='dot'){for(let i=0;i<2;i++)for(let j=1;j<3;j++)S(x+i+(side<0?1:0),y+j,'E')}
else if(e==='shine'){const j0=y-1>=top+2?-1:0;for(let i=0;i<3;i++)for(let j=j0;j<4;j++)S(x+i,y+j,'E');S(x,y+j0,'W');S(x+1,y+j0,'W');S(x,y+j0+1,'W');S(x+2,y+3,'W')}
else if(e==='half'){for(let i=0;i<3;i++){S(x+i,y+1,'E');S(x+i,y+2,'E')}S(x+(side<0?1:1),y+3,'E');S(x,y+2,'W')}
else if(e==='cry'){for(let i=0;i<3;i++)S(x+i,y+2,'E');S(x+(side<0?0:2),y+3,'E')}
else if(e==='x'){[[0,1],[2,1],[1,2],[0,3],[2,3]].forEach(([i,j])=>S(x+i,y+j,'E'))}
else if(e==='wide'){const j0=y-1>=top+2?-1:0;for(let i=0;i<3;i++)for(let j=j0;j<4;j++)S(x+i,y+j,'E');S(x,y+j0,'W');S(x,y+j0+1,'W')}};
if(e==='glasses'||e==='shades'){const lens=e==='shades'?['D','D']:['L1','L2'];for(let x=exL-2;x<=exR+4;x++)S(x,ey-1,'D');[exL,exR].forEach((x0,n)=>{for(let x=x0-1;x<=x0+3;x++){for(let j=0;j<3;j++)S(x,ey+j,lens[n]);S(x,ey+3,'D')}for(let j=0;j<3;j++){S(x0-2,ey+j,'D');S(x0+4,ey+j,'D')}S(x0,ey,'W')})}
else{eye(exL,ey,-1);eye(exR,ey,1)}
const mo=st.mouth,mh=mo==='bite'?4:['o','grin','tongue'].includes(mo)?3:2,my=bottom-mh,mx=cx-2+tn;
if(mo==='grin'){for(let i=0;i<4;i++)S(mx+i,my,'E');S(mx,my+1,'E');S(mx+1,my+1,'W');S(mx+2,my+1,'W');S(mx+3,my+1,'E');S(mx+1,my+2,'E');S(mx+2,my+2,'E')}
if(mo==='tongue'){S(mx,my,'E');S(mx+3,my,'E');S(mx+1,my+1,'E');S(mx+2,my+1,'E');S(mx+1,my+2,'T');S(mx+2,my+2,'T')}
if(mo==='bite'){for(let i=0;i<4;i++){S(mx+i,my,'E');S(mx+i,my+3,'E')}for(const j of[1,2]){S(mx-1,my+j,'E');S(mx+4,my+j,'E');for(let i=0;i<4;i++)S(mx+i,my+j,j===2&&i>0&&i<3?'T':'I')}}
if(mo==='smirk'){S(mx+3,my,'E');S(mx+1,my+1,'E');S(mx+2,my+1,'E')}
if(mo==='chew'){S(mx+1,my,'E');S(mx+2,my,'E');S(exR+2,my,'E');S(exR+3,my-1,'r');S(exR+3,my,'r')}
if(mo==='smile'){S(mx,my,'E');S(mx+3,my,'E');S(mx+1,my+1,'E');S(mx+2,my+1,'E')}
if(mo==='open'){for(let i=0;i<4;i++)S(mx+i,my,'E');S(mx,my+1,'E');S(mx+3,my+1,'E');S(mx+1,my+1,'T');S(mx+2,my+1,'T')}
if(mo==='o'){S(mx+1,my,'E');S(mx+2,my,'E');S(mx,my+1,'E');S(mx+1,my+1,'T');S(mx+2,my+1,'T');S(mx+3,my+1,'E');S(mx+1,my+2,'E');S(mx+2,my+2,'E')}
if(mo==='sad'){S(mx+1,my,'E');S(mx+2,my,'E');S(mx,my+1,'E');S(mx+3,my+1,'E')}
if(mo==='flat'){S(mx+1,my,'E');S(mx+2,my,'E')}
if(mo==='wave'){S(mx,my+1,'E');S(mx+1,my,'E');S(mx+2,my+1,'E');S(mx+3,my,'E')}
if(st.tears&&e!=='glasses')for(const [x0,sd] of[[exL,0],[exR+2,1]]){const q=(st.tears+sd)%3;S(x0,ey+4+q-(q>1?1:0),'B');if(q)S(x0,ey+4,'b')}
if(st.cheeks&&e!=='glasses'&&e!=='shades'){S(exL,my,'C');S(exL+1,my,'C');S(exR+1,my,'C');S(exR+2,my,'C')}}
// Legs: 'stand', 'tuck', [left,right] lengths (walking, dangling), or 'jet': two rocket boots with an outer
// fin and a dark nozzle; the page draws the flame under the nozzles.
ly='legs';const lg=st.legs;if(lg==='jet'){[[cx-4,-1],[cx+2,1]].forEach(([x,sd])=>{S(x,bottom+1,'J');S(x+1,bottom+1,'j');S(x,bottom+2,'J');S(x+1,bottom+2,'j');S(x,bottom+3,'D');S(x+1,bottom+3,'D');const fx=sd<0?x-1:x+2;S(fx,bottom+2,'S');S(fx,bottom+3,'S')})}
else{const lh=Array.isArray(lg)?lg:[lg==='tuck'?1:2,lg==='tuck'?1:2];[[cx-4,lh[0]],[cx+2,lh[1]]].forEach(([x,h])=>{for(let j=1;j<=h;j++){S(x,bottom+j,'R');S(x+1,bottom+j,'R')}})}
ly='arms';const sy=Math.min(top+5,bottom);
// Arm: shoulder on the wall, a 4-connected line (a corner pixel fills every diagonal step), a 2x2 hand.
// Everything past the shoulder keeps one pixel clear of the rim, so a raised hand never fuses into the
// rim lip (that read as a cup handle).
const cover=(side,pose)=>{const hx=(side<0?cx-6:cx+1)+tn,hy=Math.max(bottom-8,top+2)+(pose==='peek'?3:0),far=side<0?edge(hy+3,-1)-1:edge(hy+3,1)+1;
for(let x=side<0?far:hx+5;side<0?x<hx:x<=far;x++){S(x,hy+2,'O');for(const j of[3,4])if(hy+j<=bottom)S(x,hy+j,'R');if(hy+5<=bottom)S(x,hy+5,'O')}
for(let j=0;j<5;j++)for(let i=0;i<5;i++)if(hy+j<=bottom&&!((i===0||i===4)&&j===0))S(hx+i,hy+j,(i===1||i===3)&&j<3?'g':'r');
for(let i=0;i<5;i++)if(hy+5<=bottom)S(hx+i,hy+5,'g')};
const arm=(side,pose)=>{if(pose==='face'||pose==='peek'){if(!back)cover(side,pose);return}const px=(o,y)=>side<0?edge(y,-1)-1-o:edge(y,1)+1+o;const path=AO[pose].map(([o,b])=>[px(o,sy+b),sy+b]);
const [ex,eyy]=path[path.length-1],hy=pose==='down'?1:-1;const hand=[[ex+side,eyy],[ex,eyy+hy],[ex+side,eyy+hy]];
const rimOut=side<0?rows[top][0]-1:rows[top][1]+1;let shift=0;
[...path.slice(1),...hand].forEach(([x,y])=>{if(y>=top-1&&y<=top+1){const need=side<0?(rimOut-2)-x:x-(rimOut+2);if(need<0)shift=Math.max(shift,-need)}});
const mv=([x,y])=>[x+side*shift,y];const line=[path[0],...path.slice(1).map(mv)];let [ax,ay]=line[0];S(ax,ay,'R');
for(const [x,y] of line.slice(1))while(ax!==x||ay!==y){if(ax!==x)ax+=Math.sign(x-ax);else ay+=Math.sign(y-ay);S(ax,ay,'R')}
hand.map(mv).forEach(([x,y])=>S(x,y,'R'))};
arm(-1,st.aL);arm(1,st.aR);
if(st.spill){ly='spill';drawPile('spill',SPILL,cx,H-2,1,1,true)}
if(st.crown==='one'){ly='parts';kern(cx,top-2,'inside')}
ly='parts';st.parts.forEach(([x,y,f])=>kern(x,y,f));
// Clean-up of the finished frame, so that no dark dot is left anywhere:
// (1) popcorn cracks (a loose kernel touching the crown): an empty pixel boxed in by popcorn on 4 sides,
//     or on 3 sides with popcorn beside its mouth, becomes kernel. Only popcorn counts, so the gap
//     between an arm and the bucket stays open;
// (2) pockets: any empty pixel the background cannot reach from the canvas border is inside the figure
//     and takes the colour of its neighbours;
// (3) a lone shade pixel (left by squash scaling) and a white side-stripe pixel with no white stripe above or below it (a step of the slanted wall).
{ly='seal';const g=new Array(W*H);m.forEach((c,k)=>{const i=k.indexOf(',');g[+k.slice(i+1)*W+ +k.slice(0,i)]=c});
const get=(x,y)=>x>=0&&x<W&&y>=0&&y<H?g[y*W+x]:undefined,put=(x,y,c)=>{S(x,y,c);g[y*W+x]=c},pc=(x,y)=>{const c=get(x,y);return c==='K'||c==='k'},N4=[[1,0],[-1,0],[0,1],[0,-1]];
for(let pass=0;pass<3;pass++){const add=[];for(let y=0;y<H;y++)for(let x=0;x<W;x++){if(g[y*W+x]!==undefined)continue;
let open=0,ox=0,oy=0;for(const [a,b] of N4)if(!pc(x+a,y+b)){open++;ox=a;oy=b}if(open>1)continue;
if(open===1){const px=Math.abs(oy),py=Math.abs(ox);if(get(x+ox,y+oy)!==undefined||!(pc(x+ox+px,y+oy+py)||pc(x+ox-px,y+oy-py)))continue}add.push(x,y)}
for(let i=0;i<add.length;i+=2)put(add[i],add[i+1],'K');if(!add.length)break}
const out=new Uint8Array(W*H),q=[];for(let x=0;x<W;x++)q.push(x,0,x,H-1);for(let y=0;y<H;y++)q.push(0,y,W-1,y);
while(q.length){const y=q.pop(),x=q.pop();if(x<0||y<0||x>=W||y>=H)continue;const i=y*W+x;if(out[i]||g[i]!==undefined)continue;out[i]=1;q.push(x+1,y,x-1,y,x,y+1,x,y-1)}
const fill=[];for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;if(g[i]!==undefined||out[i])continue;const nb=N4.map(([a,b])=>get(x+a,y+b)).filter(Boolean);fill.push([x,y,nb.some(c=>c==='K'||c==='k')?'K':nb.includes('R')?'R':(nb[0]||'K')])}
fill.forEach(([x,y,c])=>put(x,y,c));
const speck=[];for(let y=0;y<H;y++)for(let x=0;x<W;x++){if(g[y*W+x]!=='k')continue;let n=0;for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)if((a||b)&&get(x+a,y+b)==='k')n++;if(!n)speck.push(x,y)}for(let i=0;i<speck.length;i+=2)put(speck[i],speck[i+1],'K');
const lone=[];for(let y=0;y<H;y++)for(let x=0;x<W;x++){if(g[y*W+x]!=='s')continue;if(get(x,y-1)!=='s'&&get(x,y+1)!=='s')lone.push(x,y)}for(let i=0;i<lone.length;i+=2)put(lone[i],lone[i+1],'S');
// (4) a low crown inside the open bucket: a single pixel of the inside walls or of the back lip left between
//     popcorn and the rim reads as a speck; it becomes popcorn.
const bit=[];for(let y=0;y<H;y++)for(let x=0;x<W;x++){const c=g[y*W+x];if(!(c==='i'||c==='I'||(c==='R'&&y===top-3)))continue;if(get(x-1,y)===c||get(x+1,y)===c)continue;
if(N4.some(([a,b])=>pc(x+a,y+b)))bit.push(x,y)}for(let i=0;i<bit.length;i+=2)put(bit[i],bit[i+1],'K');
const outl=[];for(let y=0;y<H;y++)for(let x=0;x<W;x++){if(g[y*W+x]!==undefined)continue;if(get(x+1,y)!==undefined||get(x-1,y)!==undefined||get(x,y+1)!==undefined||get(x,y-1)!==undefined)outl.push(x+','+y)}outl.forEach(k2=>m.set(k2,'O'));const all=[...m];all.head=head;return all}}
const sn=(i,p=10)=>Math.sin(i*2*Math.PI/p),A=(n,f)=>Array.from({length:n},(_,i)=>f(i)||{});
// Kernel flight: start (x0,y0), speed (vx,vy), gravity g, time t.
const fly=(x0,y0,vx,vy,t,g=0.45)=>[x0+vx*t,y0+vy*t+g*t*t];
// Crown surface at rest: the first crown row of every column.
const CT={};pile('full',PUFF,-1).forEach((c,k)=>{const [x,y]=k.split(',').map(Number);const X=CX+x,Y=TOP0+y;if(CT[X]===undefined||Y<CT[X])CT[X]=Y});
// A kernel popped from the crown surface at column x0: in the air until, on the way down, its bottom row
// reaches the crown; on that frame it sits on the surface (merged into the pile), after that it is gone.
// A kernel that comes down beside the crown is gone once it falls below the rim.
const hop=(x0,vx,vy,t,g=0.45)=>{const y0=CT[x0]-1;if(t===0)return [x0,y0];for(let s=1;s<=t;s++){const p=fly(x0,y0,vx,vy,s,g),X=Math.round(p[0]),surf=CT[X];
if(vy+2*g*s>0&&(surf===undefined?p[1]>TOP0:p[1]+1>=surf))return s===t&&surf!==undefined?[p[0],surf-1]:null}return fly(x0,y0,vx,vy,t,g)};
// key: the frame shown when motion is reduced, and on static previews.
const ST=[
// Idle: breathing all the time; blinks, a glance and one popped kernel spread over 13 s, so the
// header is calm (one pop every 13 s, not every 4 s).
{n:'Покой',u:'Попап, шапка',loop:true,key:0,f:A(120,i=>{const o={sq:0.6*sn(i,20)};
if(i===12||i===13||i===72||i===73)o.eyes='blink';else if(i>=40&&i<46)o.eyes='left';else if(i>=48&&i<54)o.eyes='right';
if(i>=90&&i<98){const t=i-90,p=hop(20,0.3,-2.6,t);if(p)o.parts=[p];if(t>=1&&t<=6)o.eyes='up';if(t>=1&&t<=5)o.mouth='o';if(t===7)o.eyes='blink'}return o})},
// Hello: squash, hop with arms up, land with a squash, wave (up - w1 - w2 - w1, 3 frames on the extremes),
// lower the arm and settle on a calm smile that can be held.
{n:'Привет',u:'Первый запуск',loop:false,key:7,f:A(25,i=>{if(i<6){const d=[0,-1,-3,-3,-1,0][i],arm=i===0||i===5?'out':'up';return{sq:[0.9,-0.7,-0.4,0,-0.3,0.9][i],dy:d,legs:d<-1?'tuck':'stand',eyes:'happy',mouth:'open',aL:arm,aR:arm}}
if(i<22)return{aR:['up','up','up','w1','w2','w2','w2','w1'][(i-6)%8],aL:i===6?'out':'down',eyes:'happy',mouth:'open',cheeks:true,sq:0.6*sn(i-6,16)};
return [{aR:'out',eyes:'happy',mouth:'open',cheeks:true},{eyes:'happy',mouth:'smile',cheeks:true},{eyes:'open',mouth:'smile'}][i-22]})},
// Loading: a kernel pops every 6 frames, each after a one-frame push (squash); arms swap every 6 frames.
// Flights last 8 frames, so two kernels are often in the air at once.
{n:'Загрузка',u:'Долгие загрузки',loop:true,key:7,f:A(24,i=>{const p=[];[[-4,-0.5],[4,0.5],[-1,-0.3],[2,0.4]].forEach(([x0,vx],q)=>{const t=(i-6*q+24)%24,pt=hop(CX+x0,vx,-3.2,t,0.4);if(pt)p.push(pt)});const f=Math.floor(i/6)%2;
return{sq:i%6===5?0.6:0,eyes:'up',mouth:'o',parts:p,aL:f?'out':'down',aR:f?'down':'out'}})},
// Empty list: a sad, breathing idle for 18 s (glances, blinks), then once the short story: a sigh,
// a kernel drops in, a happy hop, the kernel rises, jumps out and is gone. Then the sad idle again.
{n:'Пусто',u:'Пустой список',loop:true,key:0,f:A(202,i=>{const b={crown:'empty'};
if(i<168){const c=Math.floor(i/24),j=i%24,o={...b,sq:0.3+0.3*sn(j,24),eyes:'down',mouth:'sad'};if(c%3===1&&j>=8&&j<13)o.eyes='left';if(c%3===2&&j>=8&&j<13)o.eyes='right';if((c===0||c===4)&&(j===18||j===19))o.eyes='blink';return o}
const j=i-168;
if(j<4)return{...b,sq:[1,1,0.7,0.6][j],eyes:'blink',mouth:'flat'};
if(j<11){const t=j-4;return{...b,sq:0.3,eyes:'up',mouth:'o',parts:[[CX,-2+0.67*t*t,'behind']]}}
if(j<13)return{crown:'one',sq:1,eyes:'wide',mouth:'o',aL:'out',aR:'out'};
if(j<19){const d=[0,-1,-2,-1,0,0][j-13];return{crown:'one',eyes:'happy',mouth:'open',cheeks:true,dy:d,sq:j===17?0.9:0,legs:d<0?'tuck':'stand',aL:d<0?'up':'out',aR:d<0?'up':'out'}}
if(j===19)return{...b,eyes:'happy',mouth:'open',cheeks:true,aL:'out',aR:'out',parts:[[CX,TOP0-3,'inside']]};
const t=j-19,p=fly(CX,TOP0-3,-2.8,-2.6,t,0.35);return{...b,sq:0.3,eyes:t<2?'happy':t<4?'up':'left',mouth:t<2?'open':t<5?'o':'sad',aL:t<3?'out':'down',aR:t<3?'out':'down',parts:p[0]>-3?[p]:[]}})},
// Added to the list: a kernel comes in from off canvas and lands on the crown, which overflows; a small
// hop (1-2-1 px) with a landing squash; ends on a calm happy frame.
{n:'Добавлено',u:'Тост «в списке»',loop:false,key:12,f:A(15,i=>{if(i<6){const t=i/5;return{eyes:'right',mouth:'o',aR:i>=3?'up':'out',parts:[[31-11*t,-2+9*t*t]]}}
return [{crown:'over',sq:1,eyes:'wide',mouth:'o',aL:'out',aR:'out'},{crown:'over',dy:-1,sq:-0.5,legs:'tuck',aL:'up',aR:'up',eyes:'happy',mouth:'open'},{crown:'over',dy:-2,sq:-0.3,legs:'tuck',aL:'up',aR:'up',eyes:'happy',mouth:'open'},
{crown:'over',dy:-1,sq:0,legs:'tuck',aL:'up',aR:'up',eyes:'happy',mouth:'open'},{crown:'over',sq:0.9,aL:'out',aR:'out',eyes:'happy',mouth:'open'},{crown:'over',sq:0.3,eyes:'happy',mouth:'open',cheeks:true},
{crown:'over',sq:0.6,eyes:'happy',cheeks:true},{crown:'over',eyes:'happy',cheeks:true},{crown:'over',eyes:'happy',cheeks:true}][i-6]})},
// Rated: anticipation, a jump that lands hard (contact, then squash on the next frame), and four kernels
// burst on the landing, outer pair first, the inner pair a frame later, each falling back onto the crown.
{n:'Оценка',u:'Оценка, Год в кино',loop:false,key:14,f:A(19,i=>{let o;const J=[[-3,-0.8],[-5,-0.6],[-6,-0.3],[-6,0],[-5,0],[-2,-0.6],[0,-0.3]];
if(i<3)o={sq:[0.6,0.9,1][i],eyes:'happy',aL:i?'out':'down',aR:i?'out':'down'};
else if(i<10){const [d,s]=J[i-3];o={dy:d,sq:s,legs:d<0?'tuck':'stand',aL:'up',aR:'up',eyes:'happy',mouth:'open',cheeks:true}}
else o={sq:[1,0.6,0.3,0,0,0,0,0,0][i-10],eyes:'happy',mouth:i<14?'open':'smile',cheeks:true,aL:i===10?'out':'down',aR:i===10?'out':'down'};
if(i>=10){const t=i-10;o.parts=[[-1.6,-3.4,0],[1.6,-3.4,0],[-0.6,-3.8,1],[0.6,-3.8,1]].map(([vx,vy,d])=>t<d?null:hop(CX+Math.sign(vx)*2,vx,vy,t-d,0.6)).filter(Boolean)}return o})},
// In the cinema: glasses, slow breathing (a stretch, so the glasses always have room above the mouth); once per 7 s the hand reaches the crown, takes a kernel,
// tosses it into the mouth and chews.
{n:'В кинозале',u:'Плеер, ожидание',loop:true,key:0,f:A(64,i=>{const o={eyes:'glasses',sq:-0.15+0.45*sn(i,32)};
if(i===13)o.aR='out';else if(i>=14&&i<17){o.aR='up';o.parts=[[28,17,true]]}
else if(i>=17&&i<23){const t=i-17;o.parts=[[28-2.5*t,17-1.2*t+0.56*t*t,true]];o.mouth=t>=3?'open':'smile';o.aR=t<1?'up':t<2?'out':'down'}
else if(i>=23&&i<33)o.mouth=Math.floor(i/2)%2?'o':'flat';return o})},
// Error: the popcorn is spilled on the floor; the empty bucket looks at it, sighs, shrugs. Calm loop.
{n:'Ошибка',u:'Нет сети, сбой',loop:true,key:8,f:A(48,i=>{const o={crown:'empty',spill:true,eyes:'down',mouth:'sad',sq:0.3+0.3*sn(i,24)};
if(i>=6&&i<12)o.eyes='left';else if(i>=18&&i<24)o.eyes='right';else if(i===30||i===31)o.eyes='blink';
if(i>=36&&i<42){o.aL='out';o.aR='out';o.mouth='flat'}return o})}
];
// Poses for the living mascot (the page moves it; these only change the body).
// Walk: 4 frames, the body rises 1 px on each single-leg frame, the opposite arm swings out.
const LIVE={walk:[{dy:-1,legs:[2,3],aL:'down',aR:'low'},{legs:[2,2]},{dy:-1,legs:[3,2],aL:'low',aR:'down'},{legs:[2,2]}],
// Held up: legs dangle and kick, arms flail; after a while it gives up (calm face, slow kick).
held:[{dy:-1,legs:[3,2],aL:'up',aR:'out',eyes:'wide',mouth:'o'},{dy:-1,legs:[2,3],aL:'out',aR:'up',eyes:'wide',mouth:'o'}],
resigned:[{dy:-1,legs:[3,3],eyes:'open',mouth:'flat',aL:'down',aR:'down'},{dy:-1,legs:[3,2],eyes:'blink',mouth:'flat',aL:'down',aR:'down'}],
fall:[{dy:-1,legs:[3,2],aL:'up',aR:'up',eyes:'wide',mouth:'o'},{dy:-1,legs:[2,3],aL:'up',aR:'up',eyes:'wide',mouth:'o'}],
land:[{sq:1,eyes:'x',mouth:'wave',aL:'out',aR:'out'},{sq:0.6,eyes:'x',mouth:'wave'},{sq:0.3,eyes:'x',mouth:'wave'}],
ignite:[{dy:-1,legs:'jet',aL:'out',aR:'out',eyes:'up',mouth:'o'}],
jet:[{dy:-1,legs:'jet',aL:'out',aR:'out',eyes:'open',mouth:'smile'},{dy:-1,legs:'jet',aL:'up',aR:'up',eyes:'happy',mouth:'open',cheeks:true}],
touch:[{sq:1,aL:'out',aR:'out',eyes:'happy',mouth:'open'},{sq:0.6,eyes:'happy',mouth:'open',cheeks:true},{sq:0.3,eyes:'happy',mouth:'smile',cheeks:true}],
sleep:A(40,i=>({legs:'tuck',sq:0.4+0.4*sn(i,40),eyes:'blink',mouth:Math.floor(i/10)%4===1?'o':'flat'})),
wake:[{legs:'tuck',sq:0.6,eyes:'blink',mouth:'flat'},{sq:-0.6,eyes:'open',mouth:'o',aL:'up',aR:'up'},{sq:-0.3,eyes:'open',mouth:'o',aL:'up',aR:'up'},{sq:0.3,eyes:'blink'},{eyes:'open'}],
pet:[{eyes:'happy',mouth:'smile',cheeks:true}]};
// Emotes: small signs that show what it feels, drawn over the head (or clinging to the crown) on top of the pose.
// Each is a list of frames [rows, ms, dy, dx]; '.' is empty, the outline is added around every frame.
// Colours: H/h red, Y/y gold, B/b water, G/g grey, W white. at: 'top' sits above the crown, right of centre;
// 'side' clings to the crown's right edge; 'orbit' sends three stars round the head.
const EMOTE=(()=>{
const heart=['.HH.HH.','HWHHHHh','HHHHHHh','.HHHHh.','..HHh..','...h...'],heartS=['.H.H.','HHHHH','.HHh.','..h..'];
const drop=['..B.','.BB.','BBBb','BWBb','.bb.'];
const vein=['.H.H.','HH.HH','.....','HH.HH','.H.H.'],veinB=['.H..H.','HH..HH','......','......','HH..HH','.H..H.'];
const bang=['YY','YY','YY','Yy','..','Yy'];
const ask=['.WWW.','WW.WW','...WW','..WW.','..W..','.....','..W..'];
const dots=n=>['GG.GG.GG','gg.gg.gg'].map(r=>r.slice(0,n*3-1).padEnd(8,'.'));
const note=['..YY.','..YYY','..Y.Y','..Y..','YYY..','YYy..'];
const star=['...Y...','...Y...','..YYy..','YYYWYYy','..yYy..','...Y...','...y...'],starS=['.......','.......','...Y...','..YWY..','...y...','.......','.......'];
const cloud=['...GG....','..GGGGG..','.GGGGGGG.','GGGGGGGGG','.ggggggg.'];
return{
heart:{at:'top',frames:[[heart,620],[heartS,130]]},
sweat:{at:'side',frames:[[drop,320,0],[drop,140,1],[drop,140,2]]},
anger:{at:'top',frames:[[vein,190],[veinB,190]]},
surprise:{at:'top',frames:[[bang,400,0],[bang,400,-1]]},
question:{at:'top',frames:[[ask,300,0,0],[ask,300,0,-1]]},
sigh:{at:'top',frames:[[dots(1),170],[dots(2),170],[dots(3),700]]},
note:{at:'top',frames:[[note,260,0],[note,260,-1]]},
sparkle:{at:'top',frames:[[star,260],[starS,140]]},
cloud:{at:'top',frames:[[cloud.concat(['.B...B...','.b...b...','.........']),220],[cloud.concat(['.........','...B...B.','...b...b.']),220]]},
broken:{at:'top',frames:[[['.HH..HH.','HHH..HHH','HHHH..HH','.HHH..H.','..HH.H..','...H....'],700],[['HH....HH','HHH..HHH','HHH...HH','.HH...H.','..H..H..','........'],300]]},
bulb:{at:'top',frames:[[['.YYY.','YYYYY','YWYYy','.YYy.','.GGG.','..g..'],420],[['.YYY.','YWYYY','YYYYy','.YYy.','.GGG.','..g..'],420]]},
trophy:{at:'top',frames:[[['YYYYYYY','Y.YYy.Y','YYYYyYY','..YYy..','...Y...','..yyy..'],500],[['YYYYYYY','Y.YWy.Y','YYYYyYY','..YYy..','...Y...','..yyy..'],160]]},
plug:{at:'top',frames:[[['..GGGGG..','.G.....G.','G..GGG..G','..G...G..','....G....','....G....'],520],[['H.GGGGG..','.H.....G.','G.HGGG..G','..GH..G..','....H....','....GH...'],760]]},
moon:{at:'top',frames:[[['.YY..','..YY.','..YYy','..YYy','.YYy.','YYy..'],900]]},
sun:{at:'top',frames:[[['...Y...','.Y.Y.Y.','..YYY..','YYYWYYY','..YYy..','.Y.Y.Y.','...Y...'],300],[['.......','.Y...Y.','..YYY..','..YWY..','..YYy..','.Y...Y.','.......'],300]]},
music:{at:'top',frames:[[['.YYYYY','.Y...Y','.Y...Y','YY..YY','YY..YY'],240,0],[['.YYYYY','.Y...Y','.Y...Y','YY..YY','YY..YY'],240,-1]]},
fire:{at:'top',frames:[[['..H...','.HH.H.','.HYHH.','HYYYHH','HYWYYH','.HYYH.'],130],[['...H..','.H.HH.','.HHYH.','HHYYYH','HYYWYH','.HYYH.'],130]]},
ticket:{at:'top',frames:[[['YYYYYYYYY','.YyyyyyY.','YYYYYYYYY','.YyyyyyY.','YYYYYYYYY'],600]]},
dizzy:{at:'orbit',star:['.Y.','YWY','.Y.']}};
})();
// Cells of a glyph with its outline, origin at the bottom centre: the bottom row is y=-1.
const GLYPH=new Map();
function glyphCells(rows){let g=GLYPH.get(rows);if(g)return g;const w=Math.max(...rows.map(r=>r.length)),h=rows.length,body=new Map();
rows.forEach((r,y)=>[...r].forEach((c,x)=>{if(c!=='.')body.set((x-(w>>1))+','+(y-h),c)}));
const o=[];body.forEach((c,k)=>{const [x,y]=k.split(',').map(Number);[[1,0],[-1,0],[0,1],[0,-1]].forEach(([a,b])=>{const q=(x+a)+','+(y+b);if(!body.has(q)&&!o.includes(q))o.push(q)})});
g=[...o.map(k=>[...k.split(',').map(Number),'O']),...[...body].map(([k,c])=>[...k.split(',').map(Number),c])];GLYPH.set(rows,g);return g}
// The emote at `age` ms: {id, at, cells: [[x, y, colour, behind]]} relative to its anchor. A new emote pops in
// (one cell down, then up); `still` (reduced motion) gives the first frame without any of that.
function emoteFrame(name,age,still){const E=EMOTE[name];if(!E)return null;
if(E.at==='orbit'){const ph=still?0.6:age/720*2*Math.PI,cells=[];let id=name;
for(let i=0;i<3;i++){const a=ph+i*2*Math.PI/3,x=Math.round(Math.cos(a)*10),y=Math.round(Math.sin(a)*2),back=Math.sin(a)<-0.2;id+='|'+x+','+y+(back?'b':'');
glyphCells(E.star).forEach(([gx,gy,c])=>cells.push([x+gx,y+gy+2,c,back]))}return{id,at:'orbit',cells}}
const total=E.frames.reduce((s,f)=>s+f[1],0);let t=still?0:age%total,i=0;while(t>=E.frames[i][1]){t-=E.frames[i][1];i++}
const [rows,,fy=0,fx=0]=E.frames[i],pop=still?0:age<70?1:age<140?-1:0,dy=fy+pop;
return{id:name+'|'+i+'|'+dy+'|'+fx,at:E.at,cells:glyphCells(rows).map(([x,y,c])=>[x+fx,y+dy,c,false])}}
// Where an emote's anchor goes in the frame, from the frame's top row: one empty row above the crown, right of
// centre; beside the crown's right edge; round the head just under its top.
const emoteAnchor=(at,top)=>at==='side'?[27,top+7]:at==='orbit'?[16,top+2]:[21,top-2];
// Living idle: the page keeps it breathing, blinks it at random moments and now and then plays one short act,
// picked by weight and never the same twice running. Frames are overlays on the breathing pose, one per TICK.
// emote: [name, from, to) in frames; kick: [frame, speed] throws the popcorn up off the rim on that frame.
const IDLE=(()=>{
const breath=i=>({sq:0.6*sn(i,20)});
const rep=(n,o)=>Array.from({length:n},()=>({...o}));
const stand={sq:0};
return{breath,acts:{
// looks around: left, a beat, right, back
look:{w:3,f:[...rep(6,{eyes:'left'}),...rep(2,{}),...rep(6,{eyes:'right'}),{}]},
// a kernel pops out of the crown and drops back in; it follows it with its eyes
pop:{w:2,f:A(8,t=>{const o={};const p=hop(20,0.3,-2.6,t);if(p)o.parts=[p];if(t>=1&&t<=6)o.eyes='up';if(t>=1&&t<=5)o.mouth='o';if(t===7)o.eyes='blink';return o})},
// takes a kernel off the crown, tosses it into its mouth and chews
snack:{w:2,f:A(22,i=>{const o={...stand};
if(i===0){o.aR='out';o.eyes='right'}
else if(i<4){o.aR='up';o.eyes='up';o.parts=[[28,17,true]]}
else if(i<10){const t=i-4;o.parts=[[28-2.5*t,17-1.2*t+0.56*t*t,true]];o.mouth=t>=3?'open':'smile';o.aR=t<1?'up':t<2?'out':'down';o.eyes=t<3?'up':'open'}
else{o.mouth=Math.floor(i/2)%2?'o':'flat';o.eyes=i<18?'happy':'open';o.cheeks=i<18}return o})},
// hums a tune, rocking from arm to arm
hum:{w:1.5,emote:['note',1,16],f:A(17,i=>i===16?{}:{eyes:'happy',mouth:i%4<2?'smile':'o',sq:[0.6,0.3,0,0.3][i%4],aL:i%8<4?'out':'down',aR:i%8<4?'down':'out'})},
// a big yawn with a stretch
yawn:{w:1,f:[{sq:0.6,eyes:'blink',mouth:'flat'},{sq:-0.3,eyes:'blink',mouth:'o',aL:'out',aR:'out'},...rep(5,{sq:-0.6,eyes:'blink',mouth:'o',aL:'up',aR:'up'}),
{sq:-0.3,eyes:'blink',mouth:'o',aL:'out',aR:'out'},{sq:0.6,eyes:'blink',mouth:'flat'},{sq:0.3,eyes:'blink'},{}]},
// a little hop in place; the popcorn jumps on the rim as it lands
hop:{w:1,kick:[5,-50],f:[{sq:0.6},{sq:0.9,aL:'out',aR:'out'},{dy:-1,sq:-0.5,legs:'tuck',aL:'up',aR:'up',eyes:'happy',mouth:'open'},{dy:-2,sq:-0.3,legs:'tuck',aL:'up',aR:'up',eyes:'happy',mouth:'open'},
{dy:-1,legs:'tuck',aL:'up',aR:'up',eyes:'happy',mouth:'open'},{sq:0.9,aL:'out',aR:'out',eyes:'happy',mouth:'open'},{sq:0.6,eyes:'happy',mouth:'smile'},{sq:0.3,eyes:'up'},{eyes:'up'},{}]},
// taps a foot, bored, looking aside
tap:{w:1,f:A(14,i=>i===13?{}:{...stand,legs:i%4<2?[2,1]:[2,2],eyes:i<7?'up':'left',mouth:'flat'})},
// nods off, then jolts awake and looks round
doze:{w:0.7,emote:['surprise',10,15],f:[...A(10,i=>({eyes:'blink',mouth:'flat',sq:Math.round((0.3+0.05*i)*20)/20})),
{sq:-0.6,eyes:'wide',mouth:'o',aL:'out',aR:'out'},{sq:-0.3,eyes:'wide',mouth:'o'},{eyes:'open',mouth:'o'},{eyes:'left'},{eyes:'right'},{}]}
},
gap:[3500,9000],blink:[2200,6000],double:0.2};
})();
export { sn, fly, hop, glyphCells, W, H, CX, TOP0, PAL, OUTLINE, BASE, TICK, R, ST, LIVE, EMOTE, IDLE, emoteFrame, emoteAnchor };
