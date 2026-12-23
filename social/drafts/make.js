const {chromium}=require('playwright'),fs=require('fs'),{execFileSync}=require('child_process');
const R='/home/user/Beer-Finder-Github';
const b64=(f,m)=>`data:${m};base64,${fs.readFileSync(f).toString('base64')}`;
const font=w=>`@font-face{font-family:Arima;font-weight:${w};src:url(${b64(`fonts/node_modules/@fontsource/arima/files/arima-latin-${w}-normal.woff2`,'font/woff2')})}`;
const logo=b64(R+'/public/logo/mbf-icon-dark.png','image/png');
const ph=id=>b64(`photos/${id}.jpg`,'image/jpeg');
const css=(H)=>`<meta charset=utf-8><style>${[400,600,700].map(font).join('')}
*{margin:0;box-sizing:border-box}body{width:1080px;height:${H}px;font-family:Arima;color:#fff;text-align:center;overflow:hidden;position:relative;background:#2b2c38}
.bg{position:absolute;inset:0;background-size:cover}.c{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:${H>1500?'220px 80px 320px':'70px 80px'}}
.pin{width:150px;margin-bottom:36px}.pill{background:#fff;color:#2b2c38;border-radius:28px;padding:10px 44px;font-size:58px;font-weight:700;line-height:1.3}
.or{background:#ee8c1c;border-radius:28px;padding:14px 40px;font-size:42px;font-weight:600;margin-top:24px}
.url{position:absolute;left:0;right:0;bottom:${H>1500?230:48}px;font-size:34px}
.cream{background:#fae3c8;color:#2b2c38}.cream .url{color:#c96f08}
.navy{background:radial-gradient(circle at 100% 0,rgba(238,140,28,.45),transparent 45%),radial-gradient(circle at 0 100%,rgba(238,140,28,.35),transparent 45%),#2b2c38}
h1{font-size:92px;line-height:1.1;font-weight:700}h1 b{color:#ee8c1c}p{font-size:44px;line-height:1.45}
.row{width:100%;background:#fff;color:#2b2c38;border-radius:28px;padding:22px 36px;margin-top:22px;text-align:left;font-size:38px;line-height:1.35}
.row b{display:block;color:#c96f08;font-size:44px}</style>`;
const url='<div class=url>www.mybeerfinder.co.uk</div>';
const photo=(id,pos,shade,inner,H,bottom)=>`${css(H)}<body><div class=bg style="background-image:url(${ph(id)});background-position:${pos}"></div><div class=bg style="background:${shade}"></div><div class=c style="${bottom?'justify-content:flex-end;padding-bottom:'+(H>1500?340:140)+'px':''}">${inner}</div>${url}</body>`;
const plain=(cls,inner,H)=>`${css(H)}<body class=${cls}><div class=c>${inner}</div>${url}</body>`;
const pin=`<img class=pin src=${logo}>`;
const P1=H=>photo(14356408,'45% 50%','linear-gradient(rgba(20,16,20,.55),rgba(20,16,20,0) 35%,rgba(20,16,20,0) 55%,rgba(20,16,20,.85))',
 `<div class=pill>Amber or golden?</div><div class=or>Pick your Christmas pint</div>`,H,true);
const P2=[
 H=>photo(27623563,'50% 60%','rgba(25,20,22,.62)',`${pin}<div class=pill>What goes with turkey?</div><p style="margin-top:34px">Your <b>Christmas dinner</b> beer menu</p><div class=or>Swipe →</div>`,H),
 ...[['Nibbles & smoked salmon','Pilsner, helles, saison or witbier','Light and crisp. Save the big beers for later.'],
     ['Turkey & trimmings','Amber ale, best bitter, dubbel or winter warmer','Enough malt for the gravy, stuffing and pigs in blankets.'],
     ['Cheeseboard','Barley wine, imperial stout or Belgian quad','Sweet and strong against salty, tangy Stilton.'],
     ['Pudding & mince pies','Christmas stout, porter or old ale','Match sweet with sweet, and rich with rich.']]
   .map(([t,w,why],i)=>H=>plain('cream',`${pin}<div class=pill>${t}</div><h1 style="font-size:66px;margin-top:60px">${w}</h1><p style="margin-top:40px">${why}</p>`,H)),
 H=>photo(27623563,'50% 60%','rgba(25,20,22,.68)',`${pin}<div class=pill>Save this for the 25th</div><p style="margin-top:34px">Find beers by flavour on<br>mybeerfinder.co.uk</p>`,H)];
const R3=[
 H=>photo(7016492,'55% 50%','rgba(25,18,18,.35)',`<div class=pill>Merry Christmas 🎄</div>`,H,true),
 H=>photo(14356408,'45% 50%','rgba(25,18,18,.35)',`<div class=pill>Whatever's in your glass</div>`,H,true),
 H=>photo(15700339,'50% 50%','rgba(25,18,18,.3)',`<div class=pill>we hope it's a good one</div>`,H,true),
 H=>photo(7016492,'30% 50%','rgba(25,18,18,.5)',`${pin}<div class=pill>Cheers from MyBeerFinder</div><div class=or>What are you drinking? 👇</div>`,H)];
const P4=H=>plain('navy',`${pin}<h1>Leftover cheese?<br><b>Pour this.</b></h1><div style="width:100%;margin-top:28px">${[
 ['Stilton','Barley wine, imperial stout or Belgian quad'],['Mature Cheddar','Hoppy pale ale or bitter'],['Brie','Something crisp or fruity'],['Goat\'s cheese','Witbier or saison']]
 .map(([a,c])=>`<div class=row><b>${a}</b>${c}</div>`).join('')}</div>`,H);
(async()=>{const br=await chromium.launch();const pg=await br.newPage();
const shot=async(h,H,f)=>{await pg.setViewportSize({width:1080,height:H});await pg.setContent(h(H));await pg.evaluate(()=>document.fonts.ready);await pg.screenshot({path:f,type:'jpeg',quality:92})};
await shot(P1,1350,'out/post1-photo.jpg');await shot(P1,1920,'out/post1-story.jpg');
for(let i=0;i<P2.length;i++)await shot(P2[i],1350,`out/post2-slide${i+1}.jpg`);
await shot(P2[0],1920,'out/post2-story.jpg');
await shot(P4,1350,'out/post4-graphic.jpg');await shot(P4,1920,'out/post4-story.jpg');
for(let i=0;i<R3.length;i++)await shot(R3[i],1920,`out/r${i}.jpg`);
await br.close();
const hold=2.6,fade=.6,a=['-y','-loglevel','error'];
R3.forEach((_,i)=>a.push('-loop','1','-framerate','30','-t',String(hold+fade),'-i',`out/r${i}.jpg`));
a.push('-f','lavfi','-t',String(4*hold+fade),'-i','anullsrc=channel_layout=stereo:sample_rate=48000');
let f='',last='[0:v]';for(let i=1;i<4;i++){f+=`${last}[${i}:v]xfade=transition=fade:duration=${fade}:offset=${(i*hold).toFixed(2)}[v${i}];`;last=`[v${i}]`}
f+=`${last}fps=30,format=yuv420p[v]`;
a.push('-filter_complex',f,'-map','[v]','-map','4:a','-c:v','libx264','-crf','20','-profile:v','high','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac','-ar','48000','-shortest','-movflags','+faststart','out/post3-reel.mp4');
execFileSync('ffmpeg',a);
})();
