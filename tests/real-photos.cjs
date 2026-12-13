const fs=require('fs'),crypto=require('crypto'),assert=require('assert');
const dirs=['images/shop','images/categories','images/awards','images/more'];
let hashes=new Set(),count=0;
for(const d of dirs)for(const f of fs.readdirSync(d).filter(x=>x.endsWith('.svg'))){
  const m=fs.readFileSync(d+'/'+f,'utf8').match(/base64,([A-Za-z0-9+/=]+)/);
  assert(m,d+'/'+f+' embedded photo');
  const h=crypto.createHash('sha256').update(Buffer.from(m[1],'base64')).digest('hex');
  assert(!hashes.has(h),'duplicate photo '+d+'/'+f);hashes.add(h);count++;
}
const hero=fs.readFileSync('images/hero_cyclist_real.svg','utf8').match(/base64,([A-Za-z0-9+/=]+)/);
assert(hero);const hh=crypto.createHash('sha256').update(Buffer.from(hero[1],'base64')).digest('hex');
assert(!hashes.has(hh));count++;
const app=fs.readFileSync('app.js','utf8'),idx=fs.readFileSync('index.html','utf8');
assert(!app.includes('gameCategoryIcons'),'no emoji category icons');
assert(idx.includes('hero_cyclist_real.svg'),'real hero photo');
assert(!idx.includes('hero-cyclist.webp'),'no neon cartoon hero');
const man=JSON.parse(fs.readFileSync('images/photos-manifest.json','utf8'));
assert(Object.keys(man.credits).length>=46,'credits for new photos');
console.log('real-photos OK',count,'unique photos');
