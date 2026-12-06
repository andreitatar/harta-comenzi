// generated from core.js + gdata.js — shared parsing, used by the server
// ---------- shared parsing + geocoding (used by the page and by the build) ----------
const NRM=s=>String(s==null?"":s).normalize("NFD").replace(/[̀-ͯ]/g,"").toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
function lev(a,b){const m=a.length,n=b.length;if(Math.abs(m-n)>2)return 9;let p=[];for(let j=0;j<=n;j++)p[j]=j;for(let i=1;i<=m;i++){const c=[i];for(let j=1;j<=n;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));p=c}return p[n]}
const title=s=>String(s||"").toLowerCase().replace(/(^|[\s\-.(])([a-zăâîșț])/g,(m,a,b)=>a+b.toUpperCase()).replace(/\b(Srl|Sa|Ii|Pfa|Sc)\b/g,m=>m.toUpperCase());
const KX=Math.cos(46*Math.PI/180)*100,PX=(lat,lng)=>[Math.round((lng-20)*KX*10)/10,Math.round((48.4-lat)*1000)/10];
const toNum=v=>{if(typeof v==="number")return v;let s=String(v==null?"":v).replace(/[\s ]/g,"").replace(/[^0-9.,\-]/g,"");if(/,\d{1,2}$/.test(s))s=s.replace(/\./g,"").replace(",",".");else s=s.replace(/,/g,"");const n=parseFloat(s);return isFinite(n)?n:0};
function geocode(LOC,addr,jud,locName){const A=String(addr||"").replace(/\s+/g," ").trim();const cm=A.match(/^JUD(?:ETUL)?\.? ?([^,]+),/i);let c=null;
 if(cm){const kk=NRM(cm[1]);c=LOC.counties[kk];if(!c){let best=3;for(const n in LOC.counties){const d=lev(kk,n);if(d<best){best=d;c=LOC.counties[n]}}}}
 if(!c)c=String(jud||"").trim().toUpperCase();const list=LOC.loc[c];
 const part=k=>{const m=A.match(new RegExp("(?:^|, ?)(?:"+k+")\\.? ([^,]+)","i"));return m?NRM(m[1]):null};
 let sat=part("SAT")||part("ORAS|MUN|MUNICIPIUL")||NRM(locName);const com=part("COM|COMUNA")||part("ORAS|MUN|MUNICIPIUL");if(/^SECTOR/.test(sat)||c==="B"){sat="BUCURESTI"}
 if(!list)return {c:c,name:title(sat)};
 const ex=n=>n?list.find(l=>l[0]===n):null;const fz=n=>{if(!n||n.length<5)return null;let b=null,bd=3;for(const l of list){const d=lev(n,l[0]);if(d<bd){bd=d;b=l}}return b};
 const ln=NRM(locName);
 let h=(com&&com!==sat&&ex(sat+" "+com))||ex(sat)||(ln&&ln!==sat&&((com&&ex(ln+" "+com))||ex(ln)))||fz(sat);let approx=false;if(!h&&com){h=ex(com)||fz(com);approx=true}
 if(!h)return {c:c,name:title(sat)};const p=PX(h[1],h[2]);
 return {c:c,x:p[0],y:p[1],name:approx?title(sat)+" ("+title(com)+")":h[3].replace(/ \(.*\)$/,"")}}
const CHN={SITE:"Site",CC:"CC",WHATSAPP:"WhatsApp",CHAT:"Chat",MONTAJ:"Montaj"};
function finalize(rows,LOC,known){const owner={};rows.forEach(o=>{if(!(o._sk in owner)||o._fi>owner[o._sk])owner[o._sk]=o._fi});
 rows=rows.filter(o=>owner[o._sk]===o._fi);rows.sort((a,b)=>a._sk<b._sk?-1:a._sk>b._sk?1:0);
 const seen={};let miss=0;rows.forEach(o=>{seen[o.id]=(seen[o.id]||0)+1;o.k=o.id+"#"+seen[o.id];const kn=known?known[o.k]:null;const g=geocode(LOC,o._addr,o._jud,o._loc);o.j=g.c||"";
  if(kn&&kn.j===o.j&&kn.x!=null){o.x=kn.x;o.y=kn.y;o.loc=kn.loc}else if(g.x!=null){o.x=g.x;o.y=g.y;o.loc=g.name}else{o.x=null;o.y=null;o.loc=g.name||title(o._loc||"");miss++}});
 const first=rows.length?rows[0]._sk:"",last=rows.length?rows[rows.length-1]._sk:"";
 rows.forEach(o=>{delete o._addr;delete o._jud;delete o._loc;delete o._sk;delete o._fi});
 return {orders:rows,miss:miss,first:first,last:last}}

const GREEN={red:182/255,green:215/255,blue:168/255};
const colL=n=>{let s="";while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26)}return s};
const q1=s=>"'"+String(s).replace(/'/g,"''")+"'";
function hex(c){if(!c)return "";const h=x=>Math.round((x||0)*255).toString(16).padStart(2,"0");return (h(c.red)+h(c.green)+h(c.blue)).toUpperCase()}
function serialDate(n){const d=new Date(Date.UTC(1899,11,30)+Math.round(n)*864e5);return String(d.getUTCDate()).padStart(2,"0")+"."+String(d.getUTCMonth()+1).padStart(2,"0")}
// one spreadsheet (Sheets API grid data) -> rows; fi = position in the file list, later files win on duplicate day sheets
function parseGrid(doc,fi,fileId){const out=[];const dated=[];
 (doc.sheets||[]).forEach(sh=>{const t=sh.properties.title,m=t.match(/^(\d\d)\.(\d\d)\.(\d{4})/);if(m)dated.push({sh:sh,d:m[1],mo:m[2],y:m[3]})});
 dated.forEach((s,i)=>{const a=dated[i-1],b=dated[i+1];if(a&&b&&a.mo===b.mo&&a.y===b.y&&(s.mo!==a.mo||s.y!==a.y)){s.mo=a.mo;s.y=a.y}
  else if(a&&!b&&dated.length>3&&s.y!==a.y&&s.mo===a.mo){s.y=a.y}});
 dated.forEach(s=>{const rows=((s.sh.data||[])[0]||{}).rowData||[];if(!rows.length)return;
  const cell=(r,c)=>{const row=rows[r];const v=row&&row.values&&row.values[c];return v||null};
  const val=(r,c)=>{if(c<0)return null;const x=cell(r,c);if(!x)return null;const ev=x.effectiveValue;
   if(ev){if(ev.numberValue!=null)return ev.numberValue;if(ev.stringValue!=null&&ev.stringValue!=="")return ev.stringValue;if(ev.boolValue!=null)return ev.boolValue}
   return x.formattedValue!=null&&x.formattedValue!==""?x.formattedValue:null};
  const fv=(r,c)=>{const x=c<0?null:cell(r,c);return x&&x.formattedValue!=null?String(x.formattedValue):""};
  const H={};const hr=(rows[0]&&rows[0].values)||[];hr.forEach((x,c)=>{const v=val(0,c);if(v!=null&&c<=20)H[String(v).trim()]=c});
  const col=n=>(n in H)?H[n]:-1;const cZ=col("Zona"),cC=col("Client"),cD=col("Data Comenzii"),cCh=col("CANAL"),cP=col("Produse"),cT=col("Total [RON]"),cPay=col("Metoda plata"),cJ=col("Judet"),cL=col("Localitate"),cA=col("Adresa Livrare"),cO=col("Observatii"),cTel=col("Telefon");
  if(cZ<0||cC<0)return;const sk=s.y+s.mo+s.d;const w=Math.max(13,...Object.values(H).map(c=>c+1));
  for(let r=1;r<rows.length;r++){const client=val(r,cC),z=String(val(r,cZ)||"").trim().toUpperCase();if(client==null||(z!=="A"&&z!=="B"))continue;
   let rgb="";for(const c of [0,cC,cZ]){const x=cell(r,c);const bg=x&&x.effectiveFormat&&x.effectiveFormat.backgroundColor;const h=hex(bg);if(h&&h!=="FFFFFF"){rgb=h;break}}
   let green=false,red=false;if(rgb){const R_=parseInt(rgb.slice(0,2),16),G_=parseInt(rgb.slice(2,4),16),B_=parseInt(rgb.slice(4,6),16);green=G_>R_+15&&G_>B_+15;red=R_>G_+30&&R_>B_+30}
   if(red)continue;
   const idv=val(r,0);const id=typeof idv==="number"?String(Math.round(idv)):(idv!=null?String(idv).trim():"fără ID");
   let d=fv(r,cD);const dm=d.match(/^(\d{1,2})[.\/-](\d{1,2})/);if(dm)d=dm[1].padStart(2,"0")+"."+dm[2].padStart(2,"0");else{const dn=val(r,cD);d=typeof dn==="number"?serialDate(dn):d.slice(0,5)}
   let addr=val(r,cA),loc=val(r,cL);if(loc!=null&&/^JUD/i.test(String(loc))&&String(loc).indexOf(",")>0){addr=loc;loc=null}
   const t=toNum(val(r,cT));let pay=String(val(r,cPay)||"").trim();if(/\bcard\b/i.test(String(val(r,cO)||"")))pay="Card la livrare";const ch=String(val(r,cCh)||"").trim().toUpperCase();
   out.push({id:id,d:d,ch:CHN[ch]||(ch?title(ch):"–"),p:String(val(r,cP)||"").trim(),c:title(client),t:t,tel:String(val(r,cTel)||"").trim(),addr:String(addr||"").trim(),pay:/^feco$/i.test(pay)?"fECO":pay==="Card la livrare"?pay:(title(pay)||"–"),z:z,g:green?1:0,m:s.y+"-"+s.mo,
    f:fileId,sid:s.sh.properties.sheetId,st:s.sh.properties.title,r:r,w:w,cc:cC,_addr:addr,_jud:val(r,cJ),_loc:loc,_sk:sk,_fi:fi})}});
 return out}

export {NRM,lev,title,PX,toNum,geocode,CHN,parseGrid,finalize,GREEN,colL,q1,hex,serialDate};
