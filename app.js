'use strict';
// Shared state and admin authorization are provided by the Supabase API.
const {formatMovingTime,validateCompletion}=globalThis.VoltesCompletion;
const API_URL = (window.VOLTES_API_URL || '').trim();
const safe=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
let db={rides:[],riders:[],members:0,routeTemplates:[],publicMembers:[]};
let completionV2=false;
const readLocal=(key,fallback='')=>{try{return localStorage.getItem(key)||fallback}catch{return fallback}};
const writeLocal=(key,value)=>{try{value?localStorage.setItem(key,value):localStorage.removeItem(key);return true}catch{return false}};
let admin=false,pin='',adminToken=readLocal('voltesAdminToken'),route='home',message='',historyLimit=5;
let trashItems=[],trashLoading=false,trashError='';
let backupDraft=null,backupFilename='',backupBusy=false;
let keepaliveInfo={lastPressedAt:null,loaded:false,error:'',clockOffset:0};
let keepaliveBusy=false;
const KEEPALIVE_WINDOW_MS=5*24*60*60*1000;
const keepaliveApiUrl=API_URL.replace(/\/rapid-responder\/?(?:\?.*)?$/,'/voltes-keepalive');

async function keepaliveApi(action){
 if(!admin||!adminToken)throw Error('Απαιτείται σύνδεση Admin.');
 if(!keepaliveApiUrl||keepaliveApiUrl===API_URL)throw Error('Η υπηρεσία Keep Alive δεν έχει ρυθμιστεί.');
 const response=await fetch(keepaliveApiUrl,{
  method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
  body:JSON.stringify({action,adminToken})
 });
 const data=await response.json();
 if(!response.ok||!data?.ok)throw Error(data?.error||'Αδυναμία επικοινωνίας με το Keep Alive.');
 return data;
}
function updateKeepaliveInfo(data){
 keepaliveInfo={lastPressedAt:data.lastPressedAt||null,loaded:true,error:'',
  clockOffset:Number.isFinite(Date.parse(data.serverNow))?Date.parse(data.serverNow)-Date.now():0};
}
async function loadKeepaliveInfo(){
 if(!admin)return;
 try{updateKeepaliveInfo(await keepaliveApi('state'))}
 catch(e){keepaliveInfo={...keepaliveInfo,loaded:true,error:e?.message||'Ο έλεγχος απέτυχε.'}}
 if(route==='settings'&&admin)render();
}
function keepaliveTimingText(){
 if(keepaliveInfo.error)return '⚠️ '+keepaliveInfo.error;
 if(!keepaliveInfo.loaded)return 'Έλεγχος τελευταίας χρήσης...';
 if(!keepaliveInfo.lastPressedAt)return 'Δεν έχει πατηθεί ακόμη. Η αντίστροφη μέτρηση ξεκινά με τον πρώτο έλεγχο.';
 const start=new Date(keepaliveInfo.lastPressedAt).getTime();
 if(!Number.isFinite(start))return 'Μη έγκυρη ημερομηνία τελευταίου ελέγχου.';
 const elapsed=Math.max(0,Date.now()+keepaliveInfo.clockOffset-start);
 const passedDays=Math.floor(elapsed/86400000),passedHours=Math.floor((elapsed%86400000)/3600000);
 const remaining=Math.max(0,KEEPALIVE_WINDOW_MS-elapsed);
 const totalHoursLeft=Math.ceil(remaining/3600000);
 const leftDays=Math.floor(totalHoursLeft/24);
 const leftHours=totalHoursLeft%24;
 const since='Πέρασαν '+passedDays+' ημ. και '+passedHours+' ώρ.';
 if(remaining<=0)return '⚠️ '+since+' · Το όριο των 5 ημερών έφτασε. Πάτησε Keep Alive.';
 if(elapsed>=4*86400000)return '⏳ '+since+' · Τελευταία ημέρα! Απομένουν '+leftDays+' ημ. και '+leftHours+' ώρ.';
 return '✅ '+since+' · Απομένουν '+leftDays+' ημ. και '+leftHours+' ώρ. έως τις 5 ημέρες.';
}
function keepaliveCard(){
 const last=keepaliveInfo.lastPressedAt;
 const time=last&&Number.isFinite(Date.parse(last))?new Date(last).toLocaleString('el-GR',{timeZone:'Europe/Athens',dateStyle:'short',timeStyle:'short',hourCycle:'h23'}):'—';
 const subscribed=window.VoltesPush?.keepaliveAlertsActive?.()===true;
 return `<section class="keepalive-monitor" aria-label="Χειροκίνητος έλεγχος βάσης">
  <h3>Keep Alive βάσης Supabase</h3>
  <p class="note">Τελευταίο χειροκίνητο πάτημα: <b id="keepaliveLastPressed">${safe(time)}</b></p>
  <p class="keepalive-countdown" id="keepaliveCountdown" role="status" aria-live="polite">${safe(keepaliveTimingText())}</p>
  <button class="btn secondary" type="button" data-do="checkDatabase" ${keepaliveBusy?'disabled':''}>↻ Keep Alive τώρα</button>

  <p class="note">Μία υπενθύμιση push στην 4η ημέρα, μόνο σε συσκευές Admin που την έχουν ενεργοποιήσει. Ο αυτόματος ημερήσιος keep-alive συνεχίζεται ανεξάρτητα· το 5ήμερο μετρά μόνο τα πατήματα αυτού του κουμπιού.</p>
 </section>`;
}
if(typeof window.setInterval==='function')window.setInterval(()=>{
 if(route==='settings'&&admin){
  const target=document.getElementById('keepaliveCountdown');
  if(target)target.textContent=keepaliveTimingText();
 }
},60000);
const themes={blue:'Μπλε',green:'Πράσινο',white:'Λευκό',black:'Μαύρο'};
let chosenTheme=readLocal('voltesTheme','blue');
function setTheme(v){chosenTheme=Object.hasOwn(themes,v)?v:'blue';document.documentElement.dataset.theme=chosenTheme;writeLocal('voltesTheme',chosenTheme)}
setTheme(chosenTheme);

/* Shared bicycle service journal: deliberately lightweight, member name is not authentication. */
const bikeServiceStorageKey='voltesBikeServiceV1'; // Legacy device-only entries are never deleted.
function bikeServiceEntries(){try{const a=JSON.parse(localStorage.getItem(bikeServiceStorageKey)||'[]');return Array.isArray(a)?a:[]}catch{return []}}
function legacyBikeNames(){try{const v=JSON.parse(localStorage.getItem('voltesSavedBikesV2')||'[]');return [...new Set([...(Array.isArray(v)?v:[]),...bikeServiceEntries().map(x=>x.bike)].filter(n=>typeof n==='string'&&n.trim().length>=2&&n.trim().length<=90))]}catch{return [...new Set(bikeServiceEntries().map(x=>x.bike).filter(Boolean))]}}
let bikeCloud={bikes:[],services:[],maintenance:[],memberKm:0,loaded:false,member:''};
const bikeApiUrl=API_URL.replace(/\/rapid-responder\/?(?:\?.*)?$/,'/bike-services');
async function bikeApi(action,fields={}){
 if(!bikeApiUrl||bikeApiUrl===API_URL)throw Error('Δεν έχει ρυθμιστεί η υπηρεσία σέρβις.');
 const response=await fetch(bikeApiUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,memberToken,...fields})});
 const data=await response.json();if(!response.ok)throw Error(data.error||'Σφάλμα επικοινωνίας');return data;
}
let bikeLastFetch=0;
async function loadBikeCloud(){const name=memberName();const data=await bikeApi('state',{memberName:name});if(name!==memberName())return;bikeCloud={bikes:data.bikes||[],services:data.services||[],maintenance:data.maintenance||[],memberKm:Number(data.memberKm||0),loaded:true,member:name};bikeLastFetch=Date.now();if(route==='bikeService'||route==='bikeHistory'||route==='bikeMaintenance'||route==='bikeDetails'||route==='settings')render()}

/* One-time automatic migration per device; Supabase remains the source of truth. */
const bikeLegacyLedgerKey='voltesBikeLegacySyncV1';
let bikeSyncPromise=null;
async function syncLegacyBikes(){
 const names=legacyBikeNames(),entries=bikeServiceEntries();
 if(!memberAccount||!memberToken||!memberName()||(!names.length&&!entries.length))return;
 let ledger={owner:'',bikes:[],services:[]};
 try{
  const value=JSON.parse(readLocal(bikeLegacyLedgerKey,'{}'));
  if(value&&typeof value==='object')ledger={owner:String(value.owner||''),bikes:Array.isArray(value.bikes)?value.bikes:[],services:Array.isArray(value.services)?value.services:[]};
 }catch{}
 const owner=ledger.owner||memberName();
 if(owner!==memberName())return;
 const save=()=>writeLocal(bikeLegacyLedgerKey,JSON.stringify(ledger));
 if(!ledger.owner){ledger.owner=owner;save()}
 const signature=entry=>JSON.stringify([entry.id||'',entry.bike||'',entry.date||'',entry.work||'',entry.km??'',entry.notes||'']);
 let changes=false;
 for(const name of names){
  const clean=name.trim(),key=clean.toLocaleLowerCase('el-GR');
  if(ledger.bikes.includes(key))continue;
  let bike=bikeCloud.bikes.find(b=>b.member_name===owner&&b.name.toLocaleLowerCase('el-GR')===key);
  if(!bike){
   const result=await bikeApi('createBike',{memberName:owner,name:clean});
   bike={id:result.bike.id,name:result.bike.name,member_name:owner};
   bikeCloud.bikes.push(bike);changes=true;
  }
  ledger.bikes.push(key);save();
 }
 for(const entry of entries){
  const key=signature(entry);
  if(ledger.services.includes(key))continue;
  const bike=bikeCloud.bikes.find(b=>b.member_name===owner&&b.name.toLocaleLowerCase('el-GR')===String(entry.bike||'').trim().toLocaleLowerCase('el-GR'));
  if(!bike||!entry.date||!entry.work)continue;
  const km=entry.km===''||entry.km==null?null:Number(entry.km),notes=String(entry.notes||'');
  const result=await bikeApi('importService',{memberName:owner,bikeId:bike.id,date:entry.date,work:entry.work,km,notes});
  if(result.imported)changes=true;
  ledger.services.push(key);save();
 }
 if(changes)await loadBikeCloud();
}
function autoSyncBikeCloud(){
 if(bikeSyncPromise)return bikeSyncPromise;
 if(bikeCloud.loaded&&bikeCloud.member===memberName()&&Date.now()-bikeLastFetch<60000)return Promise.resolve();
 bikeSyncPromise=(async()=>{await loadBikeCloud();await syncLegacyBikes()})().finally(()=>{bikeSyncPromise=null});
 return bikeSyncPromise;
}
async function bikeAction(action,fields,success){
 if(!memberAccount||!memberToken){navigate('memberLogin');toast('Συνδέσου πρώτα στο προσωπικό σου προφίλ.');return false}
 try{await bikeApi(action,{memberName:memberName(),...fields});await loadBikeCloud();if(success)toast(success);return true}
 catch(e){toast(e.message);return false}
}
function ownBikes(){return bikeCloud.bikes.filter(b=>b.member_name===memberName())}
function registeredBikes(){return ownBikes().map(b=>b.name)}
function bikeByName(name){return ownBikes().find(b=>b.name===name)}
function defaultBike(){return ownBikes().find(b=>b.is_default)?.name||registeredBikes()[0]||''}
let bikeWizard={step:1,bike:'',newBike:false,date:'',work:'',km:'',notes:'',editId:''};
const serviceWorks=['Γενικό σέρβις','Αλυσίδα','Φρένα','Λάστιχα','Μετάδοση / ταχύτητες','Άλλη εργασία'];
function resetBikeWizard(){bikeWizard={step:1,bike:defaultBike(),newBike:!registeredBikes().length,date:greekDay(),work:'',km:'',notes:'',editId:''}}
function bikeWizardSelection(label,field,value,selected){
 return '<button type="button" class="quick-option'+(selected?' selected':'')+'" data-do="bikeWizardPick" data-field="'+field+'" data-value="'+safe(value)+'" aria-pressed="'+(selected?'true':'false')+'">'+safe(label)+(selected?' ✓':'')+'</button>';
}
function serviceWizardCompleted(step,title,detail){
 return '<div class="quick-completed"><span class="quick-completed-label"><b>'+step+'. '+safe(title)+'</b><span>'+safe(detail)+'</span></span><button type="button" class="btn secondary quick-change" data-do="bikeWizardEdit" data-step="'+step+'">Αλλαγή</button></div>';
}
function bikeServicePage(view='new'){
 const name=memberName(),q=bikeWizard,bikes=registeredBikes(),shownBikes=ownBikes();
 const items=bikeCloud.services.filter(s=>shownBikes.some(b=>b.id===s.bike_id)).sort((a,b)=>b.service_date.localeCompare(a.service_date));
 let blocks='';
 if(!name)blocks='<div class="card"><p>Για να προσθέσεις ποδήλατο ή σέρβις, συνδέσου πρώτα στο προσωπικό σου προφίλ από τα Μέλη.</p><button class="btn secondary" data-go="members">Επιλογή μέλους</button></div>';
 else if(!bikeCloud.loaded)blocks='<div class="card"><p>Φόρτωση των σέρβις…</p></div>';
 else if(view==='new'){
 if(q.step>1&&q.bike)blocks+=serviceWizardCompleted(1,'Ποδήλατο',q.bike);
 if(q.step>2&&q.date)blocks+=serviceWizardCompleted(2,'Ημερομηνία',datefmt(q.date));
 if(q.step>3&&q.work)blocks+=serviceWizardCompleted(3,'Εργασία',q.work);
 if(q.step===1){
  blocks+='<section class="card quick-step"><h2>1. Ποιο ποδήλατο;</h2>'+
   (bikes.length?'<div class="quick-route-list">'+bikes.map(b=>bikeWizardSelection(b+(b===defaultBike()?' ★':''),'bike',b,q.bike===b&&!q.newBike)).join('')+'</div>':'')+
   '<button type="button" class="btn secondary bike-new-action" data-do="bikeWizardNew">+ Προσθήκη ποδηλάτου</button>'+
   (q.newBike?'<label>Όνομα ποδηλάτου<input id="bikeWizardNewName" maxlength="90" placeholder="π.χ. Cube Agree C62 Pro" autocomplete="off"></label><button type="button" class="btn" data-do="bikeWizardSaveBike">Αποθήκευση ποδηλάτου</button>':'')+
   (q.bike&&!q.newBike?'<button type="button" class="btn bike-wizard-next" data-do="bikeWizardNext">Επόμενο</button>'+(q.bike!==defaultBike()?'<button type="button" class="btn secondary bike-default-action" data-do="bikeWizardDefault">Ορισμός ως προεπιλογή</button>':''):'')+
   '</section>';
 }else if(q.step===2){
  blocks+='<section class="card quick-step"><h2>2. Πότε έγινε το σέρβις;</h2><div class="quick-options">'+
   bikeWizardSelection('Σήμερα','date',greekDay(),q.date===greekDay())+
   bikeWizardSelection('Άλλη ημερομηνία','date','other',q.date!==greekDay())+'</div>'+
   (q.date!==greekDay()?'<label>Ημερομηνία<input type="date" id="bikeWizardDate" max="'+greekDay()+'" value="'+safe(q.date)+'"></label>':'')+
   '<button type="button" class="btn bike-wizard-next" data-do="bikeWizardNext">Επόμενο</button></section>';
 }else if(q.step===3){
  blocks+='<section class="card quick-step"><h2>3. Τι σέρβις έγινε;</h2><div class="quick-route-list">'+
   serviceWorks.map(work=>bikeWizardSelection(work,'work',work,q.work===work)).join('')+'</div></section>';
 }else if(q.step===4){
  blocks+='<section class="card quick-step"><h2>4. Προαιρετικά στοιχεία</h2>'+
   '<form id="bikeServiceForm"><label>Χιλιόμετρα ποδηλάτου<input type="number" name="km" min="0" max="1000000" step="1" value="'+safe(q.km)+'" placeholder="π.χ. 4500"></label>'+
   '<label>Παρατηρήσεις<textarea name="notes" rows="3" maxlength="600" placeholder="Τι έγινε στο σέρβις;">'+safe(q.notes)+'</textarea></label>'+
   '<button class="btn" type="submit">'+(q.editId?'Αποθήκευση αλλαγών':'Αποθήκευση σέρβις')+'</button></form></section>';
 }
 }
 if(view==='new'){
  return '<h1>🔧 Νέο σέρβις</h1>'+blocks+
   '<div class="actions"><button type="button" class="btn secondary" data-go="members">Επιστροφή στο προφίλ</button></div>';
 }
 const history='<div class="bike-service-history">'+(items.length?items.map(item=>{
  const bike=bikeCloud.bikes.find(b=>b.id===item.bike_id),own=!!name&&bike?.member_name===name;
  return '<article class="card bike-service-entry"><div class="row"><strong>'+safe(bike?.name||'Ποδήλατο')+'</strong></div>'+
  '<p>🔧 '+safe(item.work)+'</p><p class="muted">📅 '+safe(datefmt(item.service_date))+(item.km!==null?' · '+safe(item.km)+' χλμ.':'')+'</p>'+
  (item.notes?'<p class="note">'+safe(item.notes)+'</p>':'')+
  (own?'<div class="actions"><button type="button" class="btn secondary" data-do="editBikeService" data-id="'+safe(item.id)+'">Διόρθωση</button><button type="button" class="btn danger" data-do="deleteBikeService" data-id="'+safe(item.id)+'">Διαγραφή</button></div>':'')+'</article>'
 }).join(''):'<p class="empty">Δεν υπάρχουν καταχωρισμένα σέρβις.</p>')+'</div>';
 return '<h1>🔧 Παλιά σέρβις</h1>'+
 (name&&!bikeCloud.loaded?blocks:'')+
 (name&&bikeCloud.loaded?'<div class="card"><h2>Ιστορικό συντήρησης</h2>'+history+'</div>':!name?blocks:'')+
 '<div class="actions"><button type="button" class="btn secondary" data-go="members">Επιστροφή στο προφίλ</button></div>';
}


/* Shared bicycle details: tap an existing tile to edit in place. */
const bikeDetailFields=[
 ['frame','Πλαίσιο / σκελετός'],['fork','Πιρούνι'],['wheelset','Τροχοί / ζάντες'],
 ['tires','Ελαστικά'],['valves','Βαλβίδες'],['sealant','Υγρό tubeless'],
 ['groupset','Σύστημα ταχυτήτων'],['crankset','Δισκοβραχίονας'],['cassette','Κασέτα'],
 ['chain','Αλυσίδα'],['brakes','Φρένα'],['rotors','Δισκόπλακες'],
 ['handlebar','Τιμόνι / λαιμός'],['saddle','Σέλα'],['seatpost','Παλουκόσελο'],
 ['pedals','Πετάλια'],['other','Άλλα εξαρτήματα']
];
let bikeDetailsEditId='',bikeDetailsFieldKey='';
function bikeDetailsPage(){
 const name=memberName();
 if(!name)return '<h1>🚴 Πληροφορίες ποδηλάτου</h1><div class="card"><p>Συνδέσου πρώτα στο προσωπικό σου προφίλ.</p><button class="btn secondary" data-go="members">Επιλογή μέλους</button></div>';
 if(!bikeCloud.loaded)return '<h1>🚴 Πληροφορίες ποδηλάτου</h1><div class="card"><p>Φόρτωση…</p></div>';
 const output=ownBikes().map(bike=>{
  const info=bike.bike_details&&typeof bike.bike_details==='object'&&!Array.isArray(bike.bike_details)?bike.bike_details:{};
  const editing=bikeDetailsEditId===bike.id;
  const isActive=key=>editing&&bikeDetailsFieldKey===key;
  const bar=key=>typeof info[key]==='number'&&Number.isFinite(info[key])?info[key].toLocaleString('el-GR',{maximumFractionDigits:1})+' bar':'—';
  const psi=key=>typeof info[key]==='number'&&Number.isFinite(info[key])?Math.round(info[key]*14.5038)+' PSI':'—';
  const editForm=(key,label)=>{
   const pressure=key==='frontBar'||key==='rearBar';
   return '<form id="bikeDetailsFieldForm" class="bike-inline-form" data-bike-id="'+safe(bike.id)+'" data-field="'+safe(key)+'">'+
    '<label for="bikeDetailsValue">'+safe(label)+'</label>'+
    '<div class="bike-inline-controls">'+
    '<input id="bikeDetailsValue" name="value" '+(pressure?'type="number" min="0.5" max="10" step="0.1" inputmode="decimal"':'type="text" maxlength="160"')+
    ' value="'+safe(info[key]??'')+'" autocomplete="off" aria-label="'+safe(label)+'">'+
    '<button class="btn" type="submit" aria-label="Αποθήκευση">✓</button>'+
    '<button class="btn secondary" type="button" data-do="cancelBikeDetailsField" aria-label="Ακύρωση">✕</button></div></form>';
  };
  const pressureTile=(key,label)=>{
   if(isActive(key))return '<div class="bike-pressure-item is-editing">'+editForm(key,label)+'</div>';
   const inner='<span>'+safe(label)+'</span><strong>'+bar(key)+'</strong><small>'+psi(key)+'</small>'+(editing?'<span class="bike-edit-icon" aria-hidden="true">✎</span>':'');
   return editing?
    '<button type="button" class="bike-pressure-item bike-edit-target" data-do="pickBikeDetailsField" data-bike-id="'+safe(bike.id)+'" data-field="'+key+'">'+inner+'</button>':
    '<div class="bike-pressure-item">'+inner+'</div>';
  };
  const rows=bikeDetailFields.filter(([key])=>typeof info[key]==='string'&&info[key].trim()).map(([key,label])=>{
   if(isActive(key))return '<div class="bike-part-inline">'+editForm(key,label)+'</div>';
   const inside='<span>'+safe(label)+'</span><strong>'+safe(info[key])+'</strong>'+(editing?'<span class="bike-edit-icon" aria-hidden="true">✎</span>':'');
   return editing?
    '<button type="button" class="bike-part-row bike-edit-target" data-do="pickBikeDetailsField" data-bike-id="'+safe(bike.id)+'" data-field="'+key+'">'+inside+'</button>':
    '<div class="bike-part-row">'+inside+'</div>';
  }).join('');
  const missing=bikeDetailFields.filter(([key])=>!info[key]||typeof info[key]!=='string'||!info[key].trim());
  const add=editing&&missing.length?'<label class="bike-add-field"><span class="sr-only">Προσθήκη εξαρτήματος</span>'+
   '<select id="bikeDetailsAddSelect" data-bike-id="'+safe(bike.id)+'" aria-label="Προσθήκη εξαρτήματος">'+
   '<option value="">+ Εξάρτημα</option>'+
   missing.map(([key,label])=>'<option value="'+key+'">'+safe(label)+'</option>').join('')+
   '</select></label>':'';
  return '<section class="card bike-details-card">'+
   '<div class="bike-details-head"><h2>'+safe(bike.name)+'</h2>'+
   '<button type="button" class="btn secondary" data-do="editBikeDetails" data-bike-id="'+safe(bike.id)+'">'+
   (editing?'✓ Τέλος':'✎ Επεξεργασία')+'</button></div>'+
   '<h3>Πίεση ελαστικών</h3><div class="bike-pressure-grid">'+pressureTile('frontBar','Μπροστά')+pressureTile('rearBar','Πίσω')+'</div>'+
   '<h3>Εξαρτήματα</h3><div class="bike-parts-list">'+(rows||'<p class="muted">Δεν υπάρχουν εξαρτήματα.</p>')+'</div>'+add+
   '</section>';
 }).join('');
 return '<h1>🚴 Πληροφορίες ποδηλάτου</h1>'+
   (output||'<div class="card">Δεν υπάρχει ποδήλατο. Πρόσθεσέ το από το Νέο σέρβις.</div>')+
   '<div class="actions"><button type="button" class="btn secondary" data-go="members">Επιστροφή στο προφίλ</button></div>';
}

let maintenanceEditId='';
function maintenanceForm(item,bike){
 const newItem=!item;
 return '<form class="card" id="bikeMaintenanceForm" data-bike-id="'+safe(bike.id)+'" data-id="'+safe(item?.id||'')+'">'+
  '<h2>'+(newItem?'Νέα προγραμματισμένη εργασία':'Ρύθμιση εργασίας')+'</h2>'+
  '<label>Εργασία<input name="label" required maxlength="100" value="'+safe(item?.label||'')+'" placeholder="π.χ. Έλεγχος ελαστικών"></label>'+
  '<label>Κάθε πόσα χιλιόμετρα;<input type="number" name="intervalKm" min="1" max="100000" step="1" value="'+safe(item?.interval_km??'')+'" placeholder="Προαιρετικό"></label>'+
  '<label>Κάθε πόσες ημέρες;<input type="number" name="intervalDays" min="1" max="3650" step="1" value="'+safe(item?.interval_days??'')+'" placeholder="Προαιρετικό"></label>'+
  '<label>Χλμ. τελευταίας εργασίας<input type="number" name="lastKm" min="0" max="1000000" step="0.01" value="'+safe(item?.last_km??'')+'" placeholder="Αν είναι γνωστά"></label>'+
  '<label>Ημερομηνία τελευταίας εργασίας<input type="date" name="lastDate" max="'+greekDay()+'" value="'+safe(item?.last_date||'')+'"></label>'+
  '<label>Σημειώσεις<textarea name="notes" maxlength="400" rows="2">'+safe(item?.notes||'')+'</textarea></label>'+
  '<div class="actions"><button class="btn" type="submit">Αποθήκευση</button><button class="btn secondary" type="button" data-do="cancelMaintenanceEdit">Άκυρο</button></div>'+
  '</form>';
}
function maintenanceCard(task,bike){
 const current=bike.odometer_km==null?null:Number(bike.odometer_km);
 const spent=task.last_km==null||current==null?null:Math.max(0,current-Number(task.last_km));
 const remainingKm=task.interval_km!=null&&spent!=null?Math.ceil(Number(task.interval_km)-spent):null;
 const elapsed=task.last_date?Math.max(0,Math.floor((Date.parse(greekDay()+'T12:00:00Z')-Date.parse(task.last_date+'T12:00:00Z'))/86400000)):null;
 const remainingDays=task.interval_days!=null&&elapsed!=null?Number(task.interval_days)-elapsed:null;
 const late=(remainingKm!==null&&remainingKm<=0)||(remainingDays!==null&&remainingDays<=0);
 const kmLine=task.interval_km==null?'':(spent===null?'<p class="muted">Χιλιόμετρα: δεν έχει καταγραφεί η προηγούμενη εργασία.</p>':
  '<p><strong>'+Math.floor(spent)+'/'+task.interval_km+' χλμ.</strong> · '+(remainingKm>0?'Απομένουν '+remainingKm+' χλμ.':'Έφτασε το όριο χιλιομέτρων')+'</p>'+
  '<progress max="'+task.interval_km+'" value="'+Math.min(Number(task.interval_km),spent)+'" style="width:100%;height:12px;accent-color:#24a968" aria-label="Πρόοδος χιλιομέτρων"></progress>');
 const daysLine=task.interval_days==null?'':(remainingDays===null?'<p class="muted">Δεν έχει καταγραφεί η προηγούμενη ημερομηνία.</p>':
  '<p><strong>'+(remainingDays>0?'Απομένουν '+remainingDays+' ημέρες':'Έφτασε η ημερομηνία ελέγχου')+'</strong> · '+safe(datefmt(new Date(Date.parse(task.last_date+'T12:00:00Z')+Number(task.interval_days)*86400000).toISOString().slice(0,10)))+'</p>');
 return '<article class="card bike-service-entry"><div class="row"><strong>'+safe(task.label)+'</strong>'+(late?'<strong style="color:#e89f39">Έλεγχος τώρα</strong>':'')+'</div>'+
  kmLine+daysLine+(task.notes?'<p class="muted">'+safe(task.notes)+'</p>':'')+
  '<div class="actions"><button type="button" class="btn" data-do="completeMaintenance" data-id="'+safe(task.id)+'" data-bike-id="'+safe(bike.id)+'">Έγινε · Μηδενισμός</button>'+
  '<button type="button" class="btn secondary" data-do="editMaintenance" data-id="'+safe(task.id)+'">Ρύθμιση</button>'+
  '<button type="button" class="btn danger" data-do="deleteMaintenance" data-id="'+safe(task.id)+'" data-bike-id="'+safe(bike.id)+'">Διαγραφή</button></div></article>';
}
function bikeMaintenancePage(){
 if(!memberName())return '<h1>🔧 Προγραμματισμένοι έλεγχοι</h1><div class="card">Συνδέσου πρώτα στο προσωπικό σου προφίλ.</div>';
 if(!bikeCloud.loaded)return '<h1>🔧 Προγραμματισμένοι έλεγχοι</h1><div class="card">Φόρτωση προγράμματος…</div>';
 const bikes=ownBikes();
 const cards=bikes.map(bike=>{
  const tasks=bikeCloud.maintenance.filter(t=>t.bike_id===bike.id);
  const groupKm=Number(bikeCloud.memberKm||0).toLocaleString('el-GR',{maximumFractionDigits:2});
  const realKm=bike.odometer_km==null?'Δεν έχει οριστεί':Number(bike.odometer_km).toLocaleString('el-GR',{maximumFractionDigits:2})+' χλμ.';
  const rename=bike.name==='Το ποδήλατό μου'?'<form id="bikeRenameForm"><label>Όνομα ποδηλάτου<input name="name" maxlength="90" required minlength="2" placeholder="π.χ. Cube Agree C:62 Pro"></label><button class="btn secondary" type="submit">Αποθήκευση ονόματος</button></form>':'';
  const head='<div class="card"><h2>'+safe(bike.name)+'</h2><p><strong>Χιλιόμετρα ποδηλάτου: '+realKm+'</strong></p>'+
   '<p class="muted">Χιλιόμετρα από καταγεγραμμένες βόλτες ομάδας: '+safe(groupKm)+' χλμ.</p>'+
   '<p class="muted">'+(bike.auto_tracking?'Κάθε ολοκληρωμένη βόλτα στην οποία συμμετέχεις προσθέτει τα χιλιόμετρά της αυτόματα.':'Έχεις περισσότερα ποδήλατα: τα χιλιόμετρα μέλους μετρώνται, αλλά η κατανομή ανά ποδήλατο γίνεται χειροκίνητα.')+'</p>'+
   (bike.name==='Το ποδήλατό μου'?'<p class="muted">Προσωρινό όνομα: γράψε το πραγματικό μοντέλο σου. Οι αρχικοί μετρητές ξεκινούν από τα χιλιόμετρα της εφαρμογής, όχι από επιβεβαιωμένη προηγούμενη συντήρηση.</p>':'')+
   rename+
   '<form id="bikeOdometerForm" data-bike-id="'+safe(bike.id)+'"><label>Διόρθωση ένδειξης χιλιομέτρων<input type="number" name="km" required min="0" max="1000000" step="0.01" value="'+safe(bike.odometer_km??'')+'"></label><button class="btn secondary" type="submit">Αποθήκευση ένδειξης</button></form></div>';
  const entries=tasks.map(t=>maintenanceEditId===t.id?maintenanceForm(t,bike):maintenanceCard(t,bike)).join('');
  const adding=maintenanceEditId==='new:'+bike.id?maintenanceForm(null,bike):'<div class="actions"><button type="button" class="btn secondary" data-do="newMaintenance" data-bike-id="'+safe(bike.id)+'">+ Νέα εργασία</button></div>';
  return head+(entries||'<div class="card">Δεν υπάρχουν προγραμματισμένοι έλεγχοι.</div>')+adding;
 }).join('');
 return '<h1>🔧 Προγραμματισμένοι έλεγχοι</h1>'+cards+
 '<div class="actions"><button class="btn secondary" type="button" data-go="bikeHistory">Ιστορικό σέρβις</button><button class="btn secondary" type="button" data-go="members">Επιστροφή στο προφίλ</button></div>';
}


/* The recoverable bin is visible ONLY after server-confirmed Admin login. */
async function loadTrash(){
 if(!admin)return;
 trashLoading=true;trashError='';
 if(route==='trash')render();
 try{
  const result=await api('trashList');
  if(!admin)return;
  trashItems=Array.isArray(result.items)?result.items:[];
 }catch(e){trashError=e?.message||'Αδύνατη η φόρτωση κάδου.'}
 finally{trashLoading=false;if(route==='trash')render()}
}
function trashPage(){
 if(!admin)return '<p class="alert">Η πρόσβαση επιτρέπεται μόνο στον Admin.</p>';
 const labels={ride:'Βόλτα',rider:'Μέλος',maintenance:'Εργασία συντήρησης',service:'Σέρβις',route:'Διαδρομή'};
 const cards=trashItems.map(item=>{
  const title=safe(item.label||'Χωρίς τίτλο'),kind=safe(labels[item.kind]||'Καταχώριση');
  const dt=new Date(item.deleted_at);
  const when=Number.isFinite(dt.getTime())?safe(dt.toLocaleString('el-GR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})):'—';
  return '<article class="card trash-entry"><div class="trash-entry-head"><div><span class="trash-type">'+kind+'</span><h3>'+title+'</h3><p class="muted">Διαγράφηκε: '+when+'</p></div><button class="btn secondary" type="button" data-do="restoreTrash" data-id="'+safe(item.id)+'">↩ Επαναφορά</button></div></article>';
 }).join('');
 return '<h1>🗑️ Κάδος διαγραμμένων</h1>'+
  '<div class="card trash-info"><p>Τα διαγραμμένα στοιχεία διατηρούνται για <strong>30 ημέρες</strong>. Η επαναφορά δεν αλλάζει τις υπόλοιπες καταχωρίσεις και δεν στέλνει Push.</p></div>'+
  (trashLoading?'<div class="card">Φόρτωση κάδου…</div>':
  trashError?'<div class="card"><p class="alert">'+safe(trashError)+'</p><button class="btn secondary" type="button" data-do="refreshTrash">Ξανά δοκιμή</button></div>':
  cards||'<div class="card"><p class="empty">Ο κάδος είναι άδειος.</p></div>')+
  '<div class="actions"><button class="btn secondary" type="button" data-go="settings">← Επιστροφή στο Admin</button></div>';
}


const BACKUP_DATASETS=['voltes_route_templates','voltes_riders','voltes_rides','voltes_signups',
 'voltes_ride_admin_notes','voltes_bikes','voltes_bike_services','voltes_bike_maintenance','voltes_trash'];
function inspectBackup(value){
 if(!value||typeof value!=='object'||Array.isArray(value)
    ||value.format!=='voltes-manual-backup'||value.version!==1||value.scope!=='group-data'
    ||!value.tables||typeof value.tables!=='object'||Array.isArray(value.tables))
   throw Error('Αυτό το αρχείο δεν είναι έγκυρο backup της Ποδηλασίας.');
 const names=Object.keys(value.tables);
 if(names.length!==BACKUP_DATASETS.length || names.some(x=>!BACKUP_DATASETS.includes(x)))
   throw Error('Το αρχείο δεν έχει τις αναμενόμενες ενότητες.');
 let count=0;
 for(const key of BACKUP_DATASETS){
  const rows=value.tables[key];
  if(!Array.isArray(rows)||rows.length>5000||
     rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)||
       typeof r[key==='voltes_ride_admin_notes'?'ride_id':'id']!=='string'))
   throw Error('Μη έγκυρα δεδομένα στην ενότητα '+key);
  count+=rows.length;
 }
 return {count,rides:value.tables.voltes_rides.length,members:value.tables.voltes_riders.length,bikes:value.tables.voltes_bikes.length};
}
function backupPage(){
 if(!admin)return '<p class="alert">Η πρόσβαση επιτρέπεται μόνο στον Admin.</p>';
 const preview=backupDraft?inspectBackup(backupDraft):null;
 const timestamp=backupDraft?.created_at?new Date(backupDraft.created_at):null;
 const when=timestamp&&Number.isFinite(timestamp.getTime())?
  timestamp.toLocaleString('el-GR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}):'—';
 return '<h1>💾 Επαναφορά Backup</h1>'+
  '<div class="card backup-card"><h2>Επιλογή αρχείου</h2>'+
  '<p class="muted">Επίλεξε ένα αρχείο JSON που έχεις κατεβάσει από την Ποδηλασία.</p>'+
  '<label class="backup-file-label" for="voltesBackupFile">Αρχείο backup</label>'+
  '<input id="voltesBackupFile" type="file" accept=".json,application/json"'+(backupBusy?' disabled':'')+'>'+
  (preview?'<div class="backup-preview"><strong>✓ '+safe(backupFilename)+'</strong>'+
    '<p>Αντίγραφο: '+safe(when)+'</p>'+
    '<div class="backup-counts"><span>Βόλτες <b>'+preview.rides+'</b></span><span>Μέλη <b>'+preview.members+
    '</b></span><span>Ποδήλατα <b>'+preview.bikes+'</b></span><span>Σύνολο εγγραφών <b>'+preview.count+'</b></span></div>'+
    '</div>':'')+
  '<p class="backup-warning">Η επαναφορά <strong>προσθέτει μόνο όσα λείπουν</strong>. Δεν διαγράφει ή αντικαθιστά υπάρχοντα δεδομένα και δεν στέλνει Push.</p>'+
  '<div class="actions">'+(preview?
    '<button type="button" class="btn" data-do="restoreFileBackup"'+(backupBusy?' disabled':'')+'>↩ Επαναφορά από αρχείο</button>':'')+
  '<button type="button" class="btn secondary" data-go="settings">← Πίσω στο Admin</button></div></div>';
}
async function downloadFileBackup(button){
 if(!admin)return;
 button.disabled=true;
 try{
  const response=await api('backupExport');
  const backup=response.backup;
  inspectBackup(backup);
  const json=JSON.stringify(backup);
  const blob=new Blob([json],{type:'application/json;charset=utf-8'});
  if(blob.size>5000000)throw Error('Το αντίγραφο υπερβαίνει τα 5 MB.');
  const url=URL.createObjectURL(blob);
  try{
   const link=document.createElement('a');
   link.href=url;
   const date=new Date();
   const stamp=date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0')
    +'_'+String(date.getHours()).padStart(2,'0')+'-'+String(date.getMinutes()).padStart(2,'0');
   link.download='voltes-backup-'+stamp+'.json';
   document.body.appendChild(link);
   link.click();link.remove();
  }finally{setTimeout(()=>URL.revokeObjectURL(url),15000)}
  toast('Έγινε λήψη του αρχείου Backup.');
 }catch(e){toast('Αποτυχία Backup: '+(e?.message||'Άγνωστο σφάλμα'))}
 finally{button.disabled=false}
}

function themeSettings(){
 const colors=`<section class="card settings-compact"><h2>🎨 Εμφάνιση</h2><div class="theme-options">${Object.entries(themes).map(([k,v])=>`<button type="button" class="theme-option theme-${k}" data-theme="${k}" aria-pressed="${k===chosenTheme}">${v}${k===chosenTheme?' ✓':''}</button>`).join('')}</div></section>`;
 const notifications=`<section class="card voltes-push-card" aria-labelledby="voltesPushHeading"><div class="voltes-push-heading"><span aria-hidden="true">🔔</span><h2 id="voltesPushHeading">Ειδοποιήσεις βόλτας & καιρού</h2></div><p id="voltesPushState" role="status" class="muted">Push για νέες βόλτες και προειδοποιήσεις βροχής πριν από προγραμματισμένες διαδρομές.</p><div class="voltes-push-actions" role="group" aria-label="Ειδοποιήσεις νέας βόλτας"><button type="button" class="btn" id="voltesPushEnable" aria-pressed="false">Ενεργοποίηση</button><button type="button" class="btn secondary" id="voltesPushDisable" aria-pressed="false">Απενεργοποίηση</button></div>${admin?`<button class="btn secondary" type="button" data-do="toggleKeepaliveAlerts" style="width:100%;margin-top:8px" aria-pressed="${window.VoltesPush?.keepaliveAlertsActive?.()===true}">${window.VoltesPush?.keepaliveAlertsActive?.()===true?"✓ Keep Alive · μόνο Admin":"○ Keep Alive · μόνο Admin"}</button>`:""}</section>`;
 const activityState=!memberAccount||!memberToken
  ?'<p class="note">Δεν έχει συνδεθεί λογαριασμός Activity. Συνδέσου πρώτα στο προφίλ της Ποδηλασίας.</p>'
  :activityLinkStatus===true
   ?'<p class="note" role="status">✓ <b>Συνδεδεμένο με Activity</b> · '+safe(memberName())+'</p><button type="button" class="btn" data-do="connectActivity">Επανασύνδεση Activity</button><button type="button" class="btn secondary" data-do="disconnectActivity">Αποσύνδεση Activity</button>'
   :activityLinkStatus===false
    ?'<p class="note" role="status">Δεν έχει συνδεθεί το Activity με αυτό το προφίλ.</p><button type="button" class="btn" data-do="connectActivity">Σύνδεση Activity με το προφίλ μου</button>'
    :'<p class="note" role="status">'+(activityLinkLoading?'Έλεγχος κατάστασης σύνδεσης…':'Δεν ήταν δυνατός ο έλεγχος της σύνδεσης.')+'</p><button type="button" class="btn secondary" data-do="refreshActivityLink">Έλεγχος ξανά</button>';
 const activitySteps=`<section class="card activity-connect-card settings-activity-card" aria-labelledby="activityConnectHeading">
  <h2 id="activityConnectHeading">⌚ Βήματα από ρολόι ή κινητό</h2>
  <p class="muted">Σύνδεσε την εφαρμογή Δραστηριότητα για να περνούν αυτόματα τα ημερήσια βήματά σου και να υπολογίζονται οι ανταμοιβές άθλησης.</p>
  ${memberAccount&&memberToken?'<p class="note">Προσωπικό προφίλ: <b>'+safe(memberName())+'</b>.</p>'+activityState:activityState+'<button type="button" class="btn" data-do="connectActivity">Σύνδεση ή είσοδος μέλους</button>'}
  <small class="note">Η πρόσβαση στα βήματα εγκρίνεται στο Health Connect. Η κατάσταση σύνδεσης ανανεώνεται αυτόματα όταν επιστρέφεις στην εφαρμογή.</small>
  <a class="btn secondary" href="intent://steps?module=voltes#Intent;scheme=seemsfunnyactivity;package=gr.seemsfunny.activitybridge;S.browser_fallback_url=https%3A%2F%2Fgithub.com%2Fseemsfunny21%2Fapplications%2Freleases%2Fdownload%2Flatest%2Factivity.apk;end">Άνοιγμα Activity APK · Συγχρονισμός βημάτων</a><a class="btn secondary" href="https://github.com/seemsfunny21/activity/releases/download/latest/activity.apk" target="_blank" rel="noopener noreferrer">Κατέβασε το Activity APK</a>
 </section>`;
 const adminPanel=admin?`
  <div class="settings-admin-primary">
   <button type="button" class="btn" data-go="new">+ Νέα βόλτα</button>
   <button type="button" class="btn secondary" data-go="riders">Ποδηλάτες & επισκέπτες</button><button type="button" class="btn secondary" data-go="activityAdmin">🏆 Διαχείριση άθλησης</button>
  </div>
  <details class="settings-more"><summary>Διαδρομές και στατιστικά</summary>
   <div class="admin-settings">
    <button class="btn secondary" data-go="routes">Αποθηκευμένες διαδρομές</button>
    <button class="btn secondary" data-go="routeAdd">+ Προσθήκη διαδρομής</button>
    <button class="btn secondary" data-go="historyAdd">+ Προσθήκη παλιάς βόλτας</button>
    <button class="btn secondary" data-go="stats">Στατιστικά</button>
   </div>
  </details>
  <details class="settings-more"><summary>Ασφάλεια, Backup & έλεγχος βάσης</summary>
   <div class="admin-settings">
    <button class="btn secondary" data-go="trash">🗑️ Κάδος διαγραμμένων</button>
    <button class="btn secondary" data-do="downloadBackup">⬇ Λήψη Backup</button>
    <button class="btn secondary" data-go="backup">↩ Επαναφορά Backup</button>
   </div>
   ${keepaliveCard()}
  </details>
  <button type="button" class="btn secondary settings-admin-logout" data-do="adminLogout">Αποσύνδεση Admin</button>
 `:'<button type="button" class="btn secondary" data-go="auth">Είσοδος Admin</button>';
 const expired=admin&&db.rides.some(expiredRide)?`<section class="card"><h2>Παλιές προγραμματισμένες βόλτες</h2><p class="muted">Αποσύρθηκαν από την Αρχική. Μπορείς να τις ολοκληρώσεις ή να τις διαγράψεις.</p>${db.rides.filter(expiredRide).map(rideCard).join('')}</section>`:'';
 return `<h1>Ρυθμίσεις</h1>${colors}${notifications}${activitySteps}<section class="card settings-compact settings-admin-card"><h2>🛡️ Διαχείριση Admin</h2>${adminPanel}</section>${expired}`;
}
/* Password-backed member profiles. The former locally chosen name is never authorization. */
const memberSessionKey='voltesMemberTokenV1';
const accountApiUrl=API_URL.replace(/\/rapid-responder\/?(?:\?.*)?$/,'/member-accounts');
let memberToken=readLocal(memberSessionKey),memberAccount=null;
let activityLinkStatus=null,activityLinkLoading=false;
let memberCredentialIds=null,adminIssuedRecovery=null;
async function loadActivityLinkStatus(){
 if(!memberToken||!memberAccount){activityLinkStatus=false;activityLinkLoading=false;if(route==='settings')render();return}
 activityLinkLoading=true;
 if(route==='settings')render();
 try{const data=await memberApi('activityLinkStatus');activityLinkStatus=data.connected===true}
 catch{activityLinkStatus=null}
 finally{activityLinkLoading=false;if(route==='settings')render()}
}
async function loadMemberCredentialStatus(){
 if(!admin)return;
 try{
  const data=await memberApi('adminAccountStates');
  memberCredentialIds=new Set(Array.isArray(data.activeMemberIds)?data.activeMemberIds:[]);
 }catch(err){
  memberCredentialIds=null;
  if(route==='riders')toast('Δεν φορτώθηκε η κατάσταση κωδικών: '+(err?.message||'Σφάλμα'));
  return;
 }
 if(route==='riders')render();
}
function memberName(){return memberAccount?.name||''}
async function memberApi(action,fields={}){
 if(!accountApiUrl||accountApiUrl===API_URL)throw Error('Η υπηρεσία προφίλ δεν είναι διαθέσιμη.');
 const response=await fetch(accountApiUrl,{method:'POST',
  headers:{'Content-Type':'application/json'},cache:'no-store',
  body:JSON.stringify({action,memberToken,adminToken,...fields})});
 const data=await response.json();if(!response.ok||!data?.ok)throw Error(data?.error||'Η ενέργεια απέτυχε.');
 return data;
}
function memberSignedIn(data){
 if(!data?.memberToken||!data?.member?.name)throw Error('Η υπηρεσία σύνδεσης δεν επέστρεψε έγκυρα στοιχεία.');
 gameReset();memberToken=data.memberToken;memberAccount=data.member;
 writeLocal(memberSessionKey,memberToken);
 writeLocal('voltesLastSignupName',memberAccount.name);
 bikeCloud.loaded=false;bikeLastFetch=0;bikeDetailsEditId='';bikeDetailsFieldKey='';
 resetBikeWizard();
}
async function restoreMemberSession(){
 if(!memberToken)return;
 try{
  const result=await memberApi('session');
  memberAccount=result.member;
  writeLocal('voltesLastSignupName',memberAccount.name);
 }catch{
  memberToken='';memberAccount=null;writeLocal(memberSessionKey,'');
 }
 render();
}
async function memberLogout(){
 try{if(memberToken)await memberApi('logout')}catch{}
 gameReset();memberToken='';memberAccount=null;writeLocal(memberSessionKey,'');
 bikeCloud={bikes:[],services:[],maintenance:[],memberKm:0,loaded:false,member:''};
 bikeLastFetch=0;resetBikeWizard();navigate('members');
}
let signupTokens;try{signupTokens=JSON.parse(readLocal('voltesSignupTokens','{}'));if(!signupTokens||typeof signupTokens!=='object'||Array.isArray(signupTokens))signupTokens={}}catch{signupTokens={}}
sessionStorage.removeItem('voltesAdminPin');
function newToken(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')}
function saveSignupTokens(){return writeLocal('voltesSignupTokens',JSON.stringify(signupTokens))}
const app=document.querySelector('#app'),nav=document.querySelector('#nav');
async function api(action,fields={}){
 if(!API_URL)throw Error('Χρειάζεται σύνδεση με το Supabase (config.js).');
 const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...fields,pin:pin||undefined,adminToken:adminToken||undefined,memberToken:memberToken||undefined,...(action==='state'?{signupTokens}: {})})});
 const data=await response.json();if(!response.ok)throw Error(data.error||'Σφάλμα επικοινωνίας');return data;
}
async function refresh(){const result=await api('state');db={rides:result.rides||[],riders:result.riders||[],members:result.members||0,routeTemplates:result.routeTemplates||[],publicMembers:result.publicMembers||[]};admin=!!result.admin;if(!admin&&adminToken){adminToken='';writeLocal('voltesAdminToken','')}completionV2=result.capabilities?.rideCompletionV2===true;if(!admin){trashItems=[];trashError='';backupDraft=null;backupFilename=''}render()}
async function perform(action,fields,success){try{await api(action,fields);await refresh();return true}catch(e){toast(e.message);return false}}
const embeddedAdminRoute=(()=>{if(window.self===window.top)return "";const k=new URLSearchParams(location.search).get("adminView");return ["new","settings","backup","riders","stats","routes","trash"].includes(k)?k:""})();
document.addEventListener?.('visibilitychange',()=>{if(!document.hidden&&route==='settings'&&memberAccount)void loadActivityLinkStatus()});
async function start(){
 if(!API_URL){app.innerHTML='<p class="alert">Η εφαρμογή χρειάζεται ρύθμιση του Supabase. Συμπλήρωσε το API_URL στο config.js σύμφωνα με το README.</p>';return}
 try{await refresh();if(embeddedAdminRoute)navigate(admin?embeddedAdminRoute:'auth');await restoreMemberSession();await autoSyncBikeCloud()}catch(e){if(route==='bikeHistory'||route==='bikeService'||route==='bikeDetails'||route==='bikeMaintenance')toast(e.message);else if(!db.publicMembers.length)app.innerHTML=`<p class="alert">${safe(e.message)}</p>`}
}
const datefmt=d=>new Date(d+'T12:00:00').toLocaleDateString('el-GR',{day:'2-digit',month:'2-digit',year:'numeric'});
function toast(v){message=v;render()}
let memberDirectoryOrigin='members',directorySelectedName='',directoryView='members';
if(typeof document.addEventListener==='function')document.addEventListener('visibilitychange',()=>{if(!document.hidden&&memberAccount&&(route==='members'||route==='memberProfile'))void gameCall('state')});
 function navigate(v){if(v!==route){gamePreviewItem='';if(v==='activityGame'){gameStoreGroup='';gameStoreFilter='';gameStorePage=1;}}if(v==='memberDirectory'&&route!=='memberDirectory'){directorySelectedName='';directoryView='members';memberDirectoryOrigin=route==='communityGame'&&gameTab==='members'?'communityGame':route==='more'?'more':'members';}if(v==='sportGame')gameTab='activity';if(v==='activityAppearance')gameTab='owned';if(v==='bikeDetails'){bikeDetailsEditId='';bikeDetailsFieldKey='';bikeLastFetch=0;autoSyncBikeCloud().catch(e=>toast(e.message))}if(v==='bikeMaintenance'){bikeLastFetch=0;autoSyncBikeCloud().catch(e=>toast(e.message))}if(v==='bikeService'){resetBikeWizard();autoSyncBikeCloud().catch(e=>toast(e.message))}if(v==='bikeHistory'){autoSyncBikeCloud().catch(e=>toast(e.message))}if(v==='new')quickRideState={day:'',date:'',period:'',time:'',showTimePicker:false,routeId:'',placeMode:'mavili',customPlace:'',step:1};route=v;if(v==='history')historyLimit=5;nav.classList.add('hidden');document.querySelector('[data-bottom-route="menu"]')?.setAttribute('aria-expanded','false');render();if(v==='settings'&&memberAccount)void loadActivityLinkStatus();if(v==='activityAppearance')gameTab='owned';if((['activityGame','activityAppearance','sportGame','communityGame','memberDirectory'].includes(v))&&memberAccount){void gameCall('state');render();}if(v==='activityAdmin'&&admin)void gameCall('admin_state',{},true);if((v==='members'||v==='memberProfile')&&memberAccount){void gameCall('state');}if(v==='trash'&&admin)loadTrash().catch(e=>toast(e.message));if(v==='riders'&&admin){memberCredentialIds=null;loadMemberCredentialStatus().catch(e=>toast(e.message))}if(v==='settings'&&admin)loadKeepaliveInfo().catch(e=>toast(e.message));if(v==='auth')document.querySelector('#login input[name="pin"]')?.focus({preventScroll:true});document.querySelector(".shell").scrollTo(0,0)}
function renderNotice(){return message?`<p class="alert" role="status">${safe(message)}</p>`:''}
function stats(){let completed=db.rides.filter(x=>x.done);return `<section class="metrics"><div class="metric"><b>${completed.length}</b><small>Βόλτες</small></div><div class="metric"><b>${Math.round(completed.reduce((a,x)=>a+Number(x.km||0),0))}</b><small>Χιλιόμετρα</small></div><div class="metric"><b>${(admin?db.riders.filter(x=>x.member).length:db.members)}</b><small>Μέλη</small></div></section>`}
function expiredRide(r){return !r.done&&Date.now()-new Date(String(r.date)+'T'+String(r.time||'10:00')+':00').getTime()>86400000}
function active(){return db.rides.filter(r=>!r.done&&!expiredRide(r)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time))}
function completed(){return db.rides.filter(r=>r.done).sort((a,b)=>(b.date+(b.time||'')).localeCompare(a.date+(a.time||'')))}
function weatherHtml(w){if(!w)return '';const dir=['Β','ΒΑ','Α','ΝΑ','Ν','ΝΔ','Δ','ΒΔ'][Math.round(Number(w.direction||0)/45)%8];const time=new Date(w.updatedAt).toLocaleTimeString('el-GR',{timeZone:'Europe/Athens',hour:'2-digit',minute:'2-digit',hour12:false});const fmt=x=>Number.isFinite(Number(x))?Math.round(Number(x)):'—';const code=Number(w.code);const symbol=code===0?'☀️':code<=3?'⛅':code>=51&&code<=82?'🌧️':code>=95?'⛈️':'☁️';return `<div class="ride-weather"><div class="weather-grid"><div><span>${symbol}</span><b>${fmt(w.temperature)}°C</b><small>${code===0?'Ήλιος':code<=3?'Λίγα νέφη':code>=51?'Βροχή':'Συννεφιά'}</small></div><div><span>🌬️</span><b>${fmt(w.wind)} km/h</b><small>${dir} · Ριπές ${fmt(w.gust)}</small></div><div><span>🌧️</span><b>${fmt(w.rain)}%</b><small>Βροχή</small></div></div><p class="weather-updated">Τελευταία ενημέρωση ${safe(time)}</p></div>`}
function rideCard(r){let n=r.done?(r.attendeeCount??(r.attendees||[]).length):(r.signupCount??(r.signups||[]).length);return `<article class="card ride-card"><div class="ride-heading"><strong class="ride-title">${safe(r.title||'Ποδηλατική βόλτα')}</strong></div><p class="ride-date">📅 ${datefmt(r.date)} · ${safe(rideDeparture(r))}</p>${r.place?`<p class="ride-meeting">📍 Σημείο συνάντησης: ${safe(r.place)}</p>`:''}<div class="ride-metrics"><div class="ride-metric"><span aria-hidden="true">🚴</span><b>${r.done?safe(r.km)+' km':(r.estimate?safe(r.estimate)+' km':'—')}</b><small>${r.done?'Απόσταση':'Εκτίμηση απόστασης'}</small></div><div class="ride-metric"><span aria-hidden="true">👥</span><b>${n}</b><small>${r.done?'Συμμετέχοντες':'Δηλώσεις συμμετοχής'}</small></div></div>${r.done?`<p class="muted">Υψομετρική ανάβαση: ${r.elevationGain==null?'—':safe(r.elevationGain)+' m'} · Χρόνος κίνησης: ${r.movingMinutes==null?'—':safe(formatMovingTime(r.movingMinutes))}</p>`:''}${r.routePoints?.length?`<div class="ride-route"><b>Διαδρομή</b><p>${r.routePoints.map(safe).join(' → ')}</p></div>`:''}${admin&&r.done?`<p>Μέση ταχύτητα: <b>${safe(r.speed)} km/h</b></p><p class="muted">Συμμετείχαν: ${(r.attendees||[]).map(safe).join(', ')||'—'}</p>${r.slowdownNotes?`<p class="note">Ιδιωτική παρατήρηση Admin: ${safe(r.slowdownNotes)}</p>`:''}${r.slowed?.length?`<p class="note">Παρατήρηση ρυθμού: ${r.slowed.map(safe).join(', ')}</p>`:''}`:''}${!r.done&&r.publicForecastMinutes!=null?`<p class="muted">Εκτιμώμενη διάρκεια: <b>${safe(formatMovingTime(r.publicForecastMinutes))}</b> </p>`:""}${!r.done?weatherHtml(r.weather):''}${admin&&!r.done&&r.forecast?`<p class="note">Μόνο Admin · Εσωτερική πρόβλεψη: ${safe(formatMovingTime(r.forecast.minutes))} · ${safe(r.forecast.speed)} km/h · ${r.forecast.source==="history"?"Ιστορικό ("+safe(r.forecast.samples)+" βόλτες)":"Προεπιλεγμένη ταχύτητα"}</p>`:""}${admin&&!r.done?`<p class="note">Δηλώσεις: ${(r.signups||[]).map(x=>safe(x.name)).join(', ')||'Καμία'}</p>`:''}<div class="actions">${!r.done?`<button class="btn secondary" data-do="${r.mySignup?'cancelSignup':'signup'}" data-id="${r.id}">${r.mySignup?'Ακύρωση συμμετοχής':'Δήλωση συμμετοχής'}</button>${admin?`<button class="btn" data-do="finish" data-id="${r.id}">Ολοκλήρωση</button>`:''}`:''}${admin?`<button class="btn secondary" data-do="${r.done?'editDone':'editPlanned'}" data-id="${r.id}">✏️ Επεξεργασία</button>`:'' }${admin?`<button class="btn danger" data-do="delete" data-id="${r.id}">Διαγραφή</button>`:''}</div></article>`}
function home(){const next=active();return `${stats()}<h2>Προγραμματισμένες βόλτες</h2>${next.length?next.map(rideCard).join(''):'<p class="empty">Δεν υπάρχουν προγραμματισμένες βόλτες.</p>'}`}
function memberHub(){
 if(memberAccount){return memberProfilePage();}
 return '<h1>Το προφίλ σου</h1><section class="card member-access"><h2>🚴 Καλώς ήρθες!</h2><p class="muted">Συνδέσου για το προσωπικό σου προφίλ, τα ποδήλατα και τα σέρβις σου. Δεν χρειάζεται email.</p><div class="member-access-actions"><button type="button" class="btn" data-go="memberLogin">Σύνδεση</button><button type="button" class="btn secondary" data-go="memberRegister">+ Νέα εγγραφή</button></div><p class="note">Ήδη καταχωρισμένο μέλος; Ο Admin θα σου δώσει τον πρώτο κωδικό.</p></section>';
}
function publicMembers(){
 const ordered=[...db.publicMembers].sort((a,b)=>(Number(b.activityCount)||0)-(Number(a.activityCount)||0)||String(a.name).localeCompare(String(b.name),'el'));
 const total=Math.max(0,Number(ordered[0]?.activityTotal)||0);
 const intro=total?`<p class="member-activity-intro">Κατάταξη βάσει συμμετοχών σε όλες τις ${total} ολοκληρωμένες βόλτες της ομάδας.</p>`:'<p class="member-activity-intro">Η κατάταξη θα εμφανιστεί μετά την πρώτη ολοκληρωμένη βόλτα.</p>';
 const chosen=ordered.find(p=>p.name===directorySelectedName),approved=memberAccount&&gameOwner===memberToken&&gameData?.status==='approved'?gameData.members||[]:[];
 if(chosen){const profile=approved.find(p=>p.name===chosen.name);return pageToolbar(safe(chosen.name),'','','directoryBack')+'<section class="card game-card">'+(profile?gamePublicProfile(profile):'<div class="game-identity"><div class="game-identity-top"><div class="game-identity-avatar">'+riderAvatar(chosen)+'</div><h2>'+safe(chosen.name)+'</h2></div></div>')+(!profile?'<div class="game-history-grid"><div><span>Συμμετοχές</span><b>'+gfmt(chosen.activityCount)+'/'+gfmt(chosen.activityTotal)+'</b></div><div><span>Χλμ. ομάδας</span><b>'+gfmt(chosen.activityKm)+'</b></div></div>'+(memberAccount?'<p class="muted">Τα στοιχεία επιβράβευσης δεν είναι ακόμη διαθέσιμα.</p>':'<p class="muted">Συνδέσου για τα πλήρη στοιχεία προφίλ.</p>'):'')+'</section>'}
 const tabs='<div class="game-grid directory-tabs">'+[['members','Μέλη ομάδας'],['ranking','Κατάταξη']].map(([k,t])=>gbtn(t,'directoryTab','data-view="'+k+'" aria-pressed="'+(directoryView===k)+'"')).join('')+'</div>';
 if(directoryView==='ranking'){const x=memberAccount&&gameOwner===memberToken&&gameData?.status==='approved'?gameData:null;return pageToolbar('Μέλη &amp; κατάταξη',memberDirectoryOrigin,memberAccount?'refresh':'')+'<section class="card game-card">'+tabs+(x?gameDirectoryRanking(x):'<p class="muted">'+(memberAccount?(gameBusy?'Φόρτωση κατάταξης…':'Δεν φορτώθηκε η κατάταξη. Πάτησε ανανέωση.'):'Συνδέσου για να δεις την αθλητική κατάταξη.')+'</p>')+'</section>'}
 const cards=ordered.map(person=>{
  const attended=Math.min(total,Math.max(0,Number(person.activityCount)||0));
  const pct=total?Math.round(attended/total*100):0;
  const level=total>=5?(pct>=70?'Υψηλή συμμετοχή':pct>=30?'Τακτική συμμετοχή':'Περιστασιακή συμμετοχή'):'';
  const activity=total?`<div class="member-activity"><span>Συμμετοχές <b>${attended}/${total}</b> · <b>${pct}%</b></span><div class="member-activity-km">Χλμ. ομάδας: <b>${Number(person.activityKm||0).toLocaleString('el-GR',{maximumFractionDigits:2})}</b></div><div class="member-activity-track" role="progressbar" aria-label="Ποσοστό συμμετοχής" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div></div>`:'';
  return `<article class="card member-card">${riderAvatar(person)}<div class="member-details"><strong class="rider-name">${safe(person.name)}</strong><div class="member-meta"><span class="rider-status is-member">Μέλος</span>${level?`<span class="member-activity-label">${level}</span>`:''}</div>${activity}</div><div class="member-select"><button type="button" class="btn secondary" data-game="directoryProfile" data-person="${safe(person.name)}">Προφίλ μέλους</button></div></article>`;
 }).join('');
 return `${pageToolbar("Μέλη &amp; κατάταξη",memberDirectoryOrigin,memberAccount?"refresh":"")}<section class="card game-card directory-switch">${tabs}</section>${intro}<div class="member-list">${cards||'<p class="empty">Δεν έχουν προστεθεί μέλη ακόμη.</p>'}</div>`;
}

const validMemberCredential=x=>typeof x==='string'&&x!=='1234'&&(/^\d{4,8}$/.test(x)||(x.length>=5&&x.length<=15&&x.trim()===x&&!/[\u0000-\u001f\u007f]/.test(x)));
function matchesMemberCredential(value,type){return validMemberCredential(value)&&(type==="pin"?/^\d{4,8}$/.test(value):value.length>=5&&value.length<=15)}
app.addEventListener("change",e=>{const sel=e.target;if(sel.name!=="credentialType")return;const isPin=sel.value==="pin";for(const input of sel.form.querySelectorAll('input[autocomplete="new-password"]')){input.value="";input.inputMode=isPin?"numeric":"text";input.minLength=isPin?4:5;input.maxLength=isPin?8:15;if(isPin)input.pattern="[0-9]{4,8}";else input.removeAttribute("pattern")}});
function memberRegisterPage(){
 if(memberAccount)return memberProfilePage();
 return `<h1>Εγγραφή νέου μέλους</h1><section class="card member-account-page">
  <p class="muted">Δημιούργησε το προσωπικό σου προφίλ χωρίς email. Κράτησε τον κωδικό σου. Αν τον θυμάσαι, μπορείς να τον αλλάξεις μόνος σου. Ο Admin βοηθά μόνο όταν τον ξεχάσεις.</p>
  <form id="memberRegisterForm" autocomplete="on">
   <label>Ψευδώνυμο<input name="username" required minlength="2" maxlength="70" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="π.χ. seemsfunny"></label>
   <label>Όνομα<input name="firstName" required minlength="1" maxlength="50" autocomplete="given-name" placeholder="Το όνομά σου"></label>
   <label>Επώνυμο<input name="lastName" required minlength="1" maxlength="50" autocomplete="family-name" placeholder="Το επώνυμό σου"></label>
   <label>Τύπος νέου κωδικού<select name="credentialType"><option value="password">Κωδικός · 5–15 χαρακτήρες</option><option value="pin">PIN · 4–8 ψηφία</option></select></label><label>PIN ή προσωπικός κωδικός<input type="password" name="password" required minlength="5" maxlength="15" autocomplete="new-password" placeholder="PIN 4–8 ή κωδικός 5–15"></label>
   <label>Επιβεβαίωση κωδικού<input type="password" name="confirmPassword" required minlength="5" maxlength="15" autocomplete="new-password"></label>
   <div class="member-access-actions"><button class="btn" type="submit">Δημιουργία προφίλ</button><button class="btn secondary" type="button" data-go="members">Πίσω</button></div>
  </form>
 </section>`;
}
function memberLoginPage(){
 if(memberAccount)return memberProfilePage();
 return `<h1>Σύνδεση μέλους</h1><section class="card member-account-page">
  <p class="muted">Συνδέσου με το όνομα ή ψευδώνυμο και τον προσωπικό σου κωδικό.</p>
  <form id="memberLoginForm" autocomplete="on">
   <label>Ψευδώνυμο<input name="name" required maxlength="70" autocomplete="username" autocapitalize="off" value="${safe(readLocal('voltesLastSignupName'))}"></label>
   <label>PIN ή κωδικός<input type="password" name="password" required autocomplete="current-password" minlength="4" maxlength="64"></label>
   <div class="member-access-actions"><button class="btn" type="submit">Σύνδεση</button><button class="btn secondary" type="button" data-go="memberRegister">Νέα εγγραφή</button></div>
  </form>
  <p class="note">Ξέχασες τον κωδικό; Ζήτησε από τον Admin προσωρινό κωδικό επαναφοράς, με ισχύ μία ώρα.</p>
  <button type="button" class="btn secondary" data-go="memberRecovery">Έχω κωδικό επαναφοράς</button>
 </section>`;
}
let bootstrapMemberName='';
function memberBootstrapPage(){return pageToolbar('Νέος προσωπικός κωδικός','memberLogin')+'<section class="card member-account-page"><p>Πριν συνδεθείς, όρισε τον δικό σου προσωπικό κωδικό (PIN 4–8 ψηφίων ή κωδικό 5–15 χαρακτήρων).</p><form id="memberBootstrapForm"><label>Όνομα<input value="'+safe(bootstrapMemberName)+'" readonly></label><label>Αρχικός κωδικός<input type="password" name="currentPassword" autocomplete="current-password" minlength="4" maxlength="4" required></label><label>Τύπος νέου κωδικού<select name="credentialType"><option value="password">Κωδικός · 5–15 χαρακτήρες</option><option value="pin">PIN · 4–8 ψηφία</option></select></label><label>Νέο PIN ή κωδικός<input name="newPassword" type="password" autocomplete="new-password" minlength="5" maxlength="15" required></label><label>Επιβεβαίωση<input name="confirmPassword" type="password" autocomplete="new-password" minlength="5" maxlength="15" required></label><button class="btn" type="submit">Αποθήκευση και σύνδεση</button></form></section>'}
function memberRecoveryPage(){
 if(memberAccount)return memberProfilePage();
 return `<h1>Επαναφορά προσωπικού κωδικού</h1><section class="card member-account-page">
  <p class="muted">Ζήτησε έγκριση από τον Admin. Θα σου δώσει έναν προσωρινό κωδικό που ισχύει για <b>1 ώρα</b> και μόνο για μία αλλαγή.</p>
  <form id="memberRecoveryForm" autocomplete="off">
   <label>Όνομα ή ψευδώνυμο<input name="name" required maxlength="70" autocomplete="username" value="${safe(readLocal('voltesLastSignupName'))}"></label>
   <label>Προσωρινός κωδικός 1 ώρας<input name="resetCode" required maxlength="35" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX"></label>
   <label>Τύπος νέου κωδικού<select name="credentialType"><option value="password">Κωδικός · 5–15 χαρακτήρες</option><option value="pin">PIN · 4–8 ψηφία</option></select></label><label>Νέος προσωπικός κωδικός<input type="password" name="newPassword" required minlength="5" maxlength="15" autocomplete="new-password"></label>
   <label>Επιβεβαίωση νέου κωδικού<input type="password" name="confirmPassword" required minlength="5" maxlength="15" autocomplete="new-password"></label>
   <div class="member-access-actions"><button type="submit" class="btn">Αποθήκευση νέου κωδικού</button><button type="button" class="btn secondary" data-go="memberLogin">Πίσω</button></div>
  </form>
  <p class="note">Ο προσωρινός κωδικός ακυρώνεται αμέσως μετά την επιτυχημένη χρήση ή όταν περάσει η μία ώρα.</p>
 </section>`;
}
function memberProfilePage(){
 if(!memberAccount)return memberLoginPage();
 const member=db.publicMembers.find(x=>x.name===memberName());
 const total=Number(member?.activityTotal||0),count=Number(member?.activityCount||0);
 const km=Number(member?.activityKm||0).toLocaleString('el-GR',{maximumFractionDigits:2});
 const gx=gameOwner===memberToken&&gameData?.status==='approved'?gameData:null;
 return `<h1>Το προφίλ μου</h1><section class="card member-profile">
  ${gx?gameIdentity(gx,member||{name:memberName()},true):`<div class="member-profile-head">${member?riderAvatar(member):'<span class="rider-avatar avatar-initials" aria-hidden="true">🚴</span>'}<div><h2>${safe(memberName())}</h2><p class="muted">Προσωπικό προφίλ μέλους</p></div></div>`}
  <div class="member-profile-metrics"><div><b>${count}/${total}</b><small>Συμμετοχές</small></div><div><b>${km}</b><small>Χλμ. ομάδας</small></div></div>
  <h3 class="profile-tools-title">Το ποδήλατό μου</h3>
  <div class="profile-tools" role="group" aria-label="Ποδήλατα και σέρβις">
   <button type="button" class="profile-tool" data-go="bikeDetails"><span aria-hidden="true">🚴</span><strong>Πληροφορίες ποδηλάτου</strong></button>
   <button type="button" class="profile-tool" data-go="bikeMaintenance"><span aria-hidden="true">🔧</span><strong>Προγραμματισμένοι έλεγχοι</strong></button>
   <button type="button" class="profile-tool" data-go="bikeService"><span aria-hidden="true">＋</span><strong>+ Νέο σέρβις</strong></button>
   <button type="button" class="profile-tool" data-go="bikeHistory"><span aria-hidden="true">◷</span><strong>Προβολή παλιών σέρβις</strong></button>
  </div>
  <details class="member-profile-options"><summary>⚙ Ρυθμίσεις προφίλ</summary>
   <label class="btn secondary avatar-picker">Αλλαγή φωτογραφίας<input type="file" accept="image/jpeg,image/png,image/webp" data-member-avatar aria-label="Φωτογραφία προφίλ"></label>
   ${member?.avatar_data_url?'<button type="button" class="btn secondary" data-do="memberRemoveAvatar">Αφαίρεση φωτογραφίας</button>':''}
   <details class="member-password-panel"><summary>Αλλαγή προσωπικού κωδικού</summary>
   <form id="memberPasswordForm">
    <label>Τρέχων κωδικός<input type="password" name="currentPassword" required minlength="4" maxlength="64" autocomplete="current-password"></label>
    <label>Τύπος νέου κωδικού<select name="credentialType"><option value="password">Κωδικός · 5–15 χαρακτήρες</option><option value="pin">PIN · 4–8 ψηφία</option></select></label><label>Νέος κωδικός<input type="password" name="newPassword" required minlength="5" maxlength="15" autocomplete="new-password"></label>
    <label>Επιβεβαίωση<input type="password" name="confirmPassword" required minlength="5" maxlength="15" autocomplete="new-password"></label>
    <button type="submit" class="btn">Αλλαγή κωδικού</button>
   </form>
   </details>
  </details>
 </section>`+gameProfileCard();
}
function upcoming(){return `<h1>Προγραμματισμένες βόλτες</h1>${admin?'<button class="btn" data-go="new">+ Νέα βόλτα</button>':''}${active().length?active().map(rideCard).join(''):'<p class="empty">Καμία προγραμματισμένη βόλτα.</p>'}`}
function history(){const rides=completed();return `${rides.length?rides.slice(0,historyLimit).map(rideCard).join(''):'<p class="empty">Καμία ολοκληρωμένη διαδρομή.</p>'}${rides.length>historyLimit?'<div class="actions archive-actions"><button class="btn secondary" data-do="moreHistory">Παλαιότερες διαδρομές</button></div>':''}`}
function routeChoices(){return '<option value="">Χωρίς αποθηκευμένη διαδρομή</option>'+db.routeTemplates.map(r=>'<option value="'+safe(r.id)+'">'+safe(r.name)+'</option>').join('')}

/* Four-step quick ride creation, with the date always resolved in Europe/Athens. */
let quickRideState={day:'',date:'',period:'',time:'',showTimePicker:false,routeId:'',placeMode:'mavili',customPlace:'',step:1};
function greekDay(offset=0){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
 return new Date(Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day)+offset)).toISOString().slice(0,10);
}
function quickDate(){return quickRideState.day==='today'?greekDay():quickRideState.day==='tomorrow'?greekDay(1):quickRideState.date}
function rideDeparture(r){return r.time||({morning:'Πρωί',noon:'Μεσημέρι',afternoon:'Απόγευμα'}[r.timePeriod]||'Ώρα υπό συνεννόηση')}
function quickOption(label,field,value,active){
 return '<button type="button" class="quick-option'+(active?' selected':'')+'" data-do="quickPick" data-field="'+field+'" data-value="'+safe(value)+'" aria-pressed="'+(active?'true':'false')+'">'+safe(label)+(active?' ✓':'')+'</button>';
}
function quickCompletedStep(number,heading,answer){
 return '<div class="quick-completed"><span class="quick-completed-label"><b>'+number+'. '+safe(heading)+'</b><span>'+safe(answer)+'</span></span><button type="button" class="btn secondary quick-change" data-do="quickEdit" data-step="'+number+'">Αλλαγή</button></div>';
}
function newRide(){
 const q=quickRideState,date=quickDate(),routes=[...db.routeTemplates].sort((a,b)=>(Number(b.usageCount)||0)-(Number(a.usageCount)||0)||a.name.localeCompare(b.name,'el'));
 const chosen=routes.find(t=>t.id===q.routeId);
 const timeLabel={morning:'Πρωί',noon:'Μεσημέρι',afternoon:'Απόγευμα'};
 const when=!!date,period=!!q.period;
 const step=Math.min(Math.max(1,Number(q.step)||1),4);
 let body='';
 if(step>1&&when)body+=quickCompletedStep(1,'Ημέρα',datefmt(date));
 if(step>2&&period)body+=quickCompletedStep(2,'Αναχώρηση',(timeLabel[q.period]||'')+(q.time?' · '+q.time:' · ώρα υπό συνεννόηση'));
 if(step>3&&chosen)body+=quickCompletedStep(3,'Διαδρομή',chosen.name+(chosen.estimate?' · '+chosen.estimate+' χλμ.':''));
 if(step===1){
  body+='<section class="card quick-step"><h2>1. Πότε θα πάτε βόλτα;</h2><div class="quick-options">'+
  quickOption('Σήμερα','day','today',q.day==='today')+quickOption('Αύριο','day','tomorrow',q.day==='tomorrow')+quickOption('Γράψε ημέρα','day','other',q.day==='other')+'</div>'+
  (q.day==='other'?'<label>Ημερομηνία <input type="date" name="customDate" id="quickCustomDate" required min="'+greekDay()+'" value="'+safe(q.date)+'"></label>':'')+'</section>';
 }else if(step===2&&when){
  body+='<section class="card quick-step"><h2>2. Πότε θα ξεκινήσετε;</h2><div class="quick-options">'+
  quickOption('Πρωί','period','morning',q.period==='morning')+quickOption('Μεσημέρι','period','noon',q.period==='noon')+quickOption('Απόγευμα','period','afternoon',q.period==='afternoon')+'</div>'+
  (period?'<button type="button" class="btn secondary quick-set-time" data-do="quickToggleTime">'+(q.showTimePicker?'Χωρίς ακριβή ώρα':'🕒 Ορισμός ακριβούς ώρας')+'</button>'+(q.showTimePicker?'<label>Ακριβής ώρα αναχώρησης<input type="time" id="quickTime" name="departureTime" value="'+safe(q.time)+'"></label>':'<p class="note">Η ακριβής ώρα μένει υπό συνεννόηση.</p>')+'<button type="button" class="btn quick-next" data-do="quickNext">Επόμενο</button>':'')+'</section>';
 }else if(step===3&&when&&period){
  body+='<section class="card quick-step"><h2>3. Επιλογή διαδρομής</h2><p class="note">Πρώτες εμφανίζονται οι συχνότερες.</p><div class="quick-route-list">'+routes.map(t=>quickOption(t.name+(t.estimate?' · '+t.estimate+' χλμ.':''),'routeId',t.id,q.routeId===t.id)).join('')+'</div></section>';
 }else if(step===4&&when&&period&&chosen){
  body+='<section class="card quick-step"><h2>4. Σημείο συνάντησης</h2><div class="quick-options">'+
  quickOption('Πλατεία Μαβίλη','placeMode','mavili',q.placeMode==='mavili')+quickOption('Γράψε σημείο','placeMode','other',q.placeMode==='other')+'</div>'+
  (q.placeMode==='other'?'<label>Σημείο συνάντησης<input required maxlength="120" name="customPlace" placeholder="Γράψε το σημείο" value="'+safe(q.customPlace)+'"></label>':'<p class="note">📍 Πλατεία Μαβίλη</p>')+
  '<div class="quick-review"><strong>Έτοιμη για δημοσίευση</strong><p>📅 '+datefmt(date)+' · '+(q.time?safe(q.time):timeLabel[q.period]+' (ώρα υπό συνεννόηση)')+'</p><p>🚴 '+safe(chosen.name)+'</p></div><button class="btn" type="submit">Δημοσίευση βόλτας</button></section>';
 }
 return '<h1>🚴 Γρήγορη νέα βόλτα</h1><form id="quickRideForm">'+body+'</form><div class="actions"><button type="button" class="btn secondary" data-go="newDetailed">Περισσότερες ρυθμίσεις</button></div>';
}

function detailedRide(){return `<h1>+ Νέα βόλτα</h1><div class="card"><form id="createRide"><label>Αποθηκευμένη διαδρομή <select name="routeTemplateId" id="rideTemplateSelect">${routeChoices()}</select></label><div id="selectedRoutePoints" class="note"></div><label>Ημερομηνία <input required type="date" name="date" min="2020-01-01" value="${today()}"></label><label>Ώρα <input required type="time" name="time" value="09:00"></label><label>Σημείο συνάντησης <input id="meetingPlaceInput" required maxlength="120" name="place" placeholder="π.χ. Πλατεία Μαβίλη" autocomplete="off" aria-controls="meetingPlaceSuggestions" aria-expanded="false"></label><div id="meetingPlaceSuggestions" class="meeting-place-options" role="group" aria-label="Προηγούμενα σημεία συνάντησης" hidden></div><label>Τίτλος (προαιρετικά) <input maxlength="100" name="title" placeholder="π.χ. Γύρος λίμνης"></label><label>Τύπος διαδρομής <select name="routeType"><option value="flat">Επίπεδη — 20 km/h</option><option value="mixed">Μικτή — 12 km/h</option><option value="mountain">Ορεινή — 9 km/h</option></select></label><label>Εκτιμώμενα χιλιόμετρα (προαιρετικά) <input type="number" min="1" max="1000" step="0.1" name="estimate"></label><div id="newRideForecast" class="note" role="status"></div><button class="btn">Δημοσίευση βόλτας</button></form></div>`}
function routeEditor(){return '<h2>Στοιχεία νέας διαδρομής</h2><form id="saveRouteForm"><label>Όνομα διαδρομής <input name="name" maxlength="100" required placeholder="π.χ. Βλαχόστρατα – Αμπέλια"></label><label>Βασικά σημεία με τη σειρά (2–6, χωρισμένα με κόμμα) <textarea name="points" required rows="2" placeholder="Ιωάννινα, Βλαχόστρατα, Αμπέλια, Ιωάννινα"></textarea></label><label>Τύπος <select name="routeType"><option value="flat">Επίπεδη</option><option value="mixed">Μικτή</option><option value="mountain">Ορεινή</option></select></label><label>Χιλιόμετρα (προαιρετικά) <input name="estimate" type="number" min="1" max="1000" step="0.1"></label><button class="btn secondary">Αποθήκευση για επόμενες βόλτες</button></form>'}
function addRoutePage(){return `<h1>+ Προσθήκη διαδρομής</h1><div class="card">${routeEditor()}</div>`}
function savedRoutesPage(){
 const types={flat:'Επίπεδη',mixed:'Μικτή',mountain:'Ορεινή'};
 return `<h1>Αποθηκευμένες διαδρομές</h1><div class="actions"><button type="button" class="btn" data-go="routeAdd">+ Προσθήκη διαδρομής</button></div>${db.routeTemplates.length?db.routeTemplates.map(t=>`<article class="card"><h2>${safe(t.name)}</h2><p class="note">${(t.points||[]).map(safe).join(' → ')}</p><p class="muted">${types[t.route_type]||'Επίπεδη'}${t.estimate?' · '+safe(t.estimate)+' km':''}</p><div class="actions"><button type="button" class="btn secondary" data-do="useSavedRoute" data-id="${safe(t.id)}">Νέα βόλτα με αυτή τη διαδρομή</button><button type="button" class="btn secondary" data-do="editRoute" data-id="${safe(t.id)}">Επεξεργασία</button></div></article>`).join(''):'<p class="empty">Δεν υπάρχουν αποθηκευμένες διαδρομές.</p>'}`;
}
function editRoutePage(){
 const t=db.routeTemplates.find(x=>x.id===window.currentRouteId);
 if(!t)return '<p class="alert">Η διαδρομή δεν βρέθηκε.</p>';
 const types=[['flat','Επίπεδη'],['mixed','Μικτή'],['mountain','Ορεινή']];
 return `<h1>Επεξεργασία διαδρομής</h1><div class="card"><form id="editRouteForm" data-id="${safe(t.id)}"><label>Όνομα διαδρομής <input name="name" maxlength="100" required value="${safe(t.name)}"></label><label>Βασικά σημεία (2–6, με κόμμα)<textarea name="points" rows="3" required>${safe((t.points||[]).join(', '))}</textarea></label><label>Τύπος <select name="routeType">${types.map(([id,label])=>`<option value="${id}" ${t.route_type===id?'selected':''}>${label}</option>`).join('')}</select></label><label>Εκτιμώμενα χιλιόμετρα <input name="estimate" type="number" min="1" max="1000" step="0.01" value="${safe(t.estimate??'')}"></label><button type="submit" class="btn">Αποθήκευση αλλαγών</button><button type="button" class="btn secondary" data-go="routes">Ακύρωση</button></form></div>`;
}
function meetingPlaceOptions(){
 const names=['Πλατεία Μαβίλη',...db.rides.map(r=>r.place)];
 const unique=new Map();
 for(const raw of names){const name=String(raw||'').trim();if(!name||name==='Ιστορική βόλτα')continue;const key=name.toLocaleLowerCase('el-GR');if(!unique.has(key))unique.set(key,name)}
 return [...unique.values()];
}
function updateMeetingPlaceOptions(){
 const field=document.querySelector('#meetingPlaceInput'),box=document.querySelector('#meetingPlaceSuggestions');
 if(!field||!box)return;
 const query=field.value.trim().toLocaleLowerCase('el-GR');
 const matched=meetingPlaceOptions().filter(name=>name.toLocaleLowerCase('el-GR').includes(query)).slice(0,15);
 box.innerHTML=matched.map(name=>`<button class="btn secondary" type="button" data-place-pick="${safe(name)}">${safe(name)}</button>`).join('');
 box.hidden=!matched.length;field.setAttribute('aria-expanded',String(!box.hidden));
}
function syncRouteChoice(){
 const f=document.querySelector('#createRide');if(!f)return;
 const chosen=db.routeTemplates.find(x=>x.id===f.elements.namedItem('routeTemplateId').value);
 const area=document.querySelector('#selectedRoutePoints');
 if(!chosen){if(area)area.textContent='';return}
 f.elements.namedItem('title').value=chosen.name;
 f.elements.namedItem('routeType').value=chosen.route_type;
 f.elements.namedItem('estimate').value=chosen.estimate??'';
 if(area)area.textContent='Σημεία: '+(chosen.points||[]).join(' → ');
 updateNewRideForecast();
}
async function submitRideSignup(id,name){
 if(!name)return;
 signupTokens[id] ||= newToken();
 if(!saveSignupTokens()){toast('Δεν επιτρέπεται η αποθήκευση στη συσκευή. Χρειάζεται για την ακύρωση συμμετοχής.');return}
 try{
  await api('signup',{id,name,cancelToken:signupTokens[id]});
  writeLocal('voltesLastSignupName',name);
  await refresh();navigate('home');
 }catch(err){toast(err.message)}
}
function signup(r){return `<h1>Δήλωση συμμετοχής</h1><div class="card"><h2>${safe(r.title||'Ποδηλατική βόλτα')}</h2><p class="muted">${datefmt(r.date)} · ${safe(rideDeparture(r))} · ${safe(r.place)}</p><form id="signupForm" data-id="${r.id}"><label>Το όνομά σου <input required maxlength="70" name="name" autocomplete="name" value="${safe(memberName()||readLocal('voltesLastSignupName'))}" placeholder="Όνομα και επώνυμο"></label><button class="btn">Θα συμμετέχω</button></form><p class="note">Το όνομα θα είναι ορατό μόνο στους Admin. Η δήλωση αποθηκεύεται στην κοινή βάση της ομάδας.</p></div>`}
function finish(r){let names=[...new Set([...(r.signups||[]).map(x=>x.name),...db.riders.map(x=>x.name)])];return `<h1>Ολοκλήρωση βόλτας</h1><div class="card"><h2>${safe(r.title||'Ποδηλατική βόλτα')}</h2><form id="finishForm" data-id="${r.id}"><div class="ocr-box"><label>Screenshot από Strava (προαιρετικά) <input id="stravaScreenshot" type="file" accept="image/png,image/jpeg,image/webp" aria-describedby="stravaOcrHelp"></label><p id="stravaOcrHelp" class="note">Η εικόνα διαβάζεται στη συσκευή σου. Έλεγξε και διόρθωσε τις τιμές πριν αποθηκεύσεις.</p><p id="stravaOcrStatus" class="note" role="status"></p></div><label>Πραγματική απόσταση (km) <input required name="km" type="number" min="0.1" max="1000" step="0.01"></label><label>Κοινή μέση ταχύτητα (km/h) <input required name="speed" type="number" min="1" max="100" step="0.1"></label><label>Υψομετρική ανάβαση (m) <input required name="elevationGain" type="number" min="0" max="50000" step="1" inputmode="numeric"></label><label>Χρόνος κίνησης (ώρες:λεπτά) <input required name="movingTime" type="text" inputmode="text" pattern="[0-9]{1,3}:[0-5][0-9]" placeholder="1:40" maxlength="6" aria-describedby="movingTimeHelp"></label><p id="movingTimeHelp" class="note">Μόνο ο χρόνος κίνησης από το Strava, χωρίς στάσεις (π.χ. 1:40).</p><label>Σύνδεσμος Strava (προαιρετικά) <input name="strava" type="url" placeholder="https://www.strava.com/activities/..."></label><p>Πραγματικοί συμμετέχοντες — επιλέξτε όσους ήρθαν</p>${names.length?names.map((n,i)=>`<label class="check"><input type="checkbox" name="person" value="${safe(n)}" ${(r.signups||[]).some(s=>s.name===n)?'checked':''}>${safe(n)}</label>`).join(''):'<p class="note">Δεν υπάρχουν ακόμη συμμετέχοντες. Πρόσθεσέ τους πρώτα από το μητρώο ποδηλατών.</p>'}<label>Ποιος δυσκολεύτηκε να ακολουθήσει; (προαιρετικά, μόνο Admin)</label>${names.map(n=>`<label class="check"><input type="checkbox" name="slowed" value="${safe(n)}">${safe(n)}</label>`).join('')}<label>Ιδιωτική παρατήρηση Admin (προαιρετικά)<textarea name="slowdownNotes" maxlength="2000" rows="3" placeholder="Σημείωση για τον ρυθμό των επιλεγμένων συμμετεχόντων"></textarea></label>${!completionV2?'<p class="alert">Απαιτείται ενημέρωση του backend πριν αποθηκευτούν τα νέα στοιχεία. Η βόλτα δεν έχει αλλάξει.</p>':''}<button class="btn" ${!completionV2?'disabled':''}>Αποθήκευση στο ιστορικό</button></form></div>`}
function historicalRide(){
 const base=finish({title:'Παλιά βόλτα',signups:[]});
 const extras=`<label>Ημερομηνία βόλτας <input type="date" name="date" required min="2000-01-01" max="${today()}"></label><label>Ώρα εκκίνησης <input type="time" name="time" required value=""></label><label>Αποθηκευμένη διαδρομή <select name="routeTemplateId" id="historicalTemplateSelect">${routeChoices()}</select></label><p id="historicalRoutePreview" class="note"></p><label>Τίτλος (προαιρετικά) <input name="title" maxlength="100" placeholder="π.χ. Γύρος Λίμνης"></label><p class="note">Τα σημεία της διαδρομής είναι ενδεικτικά· οι παρακάμψεις και τα επιπλέον χιλιόμετρα επιτρέπονται.</p>`;
 return base.replace('<h1>Ολοκλήρωση βόλτας</h1>','<h1>+ Προσθήκη παλιάς βόλτας</h1>').replace('<h2>Παλιά βόλτα</h2>','<p class="note">Μόνο Admin · Καταχώριση διαδρομής χωρίς προηγούμενο προγραμματισμό.</p>').replace('id="finishForm" data-id="undefined"','id="historicalForm"').replace('</div><label>Πραγματική απόσταση', '</div>'+extras+'<label>Πραγματική απόσταση');
}
function syncHistoricalRoute(){
 const f=document.querySelector('#historicalForm');if(!f)return;
 const t=db.routeTemplates.find(x=>x.id===f.elements.namedItem('routeTemplateId').value);
 const preview=document.querySelector('#historicalRoutePreview');
 if(t){f.elements.namedItem('title').value=t.name;if(preview)preview.textContent='Βασικά σημεία: '+(t.points||[]).join(' → ')}
 else if(preview)preview.textContent='';
}
function editPlannedRide(r){
 if(!admin||!r||r.done)return '<p class="alert">Η βόλτα δεν είναι διαθέσιμη για επεξεργασία.</p>';
 const options='<option value="keep">Διατήρηση υπάρχουσας διαδρομής</option><option value="">Χωρίς αποθηκευμένη διαδρομή</option>'+db.routeTemplates.map(t=>'<option value="'+safe(t.id)+'">'+safe(t.name)+'</option>').join('');
 return `<h1>✏️ Επεξεργασία βόλτας</h1><section class="card"><form id="editPlannedForm" data-id="${safe(r.id)}"><div class="ride-metrics"><label>Ημερομηνία<input name="date" type="date" required value="${safe(r.date)}"></label><label>Ακριβής ώρα<input name="time" type="time" value="${safe(r.time||'')}"></label></div><label>Μέρος ημέρας<select name="timePeriod">${[['','Χωρίς επιλογή'],['morning','Πρωί'],['noon','Μεσημέρι'],['afternoon','Απόγευμα']].map(([v,l])=>'<option value="'+v+'" '+((r.timePeriod||'')===v?'selected':'')+'>'+l+'</option>').join('')}</select></label><p class="note">Η ακριβής ώρα ενεργοποιεί τον έλεγχο καιρού 30 λεπτά πριν.</p><label>Σημείο συνάντησης<input name="place" required maxlength="120" value="${safe(r.place||'')}"></label><label>Διαδρομή<select name="routeTemplateId" id="plannedRouteSelect">${options}</select></label><label>Τίτλος<input name="title" required maxlength="100" value="${safe(r.title||'Ποδηλατική βόλτα')}"></label><label>Τύπος<select name="routeType">${[['flat','Επίπεδη'],['mixed','Μικτή'],['mountain','Ορεινή']].map(([v,l])=>'<option value="'+v+'" '+(r.routeType===v?'selected':'')+'>'+l+'</option>').join('')}</select></label><label>Εκτιμώμενα χιλιόμετρα<input type="number" min="1" max="1000" step="0.01" name="estimate" value="${safe(r.estimate??'')}"></label><p class="note">Οι υπάρχουσες συμμετοχές διατηρούνται.</p><div class="actions"><button type="submit" class="btn">Αποθήκευση</button><button type="button" class="btn secondary" data-go="home">Ακύρωση</button></div></form></section>`;
}
function editCompletedRide(r){
 if(!admin||!r?.done)return '<p class="alert">Η βόλτα δεν είναι διαθέσιμη για επεξεργασία.</p>';
 const choices=[...new Set([...db.riders.map(x=>x.name),...(r.attendees||[])])];
 const chosenId=r.routeTemplateId||'';
 const optionHtml='<option value="">Χωρίς αποθηκευμένη διαδρομή</option>'+db.routeTemplates.map(t=>`<option value="${safe(t.id)}" ${t.id===chosenId?'selected':''}>${safe(t.name)}</option>`).join('');
 const currentPoints=Array.isArray(r.routePoints)?r.routePoints.join(', '):'';
 return `<h1>Επεξεργασία βόλτας</h1><div class="card"><p class="muted">📅 ${datefmt(r.date)} · ${safe(r.time||'')} · ${safe(r.km)} km</p><form id="editCompletedForm" data-id="${safe(r.id)}"><label>Τίτλος βόλτας <input type="text" name="title" maxlength="100" required value="${safe(r.title||'Ποδηλατική βόλτα')}"></label><label>Αποθηκευμένη διαδρομή <select name="routeTemplateId" id="editRouteTemplateSelect">${optionHtml}</select></label><label>Βασικά σημεία (χωρισμένα με κόμμα, έως 6) <textarea name="points" rows="3" placeholder="Ιωάννινα, Ανατολή, Κατσικάς, Λογγάδες, Πέραμα, Ιωάννινα">${safe(currentPoints)}</textarea></label><p class="note">Τα σημεία είναι ενδεικτικά. Η αλλαγή αφορά μόνο αυτή τη βόλτα, όχι την αποθηκευμένη διαδρομή.</p><label>Τύπος διαδρομής <select name="routeType"><option value="flat" ${r.routeType==='flat'?'selected':''}>Επίπεδη</option><option value="mixed" ${r.routeType==='mixed'?'selected':''}>Μικτή</option><option value="mountain" ${r.routeType==='mountain'?'selected':''}>Με σημαντική ανηφόρα</option></select></label><p><strong>Ποιοι συμμετείχαν πραγματικά;</strong></p>${choices.map(n=>`<label class="check"><input name="person" type="checkbox" value="${safe(n)}" ${(r.attendees||[]).includes(n)?'checked':''}>${safe(n)}</label>`).join('')||'<p class="note">Δεν υπάρχουν ποδηλάτες στο μητρώο.</p>'}<p class="note">Αν αφαιρέσεις συμμετέχοντα, θα ενημερωθούν αυτόματα τα στατιστικά του.</p><div class="actions"><button class="btn" type="submit">Αποθήκευση αλλαγών</button><button class="btn secondary" type="button" data-go="history">Ακύρωση</button></div></form></div>`;
}
function syncEditRouteChoice(){
 const form=document.querySelector('#editCompletedForm');if(!form)return;
 const template=db.routeTemplates.find(t=>t.id===form.elements.namedItem('routeTemplateId').value);
 if(!template)return;
 form.elements.namedItem('title').value=template.name;
 form.elements.namedItem('points').value=(template.points||[]).join(', ');
 form.elements.namedItem('routeType').value=template.route_type;
}
function riders(){let r=db.riders;return `<h1>Ποδηλάτες & επισκέπτες</h1>
 ${adminIssuedRecovery?'<section class="card member-reset-code" role="status" aria-label="Προσωρινός κωδικός επαναφοράς"><h2>Έγκριση 1 ώρας · '+safe(adminIssuedRecovery.memberName)+'</h2><p>Δώσε ιδιωτικά αυτόν τον προσωρινό κωδικό στο μέλος. Θα λειτουργήσει μία φορά και θα λήξει σε μία ώρα.</p><div class="member-reset-value">'+safe(adminIssuedRecovery.code)+'</div><div class="member-access-actions"><button type="button" class="btn" data-do="copyMemberReset">Αντιγραφή κωδικού</button><button type="button" class="btn secondary" data-do="hideMemberReset">Κλείσιμο</button></div><p class="note">Ισχύει έως: '+safe(new Date(adminIssuedRecovery.expiresAt).toLocaleString("el-GR",{dateStyle:"short",timeStyle:"short",hourCycle:'h23'}))+'</p></section>':''}<div class="card"><form id="addRider"><label>Όνομα <input name="name" required maxlength="70" placeholder="Όνομα και επώνυμο"></label><fieldset class="rider-type-choice"><legend>Τύπος ποδηλάτη</legend><label class="check"><input type="radio" name="riderType" value="member" checked>Μέλος</label><label class="check"><input type="radio" name="riderType" value="visitor">Επισκέπτης</label></fieldset><button class="btn">Προσθήκη ποδηλάτη</button></form></div><div class="member-list">${r.length?r.map(x=>`<article class="card member-card admin-member-card">${riderAvatar(x)}<div class="rider-identity"><strong class="rider-name">${safe(x.name)}</strong><span class="rider-status ${x.member?'is-member':'is-guest'}">${x.member?'Μέλος':'Επισκέπτης'}</span><button type="button" class="btn secondary member-type-toggle" data-do="toggleMember" data-id="${safe(x.id)}">Αλλαγή τύπου</button></div><div class="rider-actions"><label class="btn secondary avatar-picker">${x.avatar_data_url?'Αλλαγή φωτογραφίας':'Προσθήκη φωτογραφίας'}<input type="file" accept="image/jpeg,image/png,image/webp" data-avatar-id="${safe(x.id)}" aria-label="Φωτογραφία για ${safe(x.name)}"></label>${x.avatar_data_url?`<button class="btn secondary" data-do="removeAvatar" data-id="${safe(x.id)}">Αφαίρεση φωτογραφίας</button>`:''} ${x.member?(memberCredentialIds===null?'<span class="note">Έλεγχος σύνδεσης μέλους…</span>':memberCredentialIds.has(x.id)?'<button type="button" class="btn secondary" data-do="adminMemberReset" data-id="'+safe(x.id)+'">Έγκριση αλλαγής κωδικού · 1 ώρα</button>':'<button type="button" class="btn secondary" data-do="adminMemberPassword" data-id="'+safe(x.id)+'">Ορισμός πρώτου κωδικού</button>'):''}<button class="btn danger" data-do="deleteRider" data-id="${safe(x.id)}">Διαγραφή</button></div></article>`).join(''):'<p class="muted">Δεν υπάρχουν καταχωρισμένοι ποδηλάτες.</p>'}</div>`}
function riderAvatar(r){const initials=r.name.trim().split(/\s+/).slice(0,2).map(n=>Array.from(n)[0]).join('').toLocaleUpperCase('el');return r.avatar_data_url&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(r.avatar_data_url)?`<img class="rider-avatar" src="${safe(r.avatar_data_url)}" alt="Φωτογραφία ${safe(r.name)}" width="56" height="56">`:`<span class="rider-avatar avatar-initials" aria-hidden="true">${safe(initials)}</span>`}
async function prepareAvatar(file){
 if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw Error('Επίλεξε φωτογραφία JPG, PNG ή WebP έως 10 MB.');
 const image=await createImageBitmap(file);try{const canvas=document.createElement('canvas');canvas.width=192;canvas.height=192;const context=canvas.getContext('2d');context.fillStyle='#19251d';context.fillRect(0,0,192,192);const side=Math.min(image.width,image.height);context.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,192,192);const result=canvas.toDataURL('image/jpeg',0.82);if(result.length>90000)throw Error('Η φωτογραφία είναι πολύ μεγάλη. Επίλεξε άλλη.');return result}finally{image.close()}
}
app.addEventListener('change',async e=>{
 const input=e.target;
 if(input.id!=='stravaScreenshot'||!input.files?.length||!admin)return;
 const form=input.closest('form'),status=form?.querySelector('#stravaOcrStatus');
 if(!form||!status)return;
 if(form.id==='historicalForm'){for(const key of ['date','time']){const field=form.elements.namedItem(key);if(field)field.value=''}}
 input.disabled=true;status.textContent='Ανάγνωση εικόνας Strava v40…';
 try{
  if(!globalThis.VoltesStravaOCR)throw Error('Δεν φορτώθηκε το εργαλείο ανάγνωσης.');
  const result=await globalThis.VoltesStravaOCR.read(input.files[0],p=>{status.textContent='Αναγνώριση: '+p+'%'},{activityDate:form.id==='historicalForm'});
  const entries=[['km',result.km],['speed',result.speed],['elevationGain',result.elevationGain],['movingTime',result.movingTime],...(form.id==='historicalForm'?[['date',result.date],['time',result.startTime]]:[])];
  let count=0;
  for(const [name,value] of entries){if(value!=null){const field=form.elements.namedItem(name);if(field){field.value=String(value);count++}}}
  if(form.id==='historicalForm'){
   const dateLabel=result.date?new Date(result.date+'T12:00:00').toLocaleDateString('el-GR',{day:'numeric',month:'long',year:'numeric'}):'δεν αναγνωρίστηκε';
   const clockLabel=result.startTime||'δεν αναγνωρίστηκε';
   status.textContent='Strava OCR v40 · Ημερομηνία: '+dateLabel+' · Ώρα έναρξης: '+clockLabel+(result.startTime?'. Έλεγξε τις τιμές πριν αποθηκεύσεις.':'. Δεν θα μπει αυτόματα 09:00· συμπλήρωσε την πραγματική ώρα χειροκίνητα.');
  }else{
   status.textContent=count?'Συμπληρώθηκαν '+count+'/'+entries.length+' πεδία. Επιβεβαίωσε τις τιμές από το Strava πριν την αποθήκευση.':'Δεν αναγνωρίστηκαν με σιγουριά τα στοιχεία. Συμπλήρωσέ τα χειροκίνητα.';
  }
 }catch(err){status.textContent=err.message||'Αποτυχία ανάγνωσης. Συμπλήρωσε χειροκίνητα.'}
 finally{input.disabled=false}
});
app.addEventListener('change',async e=>{const input=e.target;if(!input.dataset.avatarId||!admin||!input.files?.length)return;input.disabled=true;try{const avatar=await prepareAvatar(input.files[0]);await perform('setAvatar',{id:input.dataset.avatarId,avatar},'Η φωτογραφία αποθηκεύτηκε.')}catch(err){toast(err.message)}finally{input.disabled=false;input.value=''}});

app.addEventListener('change',async e=>{
 const input=e.target;
 if(!input.matches?.('[data-member-avatar]')||!input.files?.length||!memberAccount)return;
 input.disabled=true;
 try{
  const avatar=await prepareAvatar(input.files[0]);
  await memberApi('setAvatar',{avatar});await refresh();navigate('memberProfile');
 }catch(err){toast(err.message||'Η φωτογραφία δεν αποθηκεύτηκε.')}
 finally{input.disabled=false;input.value=''}
});
function analytics(){let list=db.riders.map(p=>{let rides=completed().filter(r=>(r.attendees||[]).includes(p.name));let total=rides.reduce((s,r)=>s+Number(r.km),0);return {name:p.name,count:rides.length,km:total,elevation:rides.some(r=>r.elevationGain!=null)?rides.reduce((s,r)=>s+Number(r.elevationGain||0),0):null,moving:rides.some(r=>r.movingMinutes!=null)?rides.reduce((s,r)=>s+Number(r.movingMinutes||0),0):null,mean:rides.length?rides.reduce((s,r)=>s+Number(r.speed),0)/rides.length:0}}).sort((a,b)=>b.km-a.km);return `<h1>Στατιστικά ποδηλατών</h1><p class="alert">Ο κοινός μέσος όρος των διαδρομών δεν αποτελεί μέτρηση ατομικής ταχύτητας. Δεν παράγεται ακόμη αυτόματη κατάταξη.</p>${list.length?list.map(p=>`<article class="card"><div class="row"><strong>${safe(p.name)}</strong><span>${p.count} βόλτες</span></div><p>${p.km.toFixed(1)} km · Μ.Ο. ομάδων ${p.count?p.mean.toFixed(1)+' km/h':'—'}</p><p class="muted">Καταγεγραμμένη ανάβαση: ${p.elevation==null?'—':safe(p.elevation)+' m'} · Χρόνος κίνησης: ${p.moving==null?'—':safe(formatMovingTime(p.moving))}</p></article>`).join(''):'<p class="empty">Πρόσθεσε μέλη και ολοκληρωμένες βόλτες για να εμφανιστούν στατιστικά.</p>'}`}
function auth(){return `<h1>Είσοδος Admin</h1><div class="card"><form id="login"><label>PIN ή κωδικός Admin <input type="password" name="pin" required maxlength="256" minlength="4" autocomplete="current-password" autocapitalize="off" spellcheck="false" placeholder="Κωδικός διαχειριστή"></label><button class="btn">Είσοδος</button></form></div>`}
function pageIcon(kind){const paths={back:'<path d="m15 18-6-6 6-6"/><path d="M9 12h12"/>',refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 11-2l3 7M4 12l3 7a7 7 0 0 0 11-2"/>'};return '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[kind]+'</svg>'}
function pageToolbar(title,back='',refresh='',backAction=''){const attr=backAction?'data-game="'+safe(backAction)+'"':back?'data-go="'+safe(back)+'"':'';return '<div class="page-toolbar">'+(attr?'<button type="button" class="page-icon" '+attr+(backAction==='category'?' data-category=""':'')+' aria-label="Επιστροφή" title="Επιστροφή">'+pageIcon('back')+'</button>':'<span></span>')+'<h1>'+title+'</h1>'+(refresh?'<button type="button" class="page-icon" data-game="'+safe(refresh)+'" aria-label="Ανανέωση" title="Ανανέωση">'+pageIcon('refresh')+'</button>':'<span></span>')+'</div>'}
function pagePolish(html){const backRoutes={settings:'more',history:'more',bikeDetails:'members',bikeMaintenance:'members',bikeService:'members',bikeHistory:'members',memberLogin:'members',memberRegister:'members',memberRecovery:'memberLogin',memberProfile:'members',riders:'settings',stats:'settings',trash:'settings',backup:'settings',routes:'settings',routeAdd:'routes',routeEdit:'routes',historyAdd:'settings',auth:'settings'};
 const back=backRoutes[route];if(!back||html.includes('class="page-toolbar"'))return html;
 const match=html.match(/<h1>([\s\S]*?)<\/h1>/);if(match)html=html.replace(match[0],()=>pageToolbar(match[1],back));else if(route==='history')html=pageToolbar('Ιστορικό βόλτας',back)+html;else return html;
 const re=new RegExp('<button\\b[^>]*data-go="'+back+'"[^>]*>\\s*(?:←\\s*)?(?:Επιστροφή(?: στο (?:προφίλ|Admin))?|Πίσω(?: στο Admin)?|Το προφίλ μου|Ρυθμίσεις)\\s*<\\/button>','g');
 return html.replace(re,'').replace(/<div class="actions">\s*<\/div>/g,'');
}
function render(){if(!admin&&['activityAdmin','new','newDetailed','riders','stats','finish','historyAdd','editDone','editPlanned','routeAdd','routes','routeEdit','trash','backup'].includes(route))route='home';document.querySelector('#adminNav').classList.toggle('hidden',!admin);document.querySelector('#authBtn').textContent=admin?'Αποσύνδεση Admin':'Είσοδος Admin';let html=(['activityGame','activityAppearance','sportGame','communityGame'].includes(route))?gameActivityPage():route==='more'?gameMorePage():route==='activityAdmin'?gameAdminPage():route==='backup'?backupPage():route==='trash'?trashPage():route==='settings'?themeSettings():route==='bikeService'?bikeServicePage():route==='bikeHistory'?bikeServicePage('history'):route==='bikeMaintenance'?bikeMaintenancePage():route==='bikeDetails'?bikeDetailsPage():route==='home'?home():route==='members'?memberHub():route==='memberDirectory'?publicMembers():route==='memberRegister'?memberRegisterPage():route==='memberLogin'?memberLoginPage():route==='memberBootstrap'?memberBootstrapPage():route==='memberRecovery'?memberRecoveryPage():route==='memberProfile'?memberProfilePage():route==='upcoming'?upcoming():route==='history'?history():route==='new'?newRide():route==='newDetailed'?detailedRide():route==='routeAdd'?addRoutePage():route==='routes'?savedRoutesPage():route==='routeEdit'?editRoutePage():route==='historyAdd'?historicalRide():route==='editPlanned'&&window.currentRide&&admin?editPlannedRide(window.currentRide):route==='editDone'&&window.currentRide&&admin?editCompletedRide(window.currentRide):route==='riders'?riders():route==='stats'?analytics():route==='auth'?auth():route==='signup'&&window.currentRide?signup(window.currentRide):route==='finish'&&window.currentRide&&admin?finish(window.currentRide):home();app.innerHTML=renderNotice()+pagePolish(html);message='';syncBottomNav();window.VoltesPush?.updateUi();gameEnhanceSelects();gameOpenPreviewDialog();const profileVisible=!!app.querySelector('.member-profile');if(profileVisible&&!window.__voltesProfileOpen){window.__voltesProfileOpen=true;try{window.parent.postMessage({type:'voltes:profile-open'},location.origin)}catch(e){}}else if(!profileVisible){window.__voltesProfileOpen=false}}
const bottomNav=document.querySelector('#bottomNav');
// Keep the Profile tab selected throughout its private screens; Admin tools stay in Settings.
const profileRoutes=new Set(['activityAppearance','members','memberDirectory','memberRegister','memberLogin','memberBootstrap','memberRecovery','memberProfile','bikeService','bikeHistory','bikeMaintenance','bikeDetails']);
function syncBottomNav(){
 const current=route==='memberDirectory'&&memberDirectoryOrigin!=='members'?'menu':route==='activityGame'?'activityGame':route==='sportGame'?'sportGame':profileRoutes.has(route)?'members':route==='home'||route==='upcoming'||route==='signup'?'home':'menu';
 bottomNav.querySelectorAll('button').forEach(b=>{
  const selected=b.dataset.bottomRoute===current;
  b.classList.toggle('active',selected);
  if(selected)b.setAttribute('aria-current','page');
  else b.removeAttribute('aria-current');
 });
}
bottomNav.addEventListener('click',async e=>{
 const b=e.target.closest('button[data-bottom-route]');if(!b)return;
 const page=b.dataset.bottomRoute;
 if(page==='menu'){navigate('more');return}
 if(page==='activityGame'){gameTab='shop';gamePreviewItem='';gameStoreGroup='';gameStoreFilter='';gameStorePage=1;}
 navigate(page);
 // The current page opens immediately; fresh server data is then loaded.
 // If the connection fails, retain the page and show a visible error.
 if(page==='home'||page==='members'){
  try{await refresh()}catch(err){toast('Δεν ήταν δυνατή η ανανέωση: '+err.message)}
 }
});


/* Horizontal touch navigation across the four principal tabs. Vertical scrolling remains native. */
const swipeTabs=['home','members','activityGame','sportGame','more'];
const swipeShell=document.querySelector('.shell');
let swipeStart=null;
function swipeBlocked(target){
 return !!(target instanceof Element&&target.closest('input,select,textarea,button,a,label,form,iframe,video,audio,[contenteditable],[data-no-swipe],[role="slider"],[role="tablist"],.meeting-place-options'));
}
swipeShell.addEventListener('touchstart',e=>{
 swipeStart=null;
 if(e.touches.length!==1||!swipeTabs.includes(route)||swipeBlocked(e.target))return;
 const t=e.touches[0];
 // Leave the outer edge free for the browser's back/forward gesture.
 if(t.clientX<24||t.clientX>window.innerWidth-24)return;
 swipeStart={x:t.clientX,y:t.clientY,time:Date.now()};
},{passive:true});
swipeShell.addEventListener('touchend',e=>{
 if(!swipeStart||e.changedTouches.length!==1)return;
 const from=swipeStart;swipeStart=null;
 if(!swipeTabs.includes(route)||swipeBlocked(e.target))return;
 const t=e.changedTouches[0],dx=t.clientX-from.x,dy=t.clientY-from.y;
 if(Math.abs(dx)<70||Math.abs(dx)<Math.abs(dy)*1.6||Date.now()-from.time>1000)return;
 const index=swipeTabs.indexOf(route),next=index+(dx<0?1:-1);
 if(next<0||next>=swipeTabs.length)return;
 const target=swipeTabs[next]==='more'?'menu':swipeTabs[next];
 bottomNav.querySelector('button[data-bottom-route="'+target+'"]')?.click();
},{passive:true});
swipeShell.addEventListener('touchcancel',()=>{swipeStart=null},{passive:true});

nav.addEventListener('click',async e=>{let b=e.target.closest('button');if(!b)return;if(b.dataset.route)navigate(b.dataset.route);else if(b.id==='authBtn'){if(admin){try{await api('logout')}catch{toast('Η σύνδεση αφαιρέθηκε από αυτή τη συσκευή. Η υπηρεσία δεν ήταν διαθέσιμη.')}finally{admin=false;pin='';adminToken='';writeLocal('voltesAdminToken','');try{await refresh()}catch{db.riders=[];db.rides=[]}navigate('home')}}else navigate('auth')}});

/* Read selected backup only in memory. No restore happens until Admin confirms. */
app.addEventListener('change',async e=>{
 const field=e.target;
 if(field.id!=='voltesBackupFile'||!admin)return;
 backupDraft=null;backupFilename='';
 const file=field.files?.[0];
 if(!file){render();return}
 try{
  if(file.size>5000000)throw Error('Το αρχείο υπερβαίνει τα 5 MB.');
  const text=await file.text();
  const data=JSON.parse(text);
  inspectBackup(data);
  backupDraft=data;
  backupFilename=file.name.slice(0,180);
 }catch(err){toast('Το αρχείο δεν έγινε δεκτό: '+(err?.message||'Άγνωστο σφάλμα'));return}
 render();
});

app.addEventListener('click',async e=>{
 let b=e.target.closest('button');if(!b)return;
 if(b.dataset.do==='refreshActivityLink'){void loadActivityLinkStatus();return}
 if(b.dataset.do==='disconnectActivity'){
  if(!memberAccount||!memberToken){toast('Συνδέσου πρώτα στο προφίλ της Ποδηλασίας.');return}
  b.disabled=true;
  try{await memberApi('revokeActivityLink');activityLinkStatus=false;render();toast('Το Activity αποσυνδέθηκε από το προφίλ σου.')}
  catch(err){toast(err?.message||'Δεν ήταν δυνατή η αποσύνδεση.')}
  return;
 }
 if(b.dataset.do==='connectActivity'){
  if(!memberAccount||!memberToken){toast('Συνδέσου πρώτα στο προφίλ της Ποδηλασίας.');navigate('memberLogin');return}
  b.disabled=true;
  try{
   const data=await memberApi('createActivityPairCode');
   if(!/^[0-9a-f]{64}$/.test(data.pairCode||''))throw Error('Δεν δημιουργήθηκε σύνδεσμος ασφαλούς σύνδεσης.');
   window.location.href='seemsfunnyactivity://connect?code='+encodeURIComponent(data.pairCode);
  }catch(err){toast(err?.message||'Δεν ήταν δυνατή η σύνδεση με το Activity.')}
  finally{b.disabled=false}
  return;
 }
 if(b.dataset.game)return handleGameClick(b);
 if(b.dataset.do==='cancelBikeDetailsField'){bikeDetailsFieldKey='';render();return}
 if(b.dataset.do==='editBikeDetails'){
  const bike=ownBikes().find(x=>x.id===b.dataset.bikeId);
  if(bike){
   bikeDetailsEditId=bikeDetailsEditId===bike.id?'':bike.id;
   bikeDetailsFieldKey='';
   render();
  }
  return;
 }
 if(b.dataset.do==='pickBikeDetailsField'){
  const key=b.dataset.field;
  if(bikeDetailsEditId===b.dataset.bikeId&&
     (bikeDetailFields.some(([field])=>field===key)||key==='frontBar'||key==='rearBar')){
   bikeDetailsFieldKey=key;render();
   document.querySelector('#bikeDetailsValue')?.focus({preventScroll:true});
  }
  return;
 }
 if(b.dataset.do==='cancelMaintenanceEdit'){maintenanceEditId='';render();return}
 if(b.dataset.do==='newMaintenance'){maintenanceEditId='new:'+b.dataset.bikeId;render();return}
 if(b.dataset.do==='editMaintenance'){maintenanceEditId=b.dataset.id;render();return}
 if(b.dataset.do==='completeMaintenance'){
  if(await appConfirm('Έγινε η εργασία; Θα ξεκινήσει νέο διάστημα και θα μπει στο ιστορικό σέρβις.'))
   await bikeAction('completeMaintenance',{bikeId:b.dataset.bikeId,id:b.dataset.id},'Η εργασία καταχωρίστηκε.');
  return;
 }
 if(b.dataset.do==='deleteMaintenance'){
  if(await appConfirm('Να διαγραφεί η προγραμματισμένη εργασία; Το παλιό ιστορικό δεν διαγράφεται.'))
   await bikeAction('deleteMaintenance',{bikeId:b.dataset.bikeId,id:b.dataset.id},'Η εργασία διαγράφηκε.');
  return;
 }

 if(b.dataset.do==='bikeWizardEdit'){
  const step=Number(b.dataset.step);if(step>=1&&step<=3&&step<bikeWizard.step){bikeWizard.step=step;render()}return;
 }
 if(b.dataset.do==='bikeWizardNew'){bikeWizard.newBike=true;render();document.querySelector('#bikeWizardNewName')?.focus();return}
 if(b.dataset.do==='bikeWizardSaveBike'){
  const name=document.querySelector('#bikeWizardNewName')?.value?.trim()||'';
  if(name.length<2||name.length>90){toast('Γράψε όνομα ποδηλάτου (2–90 χαρακτήρες).');return}
  if(await bikeAction('createBike',{name})){bikeWizard.bike=name;bikeWizard.newBike=false;bikeWizard.step=2;render()}return;
 }
 if(b.dataset.do==='bikeWizardDefault'){
  const bike=bikeByName(bikeWizard.bike);if(bike)await bikeAction('setDefault',{bikeId:bike.id},'Το προεπιλεγμένο ποδήλατο ενημερώθηκε.');return;
 }
 if(b.dataset.do==='bikeWizardPick'){
  const field=b.dataset.field,val=b.dataset.value;
  if(field==='bike'){const found=registeredBikes().find(name=>name.toLocaleLowerCase('el-GR')===String(val||'').trim().toLocaleLowerCase('el-GR'));if(found){bikeWizard.bike=found;bikeWizard.newBike=false;bikeWizard.step=2;render()}else toast('Το ποδήλατο δεν βρέθηκε. Δοκίμασε ξανά.');return}
  if(field==='date'){
   if(val==='other'){bikeWizard.date='';render();return}
   if(val===greekDay()){bikeWizard.date=val;render();return}
  }
  if(field==='work'&&serviceWorks.includes(val)){bikeWizard.work=val;bikeWizard.step=4;render();return}
  return;
 }
 if(b.dataset.do==='bikeWizardNext'){
  const q=bikeWizard;
  if(q.step===1&&q.bike&&!q.newBike&&registeredBikes().includes(q.bike)){q.step=2;render();return}
  if(q.step===2){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(q.date)||q.date>greekDay()||!Number.isFinite(Date.parse(q.date+'T12:00:00Z'))){toast('Επίλεξε έγκυρη ημερομηνία σέρβις.');return}
   q.step=3;render();return;
  }
  return;
 }
 if(b.dataset.do==='editBikeService'){
  const item=bikeCloud.services.find(x=>x.id===b.dataset.id),bike=bikeCloud.bikes.find(x=>x.id===item?.bike_id);
  if(!item||!bike||bike.member_name!==memberName())return;
  navigate('bikeService');bikeWizard={step:4,bike:bike.name,newBike:false,date:item.service_date,work:item.work,km:item.km??'',notes:item.notes||'',editId:item.id};render();return;
 }
 if(b.dataset.do==='deleteBikeService'){
  const item=bikeCloud.services.find(x=>x.id===b.dataset.id),bike=bikeCloud.bikes.find(x=>x.id===item?.bike_id);
  if(!item||!bike||bike.member_name!==memberName())return;
  if(await appConfirm('Να διαγραφεί αυτή η καταχώριση σέρβις;'))await bikeAction('deleteService',{bikeId:bike.id,id:item.id},'Η καταχώριση διαγράφηκε.');
  return;
 }
 if(b.dataset.do==='quickEdit'){
  const step=Number(b.dataset.step);
  if(step>=1&&step<=3&&quickRideState.step>step){quickRideState.step=step;if(step===2)quickRideState.showTimePicker=!!quickRideState.time;render()}return;
 }
 if(b.dataset.do==='quickToggleTime'){
  if(quickRideState.step===2&&quickRideState.period){if(quickRideState.showTimePicker)quickRideState.time='';quickRideState.showTimePicker=!quickRideState.showTimePicker;render()}return;
 }
 if(b.dataset.do==='quickNext'){
  if(quickRideState.step===2&&quickRideState.period){quickRideState.time=quickRideState.showTimePicker?(document.querySelector('#quickTime')?.value||''):'';quickRideState.step=3;render()}return;
 }
 if(b.dataset.do==='quickPick'){
  const f=b.dataset.field,value=b.dataset.value;
  if(!['day','period','routeId','placeMode'].includes(f))return;
  quickRideState[f]=value;
  if(f==='day'){quickRideState.date='';quickRideState.period='';quickRideState.time='';quickRideState.showTimePicker=false;quickRideState.routeId='';quickRideState.placeMode='mavili';quickRideState.customPlace='';quickRideState.step=value==='other'?1:2}
  if(f==='period'){quickRideState.time='';quickRideState.showTimePicker=false;quickRideState.step=2}
  if(f==='routeId'){quickRideState.placeMode='mavili';quickRideState.customPlace='';quickRideState.step=4}
  if(f==='placeMode'){quickRideState.customPlace=''}
  render();return;
 }

 if(b.dataset.theme){setTheme(b.dataset.theme);render();return}
 if(b.dataset.placePick){const field=document.querySelector('#meetingPlaceInput'),box=document.querySelector('#meetingPlaceSuggestions');if(field){field.value=b.dataset.placePick;field.setAttribute('aria-expanded','false');if(box)box.hidden=true}return}
 if(b.dataset.go){navigate(b.dataset.go);return}
 if(!b.dataset.do)return;
 let r=db.rides.find(x=>x.id===b.dataset.id);
 switch(b.dataset.do){
 case 'downloadBackup':if(admin)await downloadFileBackup(b);break;
 case 'restoreFileBackup':{
  if(!admin||!backupDraft||backupBusy)return;
  if(!await appConfirm('Να προστεθούν από το backup μόνο οι καταχωρίσεις που λείπουν; Τα υπάρχοντα στοιχεία δεν θα αλλάξουν.'))return;
  backupBusy=true;
  render();
  try{
   const result=await api('backupRestore',{backup:backupDraft});
   if(!result.ok)throw Error('Δεν ολοκληρώθηκε η επαναφορά.');
   const added=Object.values(result.inserted||{}).reduce((sum,n)=>sum+Number(n||0),0);
   backupDraft=null;backupFilename='';
   await refresh();
   bikeLastFetch=0;
   autoSyncBikeCloud().catch(()=>{});
   toast(added>0?'Επανήλθαν '+added+' εγγραφές από το Backup.':'Όλα τα στοιχεία του Backup υπάρχουν ήδη.');
  }catch(e){toast('Αποτυχία επαναφοράς: '+(e?.message||'Άγνωστο σφάλμα'))}
  finally{backupBusy=false;if(route==='backup')render()}
  break;
 }
 case 'refreshTrash':if(admin)await loadTrash();break;
 case 'restoreTrash':{
  if(!admin)return;
  const item=trashItems.find(x=>x.id===b.dataset.id);
  if(!item||!await appConfirm('Να επαναφερθεί η καταχώριση «'+item.label+'»;'))return;
  try{
   await api('trashRestore',{id:item.id});
   await refresh();
   await loadTrash();
   bikeLastFetch=0;
   autoSyncBikeCloud().catch(()=>{});
   toast('Η καταχώριση επανήλθε επιτυχώς.');
  }catch(e){toast('Αδυναμία επαναφοράς: '+(e?.message||'Άγνωστο σφάλμα'))}
  break;
 }
 case 'memberLogout':await memberLogout();break;
 case 'memberRemoveAvatar':
  if(memberAccount&&await appConfirm('Να αφαιρεθεί η φωτογραφία σου;')){
   try{await memberApi('setAvatar',{avatar:null});await refresh();navigate('memberProfile')}
   catch(e){toast(e.message)}
  }
  break;
 case 'adminMemberPassword':
  if(admin){
   const rider=db.riders.find(x=>x.id===b.dataset.id&&x.member);
   if(!rider||memberCredentialIds===null||memberCredentialIds.has(rider.id))return;
   const chosen=await appDialog('Πρώτος κωδικός για '+rider.name+' (PIN 4–8 ψηφίων ή κωδικό 5–15 χαρακτήρων):',{title:'Πρώτος κωδικός',input:true,password:true});
   if(chosen===null)return;
   if(!validMemberCredential(chosen)){toast('Χρειάζονται PIN 4–8 ψηφίων ή κωδικό 5–15 χαρακτήρων χωρίς κενά στην αρχή ή στο τέλος.');return}
   if(!await appConfirm('Να ενεργοποιηθεί ο προσωπικός λογαριασμός του '+rider.name+';'))return;
   try{
    await memberApi('adminSetPassword',{memberId:rider.id,password:chosen});
    memberCredentialIds.add(rider.id);
    toast('Ο πρώτος κωδικός του '+rider.name+' ορίστηκε. Δώσ’ του τον ιδιωτικά.');
   }catch(e){toast(e.message)}
  }
  break;
 case 'adminMemberReset':
  if(!admin||memberCredentialIds===null||!memberCredentialIds.has(b.dataset.id))return;
  {
   const rider=db.riders.find(x=>x.id===b.dataset.id&&x.member);
   if(!rider)return;
   if(!await appConfirm('Να εγκριθεί αλλαγή κωδικού για '+rider.name+' για μία ώρα; Τυχόν προηγούμενος προσωρινός κωδικός θα ακυρωθεί.'))return;
   b.disabled=true;
   try{
    const data=await memberApi('adminIssueReset',{memberId:rider.id});
    adminIssuedRecovery={memberName:data.memberName,code:data.resetCode,expiresAt:data.expiresAt};
    render();
   }catch(err){b.disabled=false;toast(err.message||'Η έγκριση απέτυχε.')}
  }
  break;
 case 'copyMemberReset':
  if(!adminIssuedRecovery||!admin)return;
  try{
   await navigator.clipboard.writeText(adminIssuedRecovery.code);
   toast('Ο προσωρινός κωδικός αντιγράφηκε.');
  }catch{
   await appDialog('Αντίγραψε τον προσωρινό κωδικό:',{title:'Κωδικός επαναφοράς',input:true,value:adminIssuedRecovery.code,ok:'Κλείσιμο'});
  }
  break;
 case 'hideMemberReset':
  adminIssuedRecovery=null;render();break;
 case 'checkDatabase':{
  if(!admin||keepaliveBusy)return;
  keepaliveBusy=true;
  b.disabled=true;
  b.setAttribute('aria-busy','true');
  b.textContent='Έλεγχος βάσης...';
  try{
   updateKeepaliveInfo(await keepaliveApi('press'));
   toast('✅ Το Keep Alive ολοκληρώθηκε. Η αντίστροφη μέτρηση 5 ημερών ξεκίνησε ξανά.');
  }catch(e){toast('Αποτυχία Keep Alive: '+(e?.message||'Άγνωστο σφάλμα'))}
  finally{keepaliveBusy=false;b.removeAttribute('aria-busy');if(route==='settings')render()}
  break;
 }
 case 'toggleKeepaliveAlerts':{
  if(!admin)return;
  const push=window.VoltesPush;
  if(!push){toast('Η υπηρεσία Push δεν είναι διαθέσιμη.');return}
  b.disabled=true;
  try{
   if(push.keepaliveAlertsActive()){
    await push.disableKeepaliveAlerts(adminToken);
    toast('Η υπενθύμιση Keep Alive απενεργοποιήθηκε στη συσκευή.');
   }else{
    await push.enableKeepaliveAlerts(adminToken);
    toast('🔔 Η υπενθύμιση Keep Alive ενεργοποιήθηκε σε αυτή τη συσκευή.');
   }
  }catch(e){toast('Ειδοποίηση Keep Alive: '+(e?.message||'Αποτυχία'))}
  finally{b.disabled=false;if(route==='settings')render()}
  break;
 }
 case 'adminLogout':if(admin){try{await api('logout')}catch{}admin=false;memberCredentialIds=null;adminIssuedRecovery=null;adminToken='';pin='';writeLocal('voltesAdminToken','');await refresh().catch(()=>{});navigate('settings')}break;
 case 'signup':if(memberName()){b.disabled=true;await submitRideSignup(r.id,memberName());}else{window.currentRide=r;navigate('signup')}break;
 case 'olderHistory':historyLimit=10;route='history';render();window.scrollTo(0,0);break;
 case 'moreHistory':historyLimit+=5;render();break;
 case 'cancelSignup':if(!r||!signupTokens[r.id])return;if(await appConfirm('Να ακυρωθεί η συμμετοχή σου;')){b.disabled=true;try{await api('cancelSignup',{id:r.id,cancelToken:signupTokens[r.id]});delete signupTokens[r.id];saveSignupTokens();await refresh()}catch(err){b.disabled=false;toast(err.message)}}break;
 case 'removeAvatar':if(admin&&await appConfirm('Να αφαιρεθεί η φωτογραφία;'))await perform('setAvatar',{id:b.dataset.id,avatar:null},'Η φωτογραφία αφαιρέθηκε.');break;
 case 'editRoute':if(admin){window.currentRouteId=b.dataset.id;navigate('routeEdit')}break;
 case 'useSavedRoute':if(admin){const t=db.routeTemplates.find(x=>x.id===b.dataset.id);if(t){navigate('newDetailed');const select=document.querySelector('#rideTemplateSelect');if(select){select.value=t.id;syncRouteChoice()}}}break;
 case 'finish':if(!admin)return;window.currentRide=r;navigate('finish');break;
 case 'editPlanned':if(!admin||!r||r.done)return;window.currentRide=r;navigate('editPlanned');break;
 case 'editDone':if(!admin||!r?.done)return;window.currentRide=r;navigate('editDone');break;
 case 'delete':if(admin&&r&&await appConfirm('Να διαγραφεί η βόλτα;')){await perform('delete',{id:r.id},'Η βόλτα διαγράφηκε.')}break;
 case 'deleteRider':if(admin){const rider=db.riders.find(x=>x.id===b.dataset.id);if(rider&&await appConfirm('Να διαγραφεί ο ποδηλάτης «'+rider.name+'» από τη λίστα μελών; Οι παλιές βόλτες θα διατηρηθούν.')){await perform('deleteRider',{id:rider.id},'Ο ποδηλάτης διαγράφηκε από τη λίστα.')}}break;
 case 'toggleMember':if(admin){await perform('toggleMember',{id:b.dataset.id},'Ο τύπος μέλους ενημερώθηκε.')}break;
 }
});
app.addEventListener('change',e=>{
 if(e.target.id==='plannedRouteSelect'){const f=e.target.form,t=db.routeTemplates.find(x=>x.id===e.target.value);if(t){f.elements.title.value=t.name;f.elements.routeType.value=t.route_type;f.elements.estimate.value=t.estimate??''}return}
 if(e.target.id==='bikeDetailsAddSelect'){
  const bikeId=e.target.dataset.bikeId,key=e.target.value;
  if(bikeDetailsEditId===bikeId&&bikeDetailFields.some(([field])=>field===key)){
   bikeDetailsFieldKey=key;render();
   document.querySelector('#bikeDetailsValue')?.focus({preventScroll:true});
  }
  return;
 }
 if(e.target.id==='bikeWizardDate'){bikeWizard.date=e.target.value;return}
 if(e.target.id==='quickCustomDate'){quickRideState.date=e.target.value;quickRideState.period='';quickRideState.time='';quickRideState.routeId='';quickRideState.showTimePicker=false;quickRideState.step=quickRideState.date?2:1;render()}
 if(e.target.id==='quickTime')quickRideState.time=e.target.value;
});
app.addEventListener('input',e=>{if(e.target.name==='customPlace'&&e.target.closest('#quickRideForm'))quickRideState.customPlace=e.target.value});
app.addEventListener('focusin',e=>{if(e.target.id==='meetingPlaceInput')updateMeetingPlaceOptions()});
app.addEventListener('input',e=>{if(e.target.id==='meetingPlaceInput')updateMeetingPlaceOptions();if(e.target.closest('#createRide'))updateNewRideForecast()});
app.addEventListener('change',e=>{if(e.target.id==='rideTemplateSelect')syncRouteChoice();else if(e.target.id==='historicalTemplateSelect')syncHistoricalRoute();else if(e.target.id==='editRouteTemplateSelect')syncEditRouteChoice();else if(e.target.closest('#createRide'))updateNewRideForecast()});
function updateNewRideForecast(){
 const f=document.querySelector('#createRide'),out=document.querySelector('#newRideForecast');if(!f||!out)return;
 const distance=Number(f.elements.namedItem('estimate').value),kind=f.elements.namedItem('routeType').value;
 const speed={flat:20,mixed:12,mountain:9}[kind]||20;
 out.textContent=distance>0&&distance<=1000?'Αρχική εκτίμηση: '+formatMovingTime(Math.ceil(distance/speed*60)+10)+' (ταχύτητα '+speed+' km/h, μαζί με 10 λεπτά). Οι Admin θα βλέπουν αργότερα και πρόβλεψη από το ιστορικό.':'Πρόσθεσε εκτιμώμενα χιλιόμετρα για υπολογισμό διάρκειας.';
}
app.addEventListener('input',e=>{
 const el=e.target;
 if(!(el instanceof HTMLInputElement)||el.name!=='pin'||el.closest('form')?.id!=='login')return;
 const form=el.form;
 if(!form||form.dataset.submitting==='1')return;
 if(/^\d{4}$/.test(el.value)){
  form.dataset.submitting='1';
  form.requestSubmit();
 }
});
app.addEventListener('submit',async e=>{
 e.preventDefault();let f=e.target;if(['gameActivityForm','gameMessageForm','gamePlanForm'].includes(f.id)||f.matches?.('.game-rate-form,.game-economy-form'))return handleGameSubmit(e);let d=new FormData(f);
 const values=Object.fromEntries(d.entries());
 if(f.id==='memberRegisterForm'||f.id==='memberLoginForm'){
  const registering=f.id==='memberRegisterForm';
  const name=String(registering?values.username:values.name||'').trim(),password=String(values.password||'');
  const firstName=String(values.firstName||'').trim(),lastName=String(values.lastName||'').trim();
  if(name.length<2||name.length>70||(registering?!matchesMemberCredential(password,values.credentialType):password.length<4||password.length>64)){toast('Έλεγξε το ψευδώνυμο και τον κωδικό.');return}
  if(registering&&(!firstName||firstName.length>50||!lastName||lastName.length>50)){toast('Συμπλήρωσε όνομα και επώνυμο.');return}
  if(registering&&password!==String(values.confirmPassword||'')){toast('Οι κωδικοί δεν ταιριάζουν.');return}
  const button=f.querySelector('button[type="submit"]');if(button)button.disabled=true;
  try{
   const result=await memberApi(registering?'register':'login',{name,...(registering?{firstName,lastName}:{}),password});
   if(result.mustChangePassword){bootstrapMemberName=name;route='memberBootstrap';render();return}
   memberSignedIn(result);await refresh();if(f.id==='memberRegisterForm')await gameCall('join');navigate('memberProfile');autoSyncBikeCloud().catch(()=>{});
  }catch(err){if(button)button.disabled=false;toast(err.message||'Η σύνδεση απέτυχε.')}
  return;
 }
 if(f.id==='memberBootstrapForm'){
  const newPassword=String(values.newPassword||'');
  if(!matchesMemberCredential(newPassword,values.credentialType)||newPassword!==values.confirmPassword){toast('Οι νέοι κωδικοί πρέπει να ταιριάζουν και να έχουν PIN 4–8 ψηφίων ή κωδικό 5–15 χαρακτήρων.');return}
  const button=f.querySelector('button[type="submit"]');if(button)button.disabled=true;
  try{const result=await memberApi('login',{name:bootstrapMemberName,password:String(values.currentPassword||''),newPassword});memberSignedIn(result);bootstrapMemberName='';await refresh();navigate('memberProfile');autoSyncBikeCloud().catch(()=>{});toast('Ο προσωπικός κωδικός αποθηκεύτηκε.')}
  catch(err){if(button)button.disabled=false;toast(err.message||'Η αλλαγή απέτυχε.')}
  return;
 }
 if(f.id==='memberRecoveryForm'){
  const name=String(values.name||'').trim();
  const resetCode=String(values.resetCode||'').trim();
  const newPassword=String(values.newPassword||'');
  if(newPassword!==String(values.confirmPassword||'')){toast('Οι νέοι κωδικοί δεν ταιριάζουν.');return}
  if(name.length<2||!resetCode||!matchesMemberCredential(newPassword,values.credentialType)){toast('Έλεγξε τα στοιχεία επαναφοράς και τον νέο κωδικό.');return}
  const button=f.querySelector('button[type="submit"]');if(button)button.disabled=true;
  try{
   const result=await memberApi('resetPassword',{name,resetCode,newPassword});
   memberSignedIn(result);
   await refresh();
   navigate('memberProfile');
   autoSyncBikeCloud().catch(()=>{});
   toast('Ο κωδικός σου άλλαξε. Ο προσωρινός κωδικός δεν ισχύει πλέον.');
  }catch(err){if(button)button.disabled=false;toast(err.message||'Η επαναφορά απέτυχε.')}
  return;
 }
 if(f.id==='memberPasswordForm'){
  const currentPassword=String(values.currentPassword||'');
  const newPassword=String(values.newPassword||'');
  if(newPassword!==String(values.confirmPassword||'')){toast('Οι νέοι κωδικοί δεν ταιριάζουν.');return}
  if(!matchesMemberCredential(newPassword,values.credentialType)){toast('Ο νέος κωδικός πρέπει να είναι PIN 4–8 ψηφίων ή κωδικό 5–15 χαρακτήρων.');return}
  const button=f.querySelector('button[type="submit"]');if(button)button.disabled=true;
  try{memberSignedIn(await memberApi('changePassword',{currentPassword,newPassword}));navigate('memberProfile');toast('Ο προσωπικός κωδικός άλλαξε.')}
  catch(err){if(button)button.disabled=false;toast(err.message||'Η αλλαγή απέτυχε.')}
  return;
 }
 if(f.id==='bikeDetailsFieldForm'){
  const bikeId=f.dataset.bikeId,field=f.dataset.field;
  const bike=ownBikes().find(x=>x.id===bikeId);
  if(!bike||bikeDetailsEditId!==bikeId||bikeDetailsFieldKey!==field)return;
  const pressure=field==='frontBar'||field==='rearBar';
  if(!pressure&&!bikeDetailFields.some(([key])=>key===field))return;
  const raw=String(values.value??'').trim();
  const details={...(bike.bike_details&&typeof bike.bike_details==='object'?bike.bike_details:{})};
  if(pressure){
   if(raw){
    const value=Number(raw.replace(',','.'));
    if(!Number.isFinite(value)||value<0.5||value>10||Math.abs(value*10-Math.round(value*10))>1e-8){
     toast('Επίλεξε πίεση 0,5–10 bar με ένα δεκαδικό.');return;
    }
    details[field]=value;
   }else delete details[field];
  }else{
   if(raw.length>160){toast('Μέγιστο 160 χαρακτήρες.');return}
   if(raw)details[field]=raw;
   else delete details[field];
  }
  const button=f.querySelector('button[type="submit"]');if(button)button.disabled=true;
  const okay=await bikeAction('saveBikeDetails',{bikeId,details},'Αποθηκεύτηκε.');
  if(okay){bikeDetailsFieldKey='';render()}else if(button)button.disabled=false;
  return;
 }
 if(f.id==='bikeRenameForm'){
  const name=String(values.name||'').trim();
  if(name.length<2||name.length>90){toast('Γράψε το μοντέλο του ποδηλάτου σου.');return}
  await bikeAction('createBike',{name},'Το ποδήλατο ονομάστηκε.');return;
 }
 if(f.id==='bikeOdometerForm'){
  const km=Number(values.km);
  if(!Number.isFinite(km)||km<0||km>1000000){toast('Έλεγξε τα συνολικά χιλιόμετρα.');return}
  await bikeAction('setOdometer',{bikeId:f.dataset.bikeId,km},'Τα χιλιόμετρα ενημερώθηκαν.');return;
 }
 if(f.id==='bikeMaintenanceForm'){
  const info={bikeId:f.dataset.bikeId,...(f.dataset.id?{id:f.dataset.id}:{}),label:String(values.label||'').trim(),
    intervalKm:String(values.intervalKm||''),intervalDays:String(values.intervalDays||''),lastKm:String(values.lastKm||''),
    lastDate:String(values.lastDate||''),notes:String(values.notes||'').trim()};
  if(!info.intervalKm&&!info.intervalDays){toast('Συμπλήρωσε διάστημα χιλιομέτρων ή ημερών.');return}
  const okay=await bikeAction('saveMaintenance',info,'Η προγραμματισμένη εργασία αποθηκεύτηκε.');
  if(okay){maintenanceEditId='';render()}return;
 }
 if(f.id==='bikeServiceForm'){
  const q=bikeWizard,bike=q.bike,date=q.date,work=q.work,notes=String(values.notes||'').trim(),km=String(values.km||'').trim();
  const dateValue=new Date(date+'T12:00:00Z');
  if(q.step!==4||!registeredBikes().includes(bike)||notes.length>600||(!serviceWorks.includes(work)&&!(q.editId&&bikeCloud.services.some(s=>s.id===q.editId&&s.work===work)))||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(dateValue.getTime())||dateValue.toISOString().slice(0,10)!==date||date>greekDay()||(km!==''&&(!/^\d+$/.test(km)||Number(km)>1000000))){toast('Έλεγξε τα στοιχεία του σέρβις.');return}
  const selected=bikeByName(bike);if(!selected){toast('Το ποδήλατο δεν βρέθηκε.');return}
  const editId=q.editId;
  const okay=await bikeAction(editId?'updateService':'addService',{bikeId:selected.id,...(editId?{id:editId}:{}),date,work,notes,km},editId?'Το σέρβις διορθώθηκε.':'Το σέρβις αποθηκεύτηκε.');
  if(okay)resetBikeWizard();return;
 }
 if(f.id==='quickRideForm'&&admin){
  const q=quickRideState,date=quickDate(),chosen=db.routeTemplates.find(x=>x.id===q.routeId);
  const departure=String(values.departureTime||q.time||'');
  const place=q.placeMode==='mavili'?'Πλατεία Μαβίλη':String(values.customPlace||q.customPlace||'').trim();
  if(!date||date<greekDay()||!chosen||!['morning','noon','afternoon'].includes(q.period)||!place){toast('Συμπλήρωσε ημέρα, μέρος ημέρας, διαδρομή και σημείο συνάντησης.');return}
  if(departure&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(departure)){toast('Μη έγκυρη ώρα.');return}
  const duplicate=db.rides.some(r=>!r.done&&r.date===date&&r.routeTemplateId===chosen.id);
  if(duplicate&&!await appConfirm('Υπάρχει ήδη προγραμματισμένη βόλτα με αυτή τη διαδρομή την ίδια ημέρα. Να δημοσιευτεί άλλη;'))return;
  const button=f.querySelector('button[type="submit"]');button.disabled=true;
  if(await perform('create',{date,time:departure,timePeriod:q.period,routeTemplateId:chosen.id,place,title:chosen.name,routeType:chosen.route_type,estimate:chosen.estimate??''},'Η βόλτα δημοσιεύτηκε.'))navigate('upcoming');else button.disabled=false;
 }else if(f.id==='login'){
  const attempted=String(d.get('pin')||'');
  pin=attempted;
  try{const result=await api('login');adminToken=result.adminToken;pin='';if(!adminToken)throw Error('Απαιτείται ενημέρωση της υπηρεσίας.');if(!writeLocal('voltesAdminToken',adminToken))message='Η σύνδεση ισχύει για τώρα, αλλά ο browser δεν επιτρέπει να αποθηκευτεί.';await refresh();navigate(embeddedAdminRoute||'settings')}
  catch(err){pin='';adminToken='';writeLocal('voltesAdminToken','');toast(err.message);const input=app.querySelector('#login input[name="pin"]');if(input){input.value='';input.form.dataset.submitting='0';input.focus()}}
 }else if(f.id==='saveRouteForm'&&admin){
  const points=String(values.points||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(await perform('saveRoute',{name:values.name,points,routeType:values.routeType,estimate:values.estimate},'Η διαδρομή αποθηκεύτηκε.'))navigate('routes');
 }else if(f.id==='editRouteForm'&&admin){
  const points=String(values.points||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(points.length<2||points.length>6){toast('Συμπλήρωσε 2–6 σημεία.');return}
  const button=f.querySelector('button[type="submit"]');button.disabled=true;
  if(await perform('editRoute',{id:f.dataset.id,name:values.name,points,routeType:values.routeType,estimate:values.estimate},'Η διαδρομή ενημερώθηκε.'))navigate('routes');else button.disabled=false;
 }else if(f.id==='createRide'&&admin){
  if(await perform('create',values,'Η βόλτα δημοσιεύτηκε.'))navigate('upcoming');
 }else if(f.id==='addRider'&&admin){
  await perform('addRider',{name:values.name,member:values.riderType==='member'},'Ο ποδηλάτης προστέθηκε.');
 }else if(f.id==='signupForm'){
  const button=f.querySelector('button');button.disabled=true;
  await submitRideSignup(f.dataset.id,String(values.name||'').trim());
 }else if(f.id==='editPlannedForm'&&admin){
  if(f.dataset.saving)return;const fields=Object.fromEntries(new FormData(f));if(!fields.time&&!fields.timePeriod){toast('Όρισε ώρα ή μέρος της ημέρας.');return}
  f.dataset.saving='1';const submit=f.querySelector('button[type="submit"]');if(submit)submit.disabled=true;
  const keepRoute=fields.routeTemplateId==='keep';if(keepRoute)fields.routeTemplateId='';
  try{await api('editPlannedRide',{...fields,id:f.dataset.id,keepRoute});await refresh();navigate('home');toast('Η βόλτα ενημερώθηκε.')}catch(err){const note=document.createElement('p');note.className='alert';note.textContent=err.message;f.append(note)}finally{delete f.dataset.saving;if(submit)submit.disabled=false}
 }else if(f.id==='editCompletedForm'&&admin){
  const points=String(values.points||'').split(',').map(x=>x.trim()).filter(Boolean);
  const attendees=d.getAll('person').map(x=>String(x).trim());
  const title=String(values.title||'').trim();
  if(title.length<2||title.length>100||!(points.length===0||(points.length>=2&&points.length<=6))||points.some(x=>x.length<2||x.length>80)||!attendees.length){
   const notice=document.createElement('p');notice.className='alert validationError';notice.textContent='Συμπλήρωσε τίτλο, τουλάχιστον έναν συμμετέχοντα και είτε 2–6 σημεία είτε κανένα.';f.querySelector('.validationError')?.remove();f.prepend(notice);return;
  }
  const button=f.querySelector('button[type="submit"]');button.disabled=true;
  try{
   await api('editCompletedRide',{id:f.dataset.id,title,attendees,points,routeType:values.routeType,routeTemplateId:values.routeTemplateId});
   await refresh();navigate('history');
  }catch(err){
   button.disabled=false;
   const notice=document.createElement('p');notice.className='alert validationError';notice.setAttribute('role','alert');notice.textContent=err.message;f.querySelector('.validationError')?.remove();f.prepend(notice);
  }
 }else if(f.id==='historicalForm'&&admin){
  let completion;
  try{completion=validateCompletion({...values,attendees:d.getAll('person'),slowed:d.getAll('slowed')});if(!values.date)throw Error('Συμπλήρωσε την ημερομηνία της βόλτας.')}
  catch(err){let notice=document.createElement('p');notice.className='alert validationError';notice.textContent=err.message;f.querySelector('.validationError')?.remove();f.prepend(notice);return}
  const button=f.querySelector('button[type=submit],button:not([type])');button.disabled=true;
  try{await api('addHistoricalRide',{...completion,date:values.date,time:values.time,title:values.title,routeTemplateId:values.routeTemplateId});await refresh();navigate('history')}
  catch(err){button.disabled=false;let notice=document.createElement('p');notice.className='alert validationError';notice.textContent=err.message;f.querySelector('.validationError')?.remove();f.prepend(notice)}
 }else if(f.id==='finishForm'&&admin){
  if(!completionV2){toast('Απαιτείται ενημέρωση του backend.');return}
  let completion;
  try{completion=validateCompletion({...values,attendees:d.getAll('person'),slowed:d.getAll('slowed')})}
  catch(err){let notice=document.createElement('p');notice.className='alert';notice.setAttribute('role','alert');notice.textContent=err.message;f.querySelector('.validationError')?.remove();notice.classList.add('validationError');f.prepend(notice);return}
  const button=f.querySelector('button[type=submit],button:not([type])');button.disabled=true;
  try{await api('finish',{id:f.dataset.id,...completion});await refresh();navigate('history')}
  catch(err){button.disabled=false;let notice=document.createElement('p');notice.className='alert';notice.setAttribute('role','alert');notice.textContent=err.message;f.prepend(notice)}
 }
});

/* Member activity game: server state, never client-owned currency. */
const gameUrl=API_URL.replace(/\/rapid-responder\/?(?:\?.*)?$/,'/voltes-game');
const gameSports={bike:['🚴','Ποδηλασία','km'],run:['🏃','Τρέξιμο','km'],walk:['🚶','Περπάτημα','km'],gym:['🏋️','Γυμναστήριο','λεπτά'],steps:['👣','Βήματα','χιλ. βήματα']};
let gameData=null,gameAdminData=null,gameOwner='',gameTab='activity',gameBusy=false,gameError='',gameSport='bike',gameRecipient='',gameStoreFilter='',gameStoreGroup='',gameAdminError='',gameStorePage=1,gameRankingPeriod='all',gameRankingSport='xp',gamePreviewItem='',gameViewingMember='',gameGiftVisible=false,gameGroupMode=false,gameAdminMultiplier=4,gameAdminProduct='',gameInFlight=null,gameRequestSeq=0;
const gfmt=n=>Number(n||0).toLocaleString('el-GR',{maximumFractionDigits:2});
const gday=()=>greekDay();
function gbtn(t,action,extra=''){return '<button type="button" class="btn secondary game-btn" data-game="'+safe(action)+'" '+extra+'>'+t+'</button>'}
function gameReset(){gameStoreGroup='';gameStoreFilter='';directorySelectedName='';directoryView='members';gamePreviewItem='';gameViewingMember='';gameGiftVisible=false;gameGroupMode=false;gameRequestSeq++;gameInFlight=null;gameBusy=false;gameData=null;gameAdminData=null;gameOwner='';gameError='';gameAdminError='';gameRecipient='';gameTab='activity'}
function gameVisible(){return ['members','memberProfile','memberDirectory','activityGame','activityAppearance','sportGame','communityGame','activityAdmin'].includes(route)}
async function gameCall(action,fields={},isAdmin=false){
 const owner=memberToken,at=adminToken,identity=isAdmin?'admin:'+at:'member:'+owner;
 if(gameInFlight){
  if(gameInFlight.identity===identity)return gameInFlight.promise;
  if(action==='state'||action==='admin_state'){await gameInFlight.promise;return gameCall(action,fields,isAdmin)}
  return false;
 }
 const seq=++gameRequestSeq;gameBusy=true;if(isAdmin)gameAdminError='';else gameError='';
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),12000);
 const promise=(async()=>{
  try{
   const response=await fetch(gameUrl,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,body:JSON.stringify({action,...fields,...(isAdmin?{adminToken:at}:{memberToken:owner})})});
   const x=await response.json();if(!response.ok||!x?.ok)throw Error(x?.error||'Η ενέργεια απέτυχε.');
   if(seq!==gameRequestSeq)return false;
   if(isAdmin&&at===adminToken)gameAdminData=x;else if(!isAdmin&&owner===memberToken){gameData=x;gameOwner=owner}
   return true;
  }catch(e){if(seq===gameRequestSeq){const msg=e.name==='AbortError'?'Η σύνδεση άργησε. Πάτησε ξανά δοκιμή.':e.message||'Δεν ήταν δυνατή η σύνδεση.';if(isAdmin)gameAdminError=msg;else gameError=msg}return false}
  finally{clearTimeout(timer);if(seq===gameRequestSeq){gameBusy=false;gameInFlight=null;if(gameVisible())render()}}
 })();
 gameInFlight={identity,promise};return promise;
}
function gameLevel(x){const xp=Number(x||0);return {level:1+Math.floor(xp/1000),progress:xp%1000}}
function gameSummary(x){const l=gameLevel(x.xp),tot=x.totals||{};return '<div class="game-summary"><div><small>Επίπεδο</small><b>'+l.level+'</b></div><div><small>XP</small><b>'+gfmt(l.progress)+'/1000</b><progress max="1000" value="'+l.progress+'"></progress></div><div><small>Νομίσματα</small><b>🪙 '+gfmt(x.coins)+'</b></div><div><small>Σύνολο km</small><b>'+gfmt(Number(tot.bike||0)+Number(tot.walk||0)+Number(tot.run||0))+'</b></div></div>'}
const gameCosmeticCats=['color','frame','background','effect','title','trophy'];
const gameAccessoryGroups=['Συντήρηση & εργαλεία','Καθημερινά αξεσουάρ','Εξοπλισμός αναβάτη','Απόδοση & τεχνολογία'];
const gameAccessoryDetails={"bike_accessory_bottle":{"group":1,"desc":"Παγούρι ποδηλασίας για ενυδάτωση.","svg":"<path d=\"M56 19h48v13l7 10v63q0 12-12 12H61q-12 0-12-12V42l7-10z\" fill=\"#4ab7e8\"/><path d=\"M64 13h32v10H64z\" fill=\"#24374d\"/><path d=\"M49 61h62v28H49z\" fill=\"#f3f8fc\"/><path d=\"M63 74h34\" stroke=\"#1b719a\"/>"},"bike_accessory_cage":{"group":1,"desc":"Στήριγμα παγουριού στον σκελετό.","svg":"<path d=\"M59 20v91h46l12-15 7-61-14-12M59 43l-17 16v39l17 13M59 76h52l10-17\" fill=\"none\" stroke=\"#35b3d2\" stroke-width=\"8\"/><circle cx=\"60\" cy=\"35\" r=\"3\" fill=\"#e2ecf6\"/><circle cx=\"60\" cy=\"96\" r=\"3\" fill=\"#e2ecf6\"/>"},"bike_accessory_bell":{"group":1,"desc":"Κουδουνάκι για το τιμόνι.","svg":"<path d=\"M41 78a39 39 0 0 1 78 0v8H41z\" fill=\"#e1ae48\"/><path d=\"M36 86h88v9H36z\" fill=\"#b9c9d7\"/><path d=\"M76 37h8v-9h-8zM116 71l18-12\" fill=\"#d9e8ef\"/><circle cx=\"80\" cy=\"106\" r=\"13\" fill=\"none\" stroke=\"#758da4\" stroke-width=\"7\"/>"},"bike_accessory_patch":{"group":0,"desc":"Μπαλώματα και κόλλα για επισκευή σαμπρέλας.","svg":"<rect x=\"26\" y=\"41\" width=\"72\" height=\"62\" rx=\"8\" fill=\"#245e8c\"/><path d=\"M26 61h72\" stroke=\"#91ddff\"/><circle cx=\"48\" cy=\"82\" r=\"12\" fill=\"#f0a651\"/><circle cx=\"77\" cy=\"82\" r=\"12\" fill=\"#f0a651\"/><path d=\"M110 32h19l4 15-6 55h-19l-5-55z\" fill=\"#e2e8ee\"/><path d=\"M110 32v-8h19v8M108 68h21\" stroke=\"#e9a43c\" stroke-width=\"6\"/>"},"bike_accessory_tube":{"group":0,"desc":"Ανταλλακτική σαμπρέλα με βαλβίδα.","svg":"<ellipse cx=\"80\" cy=\"67\" rx=\"48\" ry=\"43\" fill=\"none\" stroke=\"#526274\" stroke-width=\"17\"/><ellipse cx=\"80\" cy=\"67\" rx=\"48\" ry=\"43\" fill=\"none\" stroke=\"#a3b1bc\" stroke-width=\"2\"/><path d=\"M112 98l13 17\" stroke=\"#e7c96d\" stroke-width=\"6\"/><path d=\"M123 112l5 8\" stroke=\"#d3dde8\" stroke-width=\"4\"/>"},"bike_accessory_lever":{"group":0,"desc":"Μοχλοί για αφαίρεση ελαστικού από τη ζάντα.","svg":"<g transform=\"rotate(-20 80 65)\"><path d=\"M51 18h14v80l-8 13-9-5 3-10z\" fill=\"#30b4e2\"/><path d=\"M78 20h14v80l-8 13-9-5 3-10z\" fill=\"#e9b64e\"/><path d=\"M105 17h14v80l-8 13-9-5 3-10z\" fill=\"#ef7863\"/></g>"},"bike_accessory_pump":{"group":0,"desc":"Μικρή φορητή τρόμπα για τις βόλτες.","svg":"<g transform=\"rotate(32 80 65)\"><rect x=\"69\" y=\"38\" width=\"22\" height=\"76\" rx=\"5\" fill=\"#a9c5d8\"/><path d=\"M80 38V13\" stroke=\"#bce5f6\" stroke-width=\"7\"/><rect x=\"55\" y=\"9\" width=\"50\" height=\"10\" rx=\"4\" fill=\"#297ca7\"/><path d=\"M80 114v7h25\" fill=\"none\" stroke=\"#e9b64e\" stroke-width=\"6\"/></g>"},"bike_accessory_multitool":{"group":0,"desc":"Πτυσσόμενο εργαλείο με εξάγωνα κλειδιά.","svg":"<rect x=\"52\" y=\"49\" width=\"57\" height=\"62\" rx=\"8\" fill=\"#276f9d\"/><path d=\"M60 52L35 25V15h10M74 52V14h10M91 52l22-33h14M101 57l30-7\" fill=\"none\" stroke=\"#becdd9\" stroke-width=\"7\"/><path d=\"M63 65v33M76 65v33M89 65v33M102 65v33\" stroke=\"#bce8f8\" stroke-width=\"3\"/>"},"bike_accessory_bag":{"group":1,"desc":"Τσαντάκι κάτω από τη σέλα για εργαλεία.","svg":"<path d=\"M28 34q47-19 104 0l-19 13H52z\" fill=\"#a5b7c9\"/><path d=\"M67 47v14M107 47v14\" stroke=\"#839db4\" stroke-width=\"6\"/><path d=\"M43 62q0-12 15-12h57l15 19-16 32H55q-12 0-12-12z\" fill=\"#2c455d\"/><path d=\"M43 78h84\" stroke=\"#70d1e5\"/><path d=\"M65 55v43M105 55v43\" stroke=\"#93a7bd\" stroke-width=\"5\"/>"},"bike_accessory_lights":{"group":1,"desc":"Μπροστινό λευκό και πίσω κόκκινο φως.","svg":"<rect x=\"23\" y=\"35\" width=\"76\" height=\"52\" rx=\"10\" fill=\"#344c60\"/><rect x=\"29\" y=\"41\" width=\"27\" height=\"40\" rx=\"5\" fill=\"#ecfaff\"/><path d=\"M29 37L10 22M29 86L10 101\" stroke=\"#a5eaff\" stroke-width=\"4\"/><rect x=\"112\" y=\"38\" width=\"24\" height=\"56\" rx=\"8\" fill=\"#ed4752\"/><path d=\"M117 49h14M117 62h14M117 75h14\" stroke=\"#ffb5a7\" stroke-width=\"4\"/><path d=\"M56 88v17h23V88M119 94v12h10V94\" fill=\"none\" stroke=\"#8299af\" stroke-width=\"5\"/>"},"bike_accessory_lock":{"group":1,"desc":"Κλειδαριά τύπου U για το ποδήλατο.","svg":"<path d=\"M48 77V43a32 32 0 0 1 64 0v34\" fill=\"none\" stroke=\"#aabccc\" stroke-width=\"13\"/><rect x=\"33\" y=\"71\" width=\"94\" height=\"32\" rx=\"8\" fill=\"#e4ac39\"/><circle cx=\"80\" cy=\"84\" r=\"5\" fill=\"#24364b\"/><path d=\"M80 87v7\" stroke=\"#24364b\" stroke-width=\"4\"/>"},"bike_accessory_gloves":{"group":2,"desc":"Γάντια ποδηλασίας με προστατευμένη παλάμη.","svg":"<path d=\"M41 109L28 82l-6-23q-1-8 8-7l12 15V33q0-8 9-8l7 35V20q0-9 10-7l7 47V24q0-9 10-6l7 44V35q0-9 10-6l8 40-6 40z\" fill=\"#304e6c\"/><path d=\"M49 72q25-13 50 0l-5 24H57z\" fill=\"#50b5db\"/><path d=\"M42 110h63v11H42z\" fill=\"#89c8e8\"/>"},"bike_accessory_glasses":{"group":2,"desc":"Αθλητικά γυαλιά με μεγάλο προστατευτικό φακό.","svg":"<path d=\"M19 48q61-17 122 0l-10 38q-5 13-19 9L86 81H74L48 95Q30 99 26 84z\" fill=\"#53b7cf\"/><path d=\"M19 48q61-17 122 0\" fill=\"none\" stroke=\"#e7c761\" stroke-width=\"8\"/><path d=\"M23 51L9 39M137 51l14-12M64 81l16-15 16 15\" fill=\"none\" stroke=\"#95b0c9\" stroke-width=\"5\"/><path d=\"M40 61l20-8M99 61l20-8\" stroke=\"#c6f7ff\" stroke-width=\"4\"/>"},"helmet":{"group":2,"desc":"Αεριζόμενο ποδηλατικό κράνος.","svg":"<path d=\"M20 79q-2-49 57-59 46-9 64 37l-7 25-32 8-20-10-28 15-34-4z\" fill=\"#43a9d8\"/><path d=\"M34 66q10-29 36-32M66 70q12-32 34-33M100 67q8-17 20-17\" fill=\"none\" stroke=\"#173d61\" stroke-width=\"9\"/><path d=\"M46 91l20 30 18-31M100 90l-21 27\" fill=\"none\" stroke=\"#9eafbf\" stroke-width=\"4\"/>"},"bike_accessory_pedals":{"group":3,"desc":"Κουμπωτά πετάλια για παπούτσια ποδηλασίας.","svg":"<g transform=\"rotate(-20 80 65)\"><path d=\"M31 58h35\" stroke=\"#b4c8d7\" stroke-width=\"10\"/><path d=\"M65 37h55l13 23-13 33H65L53 64z\" fill=\"#334a60\"/><path d=\"M77 46h33l9 15-10 22H78L66 63z\" fill=\"none\" stroke=\"#d1e1ea\" stroke-width=\"6\"/><path d=\"M77 51h31M77 77h31\" stroke=\"#e9b44f\" stroke-width=\"5\"/></g>"},"bike_accessory_cleats_shoes":{"group":2,"desc":"Παπούτσια δρόμου με σχαράκια SPD-SL.","svg":"<path d=\"M23 90l13-16 31-13 13-28h29l8 35 23 14v20H20z\" fill=\"#c6dce9\"/><path d=\"M20 95h120v10H20z\" fill=\"#344e67\"/><path d=\"M63 66l41 2M77 51l29 2\" stroke=\"#447ba6\" stroke-width=\"5\"/><circle cx=\"91\" cy=\"66\" r=\"6\" fill=\"#1e3c58\"/><path d=\"M72 105h38l-8 11H79z\" fill=\"#e8b244\"/>"},"bike_accessory_tyres":{"group":3,"desc":"Σετ ελαστικών ποδηλάτου για tubeless χρήση.","svg":"<ellipse cx=\"64\" cy=\"65\" rx=\"36\" ry=\"49\" fill=\"none\" stroke=\"#2b3848\" stroke-width=\"13\"/><ellipse cx=\"64\" cy=\"65\" rx=\"36\" ry=\"49\" fill=\"none\" stroke=\"#91a2ae\" stroke-width=\"2\" stroke-dasharray=\"4 5\"/><ellipse cx=\"99\" cy=\"65\" rx=\"36\" ry=\"49\" fill=\"none\" stroke=\"#526777\" stroke-width=\"13\"/><ellipse cx=\"99\" cy=\"65\" rx=\"36\" ry=\"49\" fill=\"none\" stroke=\"#c0d0da\" stroke-width=\"2\" stroke-dasharray=\"4 5\"/>"},"bike_accessory_computer":{"group":3,"desc":"Υπολογιστής GPS τιμονιού για διαδρομές και δεδομένα.","svg":"<rect x=\"47\" y=\"13\" width=\"66\" height=\"104\" rx=\"12\" fill=\"#263e54\"/><rect x=\"55\" y=\"23\" width=\"50\" height=\"75\" rx=\"4\" fill=\"#cde7e8\"/><path d=\"M60 80l11-20 12 7 15-27\" fill=\"none\" stroke=\"#1689a2\" stroke-width=\"5\"/><path d=\"M61 35h34M61 89h34\" stroke=\"#749ba6\"/><circle cx=\"80\" cy=\"107\" r=\"4\" fill=\"#8ad6e6\"/>"},"bike_accessory_radar":{"group":3,"desc":"Πίσω ραντάρ ανίχνευσης οχημάτων.","svg":"<rect x=\"65\" y=\"13\" width=\"30\" height=\"90\" rx=\"10\" fill=\"#31465b\"/><rect x=\"70\" y=\"22\" width=\"20\" height=\"32\" rx=\"6\" fill=\"#eb4d58\"/><path d=\"M72 66h16M72 74h16\" stroke=\"#a4bdcb\" stroke-width=\"3\"/><path d=\"M55 38q-22 20 0 40M105 38q22 20 0 40M44 26q-36 32 0 64M116 26q36 32 0 64\" fill=\"none\" stroke=\"#75d9e9\" stroke-width=\"3\"/><path d=\"M80 103v13\" stroke=\"#9aafbe\" stroke-width=\"7\"/>"},"bike_accessory_power":{"group":3,"desc":"Μετρητής ισχύος με αισθητήρα στον δισκοβραχίονα.","svg":"<circle cx=\"67\" cy=\"74\" r=\"36\" fill=\"none\" stroke=\"#a7bac8\" stroke-width=\"9\" stroke-dasharray=\"6 3\"/><circle cx=\"67\" cy=\"74\" r=\"25\" fill=\"none\" stroke=\"#657f93\" stroke-width=\"4\"/><path d=\"M67 74l49-49\" stroke=\"#38536e\" stroke-width=\"17\"/><path d=\"M115 25h23\" stroke=\"#b4c8d5\" stroke-width=\"8\"/><rect x=\"81\" y=\"44\" width=\"22\" height=\"13\" rx=\"4\" transform=\"rotate(-45 92 50)\" fill=\"#f0b94c\"/><circle cx=\"67\" cy=\"74\" r=\"7\" fill=\"#d4e5ee\"/>"},"bike_accessory_trainer":{"group":3,"desc":"Έξυπνο προπονητήριο εσωτερικού χώρου.","svg":"<path d=\"M77 65l-45 44M77 65l52 44M25 109h30M112 109h25\" fill=\"none\" stroke=\"#91a9bc\" stroke-width=\"9\"/><circle cx=\"69\" cy=\"59\" r=\"35\" fill=\"#3c5770\"/><circle cx=\"69\" cy=\"59\" r=\"25\" fill=\"none\" stroke=\"#74c9e0\" stroke-width=\"5\"/><circle cx=\"69\" cy=\"59\" r=\"8\" fill=\"#a9d9e5\"/><path d=\"M102 55h25v18h-25\" fill=\"#a3b5c5\"/><path d=\"M108 55v18M115 55v18M122 55v18\" stroke=\"#29425d\" stroke-width=\"3\"/>"}};
function gameAccessoryInfo(c){return c?.source_category==='bike_accessory'&&Object.prototype.hasOwnProperty.call(gameAccessoryDetails,c.id)?gameAccessoryDetails[c.id]:null}
function gameAccessoryDescription(c){const info=gameAccessoryInfo(c);return info?'<small class="game-accessory-description">'+safe(info.desc)+'</small>':''}
function gameAccessorySections(items,renderItem){return gameAccessoryGroups.map((name,i)=>{const group=items.filter(c=>(gameAccessoryInfo(c)?.group??3)===i);return group.length?'<section class="game-accessory-section"><h3>'+safe(name)+' <small>('+group.length+')</small></h3><div class="game-grid game-products">'+group.map(renderItem).join('')+'</div></section>':''}).join('')}
app.addEventListener('error',e=>{const img=e.target;if(img?.tagName!=='IMG'||!img.hasAttribute('data-game-photo-fallback'))return;const fallback=document.createElement('span');fallback.className='game-icon';fallback.textContent=img.getAttribute('data-game-photo-fallback')||'🎁';img.nextElementSibling?.classList.contains('game-credit')&&img.nextElementSibling.remove();img.replaceWith(fallback)},true);
function gamePicture(c){const id=typeof c.id==='string'&&/^[a-z0-9_]+$/.test(c.id)?c.id:'';return id?'<img class="game-product-photo" loading="lazy" decoding="async" src="images/shop/'+id+'.svg?v=20261213-real-photos" alt="'+safe(c.name)+'" data-game-photo-fallback="'+safe(c.icon||'🎁')+'">':'<span class="game-icon">'+safe(c.icon)+'</span>'}
function gameCosmeticStyle(x){const a=x?.appearance||{},key=k=>(a[k]||'').replace(/^pred_[a-z]+_/,'');const colors={mint:'#a8f4cf',coral:'#ff9c8b',lavender:'#c8b7fa',lime:'#c4f16e',peach:'#ffc5a0',teal:'#45d1c5',sky:'#91cfff',rose:'#ff679e',amber:'#ffc35c',ice:'#c2f4ff',ivory:'#fff0d3',ruby:'#ff5874',emerald:'#36e4a0',sapphire:'#82a4ff',amethyst:'#bd8bff',blue:'#59a9ff',green:'#56d39a',purple:'#be91ff',red:'#f77c7c',pink:'#ffa8dd',orange:'#ffb26a',cyan:'#73e5ee',silver:'#d6e0ef',gold:'#ffd478',rainbow:'#b891ff'};const frames={copper:'#d99564',mint:'#8eefd0',rose:'#f0a3b7',bronze:'#ba9363',ocean:'#5ba9fa',jade:'#56ce9e',obsidian:'#8993aa',pearl:'#f5e8ff',ruby:'#ff5274',sapphire:'#728eff',amethyst:'#d6a0ff',frost:'#a2efff',sun:'#ffcf6e',emerald:'#40ebaa',prism:'#aee6ff',eclipse:'#b698ff',blue:'#59a9ff',silver:'#d6e0ef',gold:'#ffd478',glow:'#65f6f1',diamond:'#a3ecff',legend:'#ffba58',fire:'#ff8a45',electric:'#e7d748',galaxy:'#ae9bff'};const bg={lagoon:'#167477',meadow:'#527b40',rain:'#465e79',autumn:'#9b5b39',winter:'#6a93ab',cherry:'#8e557b',oceanfloor:'#155c88',canyon:'#945b46',volcano:'#8a3836',moon:'#4b557a',neoncity:'#4a3278',aurora:'#176d6c',nebula:'#654d9d',mosaic:'#765e87',temple:'#8b6a36',eclipse:'#504272',sea:'#164d76',forest:'#16483b',sunset:'#573c57',night:'#151d47',mountain:'#364c62',desert:'#765333',space:'#2a2055',royal:'#513965',legend:'#5b243e'};return 'style="--game-accent:'+ (colors[key('color')]||(x.style==='gold'?'#ffe2a0':x.style==='green'?'#b2ffcd':'#83c2ff'))+';--game-frame:'+(frames[key('frame')]||(x.style==='gold'?'#f2bf57':x.style==='green'?'#79dda6':'#477fbd88'))+';--game-bg:'+(bg[key('background')]||(x.style==='gold'?'#785421':x.style==='green'?'#184b36':'#173b64'))+'"'}
function gameCosmeticTitle(x){const a=x?.appearance||{},catalog=x?.catalog||gameData?.catalog||[],title=catalog.find(c=>c.id===a.title),effect=catalog.find(c=>c.id===a.effect);return (title||effect)?'<p class="game-cosmetic-title">'+safe([title?.icon,title?.name,effect?.icon].filter(Boolean).join(' '))+'</p>':''}
function gameProfileTrophy(x){const t=(x.catalog||gameData?.catalog||[]).find(c=>c.id===x.appearance?.trophy&&c.source_category==='trophy');return t?'<span class="game-profile-trophy" data-trophy="'+safe(t.id)+'" title="'+safe(t.name)+'" aria-label="'+safe(t.name)+'">'+safe(t.icon)+'</span>':''}
function gameIdentity(x,person,own=false){const l=gameLevel(x.xp),p=person||{name:memberName()},style=gameCosmeticStyle(x),effect=(x.appearance?.effect||'').replace(/^pred_effect_/,'') ,frame=(x.appearance?.frame||'').replace(/^pred_frame_/,''),background=(x.appearance?.background||'').replace(/^pred_background_/,''),color=(x.appearance?.color||'').replace(/^pred_color_/,'');return '<div class="game-identity game-effect-'+safe(effect)+' game-frame-'+safe(frame)+' game-background-'+safe(background)+' game-color-'+safe(color)+' game-title-'+safe((x.appearance?.title||'').replace(/^pred_title_/,''))+' game-identity-'+safe(x.style||'blue')+'" '+style+'><div class="game-identity-top"><div class="game-identity-avatar">'+riderAvatar(p)+'</div><div><h2>'+safe(p.name)+gameProfileTrophy(x)+'</h2>'+gameCosmeticTitle(x)+'<small>Επίπεδο '+l.level+' · '+gfmt(x.xp)+' XP</small></div><b class="game-identity-coins">🪙 '+gfmt(x.coins)+'</b></div><progress max="1000" value="'+l.progress+'" aria-label="Πρόοδος επιπέδου"></progress>'+(own?gbtn('🎨 Η εμφάνισή μου','open','data-game-tab="owned"'):'')+'</div>'}
const gameLifeCats=['Σπίτι','Αυτοκίνητο','Μηχανή','Κατοικίδιο','Κινητό','Ρολόι','Ποδήλατο','Τεχνολογία','Ταξίδια','Εξοπλισμός','Παροχές','Τέχνη','Πολυτέλεια','Εποχιακά','Τρόπαια'];
function gameBikeAccessories(x){const catalog=gameData?.catalog||x.catalog||[],owned=x.owned||[],items=catalog.filter(c=>c.source_category==='bike_accessory'&&owned.includes(c.id));return '<h3>🚲 Αξεσουάρ ποδηλάτου ('+items.length+')</h3>'+(items.length?'<div class="game-life-grid game-bike-accessories">'+items.map(c=>'<div class="game-life-item">'+gamePicture(c,false)+'<b>'+safe(c.name)+'</b></div>').join('')+'</div>':'<p class="muted">Δεν έχουν αποκτηθεί ακόμη αξεσουάρ.</p>')}
function gameLife(x){const catalog=gameData?.catalog||x.catalog||[],owned=x.owned||[];return '<h2>Η καθημερινότητά μου</h2><div class="game-life-grid">'+gameLifeCats.map(cat=>{const items=catalog.filter(c=>c.category===cat&&owned.includes(c.id)).sort((a,b)=>b.price-a.price),c=items[0];return '<div class="game-life-item"><strong>'+safe(cat)+'</strong>'+(c?gamePicture(c,false)+'<b>'+safe(c.name)+'</b><small>'+items.length+' αποκτήματα</small>':gameCategoryPhoto(cat,'game-life-empty-photo')+'<small>Δεν αποκτήθηκε</small>')+'</div>'}).join('')+'</div>'+gameBikeAccessories(x)}
function gameGifts(x,own=false){const catalog=gameData?.catalog||x.catalog||[],gifts=x.gifts||[];return '<h2>🎁 '+(own?'Τα δώρα μου':'Δώρα')+'</h2>'+(gifts.length?'<div class="game-life-grid">'+gifts.map(g=>{const c=catalog.find(i=>i.id===g.item);return '<article class="game-life-item">'+(c?gamePicture(c):'🎁')+'<strong>'+safe(c?.name||'Δώρο')+'</strong><small>Από '+safe(g.sender)+'</small>'+(own?'<small>'+ (g.visible?'👁 Φανερό':'🔒 Κρυφό')+'</small>':'')+'</article>'}).join('')+'</div>':'<p class="muted">Δεν υπάρχουν ακόμη δώρα.</p>')}
function gameStepsProfileCard(x){
 const days=Array.isArray(x.stepsSummary?.days)?x.stepsSummary.days:[];
 const latest=days.map(d=>d.synced_at).filter(v=>Number.isFinite(Date.parse(v))).sort((a,b)=>Date.parse(b)-Date.parse(a))[0];
 const syncText=latest?new Date(latest).toLocaleString('el-GR',{timeZone:'Europe/Athens',dateStyle:'short',timeStyle:'short',hourCycle:'h23'}):'Δεν έχει γίνει συγχρονισμός';
 const today=gday(),todayRow=days.find(d=>d.activity_date===today);
 const todaySteps=Number(todayRow?.steps||0);
 const weekSteps=days.slice(0,7).reduce((sum,d)=>sum+Number(d.steps||0),0);
 const todayReward=(x.activities||[]).filter(a=>a.sport==='steps'&&a.day===today).reduce((sum,a)=>sum+Number(a.reward||0),0);
 const rewards=new Map((x.activities||[]).filter(a=>a.sport==='steps').map(a=>[a.day,Number(a.reward||0)]));
 const history=days.slice(0,7).map(d=>'<div class="game-row"><span>'+safe(datefmt(d.activity_date))+'<small>'+gfmt(d.steps)+' βήματα</small></span><b>+'+gfmt(rewards.get(d.activity_date)||0)+' 🪙</b></div>').join('');
 return '<section class="card game-card game-profile-steps" '+gameCosmeticStyle(x)+'><div class="game-section-head"><h2>👣 Η δραστηριότητά μου</h2><small>Health Connect</small></div><div class="game-history-grid"><div><span>Σημερινά βήματα</span><b>'+gfmt(todaySteps)+'</b></div><div><span>Κέρδισες σήμερα</span><b>🪙 '+gfmt(todayReward)+'</b></div><div><span>Βήματα 7 ημερών</span><b>'+gfmt(weekSteps)+'</b></div><div><span>Τελευταίος συγχρονισμός</span><b>'+safe(syncText)+'</b></div></div><details class="game-steps-history"><summary>Ιστορικό βημάτων και ανταμοιβών</summary>'+(history||'<p class="muted">Δεν υπάρχουν ακόμη καταχωρισμένα βήματα.</p>')+'</details></section>';
}
function gameProfileCard(){if(!memberAccount)return '';const x=gameOwner===memberToken?gameData:null;if(x?.status!=='approved')return '';return '<section class="card game-card game-profile-life" '+gameCosmeticStyle(x)+'>'+gameLife(x)+'</section><section class="card game-card game-profile-gifts" '+gameCosmeticStyle(x)+'>'+gameGifts(x,true)+'</section>'+gameStepsProfileCard(x)}
function gameMorePage(){return '<h1>Περισσότερα</h1><section class="card"><div class="game-more-grid"><button class="game-more-tile" data-go="history"><img class="game-more-photo" loading="lazy" src="images/more/history.svg?v=neon-restored-20261214" alt="">Ιστορικό βόλτας</button><button class="game-more-tile" data-go="memberDirectory"><img class="game-more-photo" loading="lazy" src="images/more/members.svg?v=neon-restored-20261214" alt="">Μέλη &amp; κατάταξη</button>'+[['awards','images/more/awards.svg','Επιτεύγματα'],['gift','images/more/gift.svg','Δώρα'],['chat','images/more/chat.svg','Συνομιλία'],['private','images/more/private.svg','Μηνύματα'],['plans','images/more/plans.svg','Ομαδικά']].map(([k,i,t])=>'<button class="game-more-tile" data-game="open" data-game-tab="'+k+'"><img class="game-more-photo" loading="lazy" decoding="async" src="'+i+'?v=neon-restored-20261214" alt="">'+t+'</button>').join('')+'<a class="game-more-tile" href="https://seemsfunny21.github.io/activity/" target="_blank" rel="noopener noreferrer" style="text-decoration:none;color:inherit"><img class="game-more-photo" loading="lazy" src="images/more/activity.svg?v=neon-restored-20261214" alt="">Προσωπικές μετρήσεις</a><button class="game-more-tile" data-go="settings"><img class="game-more-photo" loading="lazy" src="images/more/settings.svg?v=neon-restored-20261214" alt="">Ρυθμίσεις & ειδοποιήσεις</button>'+(memberAccount?'<button type="button" class="game-more-tile" data-do="memberLogout"><img class="game-more-photo" loading="lazy" src="images/more/logout.svg?v=neon-restored-20261214" alt="">Έξοδος</button>':'')+(admin?'<button class="game-more-tile" style="grid-column:1/-1" data-go="activityAdmin"><img class="game-more-photo" loading="lazy" src="images/more/admin.svg?v=neon-restored-20261214" alt="">Διαχείριση άθλησης</button>':'')+'</div></section><div class="seemsfunny-credit" style="display:block;text-align:center;margin:14px 0 2px;padding:4px 0;color:inherit;opacity:.65;font-size:12px;line-height:1.4;letter-spacing:.025em">© '+Math.max(2026,new Date().getFullYear())+' <strong>seemsfunny</strong></div>'}
function gamePublicProfile(x){const person=db.publicMembers?.find(p=>p.name===x.name)||{name:x.name};return '<div class="game-public-profile">'+gameIdentity(x,person)+(person.activityTotal?'<div class="game-history-grid"><div><span>Συμμετοχές ομάδας</span><b>'+gfmt(person.activityCount)+'/'+gfmt(person.activityTotal)+'</b></div><div><span>Χλμ. ομάδας</span><b>'+gfmt(person.activityKm)+'</b></div></div>':'')+'<div class="game-summary">'+Object.entries(gameSports).map(([k,v])=>'<div><small>'+v[1]+'</small><b>'+gfmt(x.totals?.[k])+' '+v[2]+'</b></div>').join('')+'</div>'+'<section class="game-public-life">'+gameLife(x)+'</section><section class="game-public-gifts">'+gameGifts(x)+'</section></div>'}
function gamePreview(x,c){
 const mock={...x,appearance:{...x.appearance}},cosmetic=gameIsPersonal(c),gift=gameTab==='gift',owned=x.owned.includes(c.id),category=c.source_category;
 const isStyle=c.id==='gold'||c.id==='green',equipped=isStyle?x.style===c.id:x.appearance?.[category]===c.id;
 if(gameCosmeticCats.includes(category))mock.appearance[category]=c.id;else if(isStyle)mock.style=c.id;
 const person=db.publicMembers?.find(p=>p.name===memberName())||{name:memberName()};
 const options=cosmetic?x.catalog.filter(i=>gameIsPersonal(i)&&(isStyle?i.category===c.category:i.source_category===category)&&(gameTab!=='owned'||x.owned.includes(i.id))):[];
 const pos=options.findIndex(i=>i.id===c.id);
 const description={color:'Χρώμα ονόματος, τίτλου και μπάρας επιπέδου',frame:'Περίγραμμα φωτογραφίας και κάρτας προφίλ',background:'Ολόκληρο το φόντο της κάρτας',effect:'Κινούμενα διακοσμητικά εφέ στο φόντο',title:'Ειδικό σήμα τίτλου κάτω από το όνομα',trophy:'Τρόπαιο δίπλα στο όνομα'}[category]||'Χρωματικό θέμα προφίλ';
 const optionNav=options.length>1&&pos>=0?'<div class="game-preview-nav">'+gbtn('‹','preview','aria-label="Προηγούμενη επιλογή" data-item="'+safe(options[(pos+options.length-1)%options.length].id)+'"')+'<span>'+ (pos+1)+' / '+options.length+'</span>'+gbtn('›','preview','aria-label="Επόμενη επιλογή" data-item="'+safe(options[(pos+1)%options.length].id)+'"')+'</div>':'';
 const compare='<p class="game-preview-change">'+safe(description)+'</p><div class="game-preview-compare"><div><small>Τώρα</small>'+gameIdentity(x,person)+'</div><div class="game-preview-after"><small>Με τη νέα επιλογή</small>'+gameIdentity(mock,person)+'</div></div>'+optionNav+(equipped?'<p class="muted">Αυτή η επιλογή είναι ήδη ενεργή.</p>':'');
 const action=cosmetic&&!gift&&owned?(equipped?gbtn('✓ Ήδη ενεργό','preview','disabled'):gbtn('Εφαρμογή',isStyle?'style':'equip',isStyle?'data-style="'+safe(c.id)+'"':'data-item="'+safe(c.id)+'" data-category="'+safe(category)+'"')):gbtn(gift?'Αποστολή δώρου':owned?'Αποκτήθηκε':'Αγορά',gift?'gift':'buy','data-item="'+safe(c.id)+'" '+(x.coins<c.price||(gift?!gameRecipient:owned)?'disabled':''));
 return '<dialog class="game-preview-panel game-sheet game-preview-dialog" aria-label="Ζωντανή προεπισκόπηση"><div class="game-section-head"><h3>Ζωντανή προεπισκόπηση</h3>'+gbtn('✕','closePreview','aria-label="Κλείσιμο προεπισκόπησης"')+'</div><p class="game-preview-name">'+safe(c.name)+'</p>'+(cosmetic?compare:'<div class="game-preview-product">'+gamePicture(c)+'<strong>'+safe(c.name)+'</strong>'+gameAccessoryDescription(c)+'</div>'+(!gift?'<div class="game-preview-life"><small>Έτσι θα εμφανίζεται στην καθημερινότητά σου</small><div class="game-life-item"><strong>'+safe(c.category)+'</strong>'+gamePicture(c,false)+'<b>'+safe(c.name)+'</b></div></div>':''))+'<p class="muted">Προεπισκόπηση χωρίς χρέωση'+(!owned||gift?' · '+gfmt(c.price)+' 🪙':'')+'</p>'+action+'</dialog>'
}
function gameOpenPreviewDialog(){const dialog=app.querySelector?.('.game-preview-dialog');if(!dialog)return;if(typeof dialog.showModal==='function'&&!dialog.open){dialog.addEventListener('cancel',e=>{e.preventDefault();gamePreviewItem='';render()},{once:true});dialog.addEventListener('click',e=>{if(e.target===dialog){const rect=dialog.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom){gamePreviewItem='';render()}}});dialog.showModal()}else dialog.setAttribute('open','')}
function gameGroupForm(x){return '<label class="game-group-switch"><input type="checkbox" id="gameGroupMode" '+(gameGroupMode?'checked':'')+'> Ομαδική δραστηριότητα</label><div id="gameGroupPeople" '+(gameGroupMode?'':'hidden')+'><p class="muted">Επίλεξε τα μέλη που έκαναν την ίδια δραστηριότητα μαζί σου.</p><div class="game-people-list">'+x.members.filter(m=>m.id!==memberAccount.id).map(m=>'<label><input type="checkbox" name="participants" value="'+safe(m.id)+'"> '+safe(m.name)+'</label>').join('')+'</div></div><div id="gameRewardPreview" class="game-reward-preview">Υπολόγισε την ανταμοιβή σου</div>'}
function gameUpdateReward(){const f=app.querySelector('#gameActivityForm');if(!f||!gameData)return;const d=new FormData(f),n=1+(gameGroupMode?d.getAll('participants').length:0),mu=Number(gameData.multipliers?.find(m=>m.people===n)?.multiplier||1),rate=Number(gameData.rates.find(r=>r.sport===gameSport)?.rate||0),q=Math.max(0,Number(d.get('amount'))||0),el=f.querySelector('#gameRewardPreview');if(el)el.textContent=n+' άτομα · ×'+gfmt(mu)+' · '+gfmt(Math.floor(q*rate*mu))+' 🪙 ανά άτομο'}
function gameGroupInvites(x){return (x.groups||[]).filter(g=>g.status==='pending').map(g=>'<div class="game-plan"><strong>'+safe(g.organizer)+' · '+gameSports[g.sport][1]+'</strong><p>'+safe(g.day)+' · '+gfmt(g.amount)+' '+gameSports[g.sport][2]+'</p><small>'+g.confirmed+'/'+g.expected+' επιβεβαιώσεις</small>'+(g.my_status==='invited'?'<div class="game-grid">'+gbtn('✓ Συμμετείχα','confirm_group','data-target="'+safe(g.id)+'"')+gbtn('Δεν συμμετείχα','decline_group','data-target="'+safe(g.id)+'"')+'</div>':'<p class="muted">Αναμονή επιβεβαιώσεων ή έγκρισης Admin</p>')+'</div>').join('')}
function gameMemberOptions(x){return '<option value="">Επίλεξε μέλος</option>'+x.members.filter(m=>m.id!==memberAccount?.id).map(m=>'<option value="'+safe(m.id)+'" '+(gameRecipient===m.id?'selected':'')+'>'+safe(m.name)+'</option>').join('')}
function gamePlanMarkup(x){return '<h3>Προγραμματισμένες ομαδικές δραστηριότητες</h3>'+gbtn('＋ Νέα δραστηριότητα','planForm')+(gamePlanFormOpen?'<form id="gamePlanForm"><label>Άθλημα<select name="sport">'+Object.entries(gameSports).filter(([k])=>k!=='steps').map(([k,v])=>'<option value="'+k+'">'+v[1]+'</option>').join('')+'</select></label><label>Τίτλος<input name="title" maxlength="100" required></label><label>Σημείο συνάντησης<input name="place" maxlength="120" required></label><label>Ημερομηνία<input name="day" type="date" min="'+gday()+'" max="'+greekDay(90)+'" value="'+gday()+'" required></label><label>Ώρα<input name="time" type="time" required></label><label>Απόσταση (km), ή λεπτά στο γυμναστήριο<input name="amount" type="number" min="0.01" max="1000" step="0.01" required></label><label>Εκτιμώμενη διάρκεια (λεπτά)<input name="duration" type="number" min="1" max="1440" required></label><button class="btn" type="submit">Δημιουργία</button></form>':'')+((x.plans||[]).map(pl=>{const sport=gameSports[pl.sport],own=pl.creator===memberAccount.id,joined=pl.participants.some(m=>m.id===memberAccount.id),time=pl.start_time.slice(0,5),end=(Number(time.slice(0,2))*60+Number(time.slice(3))+Number(pl.duration)),finish=String(Math.floor(end%1440/60)).padStart(2,'0')+':'+String(end%60).padStart(2,'0')+(end>=1440?' (+1 ημέρα)':''),past=pl.day+'T'+time<=gday()+'T'+new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());return '<article class="game-plan"><strong>'+sport[0]+' '+safe(pl.title)+'</strong><p>'+safe(pl.day)+' · '+safe(time)+' → '+safe(finish)+'</p><p>'+safe(pl.place)+' · '+gfmt(pl.amount)+' '+sport[2]+' · '+gfmt(pl.duration)+' λεπτά</p>'+(pl.sport!=='gym'?'<small>Μέση ταχύτητα '+gfmt(pl.amount*60/pl.duration)+' km/h · Ρυθμός '+gfmt(pl.duration/pl.amount)+' λεπτά/km</small>':'')+'<p class="muted">Διοργανωτής: '+safe(pl.organizer)+'</p><p>👥 '+pl.participants.map(m=>safe(m.name)).join(', ')+'</p>'+(!past?gbtn(joined?'Αποχώρηση':'Συμμετοχή',joined?'leave_plan':'rsvp','data-target="'+safe(pl.id)+'"')+(own?gbtn('Ακύρωση','cancel_plan','data-target="'+safe(pl.id)+'"'):''):'<small>Η ώρα έναρξης έχει περάσει.</small>')+'</article>'}).join('')||'<p class="muted">Δεν υπάρχουν προγραμματισμένες δραστηριότητες.</p>')+'<p class="muted">Μετά την ολοκλήρωση, καταχώρισε την πραγματική δραστηριότητά σου για έγκριση ανταμοιβής.</p>'}
let gamePlanFormOpen=false;
function gameDirectoryRanking(x){const ranking=gameMemberRanking(x);return '<div class="game-form-pair">'+ranking.sel+'</div>'+ranking.rows.map((m,i)=>'<button type="button" class="directory-rank-row '+(i<3?'game-rank-'+(i+1):'')+'" data-game="directoryProfile" data-person="'+safe(m.name)+'" '+gameCosmeticStyle(m)+'><span class="directory-rank-number">'+(i===0?'🥇':i===1?'🥈':i===2?'🥉':i+1)+'</span>'+riderAvatar(db.publicMembers?.find(p=>p.name===m.name)||{name:m.name})+'<span class="directory-rank-name"><strong>'+safe(m.name)+'</strong><small>Επίπεδο '+gameLevel(m.xp).level+'</small></span><b>'+gfmt(ranking.val(m))+' '+(gameRankingSport==='xp'?'XP':gameSports[gameRankingSport][2])+'</b><span aria-hidden="true">›</span></button>').join('')}
function gameMemberRanking(x){const sel='<label>Κατάταξη<select id="gameRankingSport"><option value="xp" '+(gameRankingSport==='xp'?'selected':'')+'>Συνολικά XP</option>'+Object.entries(gameSports).map(([k,v])=>'<option value="'+k+'" '+(gameRankingSport===k?'selected':'')+'>'+v[1]+'</option>').join('')+'</select></label>'+(gameRankingSport==='xp'?'':'<label>Περίοδος<select id="gameRankingPeriod">'+[['day','Σήμερα'],['week','Εβδομάδα'],['month','Μήνας'],['year','Έτος'],['season','Σεζόν '+(x.gameSeason||1)],['all','Σύνολο']].map(([k,t])=>'<option value="'+k+'" '+(gameRankingPeriod===k?'selected':'')+'>'+t+'</option>').join('')+'</select></label>');const val=m=>gameRankingSport==='xp'?Number(m.xp):Number((gameRankingPeriod==='all'?m.totals:m.period_totals?.[gameRankingPeriod])?.[gameRankingSport]||0);return {sel,rows:[...x.members].sort((a,b)=>val(b)-val(a)||a.name.localeCompare(b.name,'el')),val}}
const gameCategoryPhotos={"Σπίτι": "home", "Αυτοκίνητο": "car", "Μηχανή": "motorbike", "Κατοικίδιο": "pet", "Κινητό": "phone", "Ρολόι": "watch", "Ποδήλατο": "bike", "Αξεσουάρ ποδηλάτου": "accessories", "Τεχνολογία": "tech", "Ταξίδια": "travel", "Εξοπλισμός": "equipment", "Εμφάνιση": "appearance", "Χρώματα": "colors", "Πλαίσια": "frames", "Φόντα": "backgrounds", "Εφέ": "effects", "Τίτλοι": "titles", "Παροχές": "amenities", "Τέχνη": "art", "Πολυτέλεια": "luxury", "Δώρα": "gifts", "Τρόπαια": "trophies", "Εποχιακά": "seasonal"};
function gameCategoryPhoto(cat,cls){const f=gameCategoryPhotos[cat];return f?'<img class="'+(cls||'game-category-photo')+'" loading="lazy" decoding="async" src="images/categories/'+f+'.svg?v=20261213-real-photos" alt="">':''}
function gameShopHero(x){const l=gameLevel(x.xp);return '<div class="game-shop-hero game-wallet-compact"><div class="game-hero-wallet"><span><small>Πορτοφόλι</small><strong>🪙 '+gfmt(x.coins)+'</strong></span><span class="game-hero-level">Επίπεδο '+l.level+'</span></div><div class="game-hero-xp"><span>'+gfmt(l.progress)+' / 1.000 XP</span><span>'+x.owned.length+' αποκτήματα</span></div><progress max="1000" value="'+l.progress+'" aria-label="Πρόοδος επιπέδου"></progress></div>'}
const gameShopLabels={life:'Η καθημερινότητα',profile:'Εξατομίκευση προφίλ'};
function gameIsPersonal(c){return gameCosmeticCats.includes(c.source_category)||c.category==='Εμφάνιση'}
function gameShopItems(x,group){return x.catalog.filter(c=>c.source_category!=='gift'&&(!group||(group==='profile'?gameIsPersonal(c):!gameIsPersonal(c))))}
function gameShopGroups(x){return '<div class="game-shop-groups">'+[['life','images/categories/home.svg','Ποδήλατα, αξεσουάρ, σπίτια, ταξίδια και αποκτήματα'],['profile','images/categories/colors.svg','Χρώματα, πλαίσια, φόντα, εφέ, τίτλοι και τρόπαια']].map(([key,icon,desc])=>'<button type="button" class="game-shop-group" data-game="shopGroup" data-group="'+key+'"><span class="game-shop-group-icon"><img class="game-shop-group-photo" loading="lazy" decoding="async" src="'+icon+'?v=neon-restored-20261214" alt=""></span><strong>'+gameShopLabels[key]+'</strong><small>'+desc+'</small><span class="game-shop-group-count">'+gameShopItems(x,key).length+' αντικείμενα ›</span></button>').join('')+'</div>'}
function gameShopCategories(x){const available=gameShopItems(x,gameStoreGroup),cats=[...new Set(available.map(c=>c.category))],priority=['Ποδήλατο','Αξεσουάρ ποδηλάτου','Εξοπλισμός','Σπίτι','Αυτοκίνητο','Μηχανή','Κατοικίδιο','Κινητό','Ρολόι','Τεχνολογία','Ταξίδια','Εμφάνιση','Χρώματα','Πλαίσια','Φόντα'];cats.sort((a,b)=>(priority.includes(a)?priority.indexOf(a):100)-(priority.includes(b)?priority.indexOf(b):100)||a.localeCompare(b,'el'));return '<div class="game-section-head"><h3>Κατηγορίες</h3><small>'+available.length+' αντικείμενα</small></div><div class="game-category-grid">'+cats.map(c=>{const all=available.filter(i=>i.category===c),n=all.filter(i=>x.owned.includes(i.id)).length;return '<button type="button" class="game-category '+(gameStoreFilter===c?'active':'')+'" data-game="category" data-category="'+safe(c)+'">'+gameCategoryPhoto(c)+'<strong>'+safe(c)+'</strong><small>'+n+'/'+all.length+' αποκτήματα</small><span class="game-category-track"><i style="width:'+(n/all.length*100)+'%"></i></span></button>'}).join('')+'</div>'}
function gameProductProgress(x,c){const remaining=Math.max(0,c.price-x.coins),rate=Number(x.rates.find(r=>r.sport==='bike')?.rate||0);if(x.owned.includes(c.id))return '<small class="game-product-owned">✓ Στη συλλογή σου</small>';return '<div class="game-product-progress"><progress max="'+c.price+'" value="'+Math.min(c.price,x.coins)+'" aria-label="Πρόοδος αγοράς"></progress><small>'+(remaining?(rate?'Ακόμη '+gfmt(Math.ceil(remaining/rate))+' km ποδηλασίας':'Λείπουν '+gfmt(remaining)+' 🪙'):'Έτοιμο για αγορά')+'</small></div>'}
function gameActivityPage(){const appearanceOnly=route==='activityAppearance',shopOnly=route==='activityGame',sportOnly=route==='sportGame';if(!memberAccount)return '<h1>Κατάστημα</h1><section class="card"><p>Συνδέσου στο προφίλ σου για να συμμετάσχεις στις δραστηριότητες και τις αγορές.</p><button class="btn" data-go="members">Σύνδεση ή εγγραφή</button><button class="btn secondary" data-go="memberDirectory">👥 Μέλη ομάδας</button></section>';if(appearanceOnly)gameTab='owned';if(shopOnly)gameTab='shop';if(sportOnly)gameTab='activity';const x=gameOwner===memberToken?gameData:null;const back='';const title=appearanceOnly?'Η εμφάνισή μου':({shop:'Κατάστημα',activity:'Άθληση',plans:'Ομαδικά',awards:'Επιτεύγματα',members:'Κατάταξη',gift:'Δώρα',chat:'Συνομιλία',private:'Μηνύματα'}[gameTab]||'Δραστηριότητες');const header=pageToolbar(gameTab==='shop'&&gameStoreGroup?(gameStoreFilter?safe(gameStoreFilter):gameShopLabels[gameStoreGroup]):title,appearanceOnly?'members':route==='communityGame'?'more':'','refresh',gameTab==='members'&&gameViewingMember?'closeMember':gameTab==='shop'&&gameStoreGroup?'shopBack':'');if(!x||x.status!=='approved')return header+'<section class="card game-card">'+(gameError?'<p class="alert">'+safe(gameError)+'</p>':'')+(x?.status==='pending'?'<h2>Αναμονή έγκρισης Admin</h2><p>Η αίτηση παραμένει ενεργή μέχρι την έγκριση.</p>':x?.status==='unregistered'?'<h2>Συμμετοχή στο παιχνίδι</h2><p>'+safe(memberName())+' · Αίτηση με τον υπάρχοντα λογαριασμό.</p>'+gbtn('Υποβολή αίτησης','join'):gameError?'<h2>Δεν φορτώθηκε το κατάστημα</h2>'+gbtn('↻ Ξανά δοκιμή','refresh'):'<h2>Σύνδεση με το κατάστημα</h2><p class="muted">'+(gameBusy?'Φορτώνουμε το πορτοφόλι και τα αποκτήματα…':'Πάτησε ανανέωση για να φορτώσεις τα στοιχεία σου.')+'</p>'+gbtn('↻ Ανανέωση','refresh'))+'</section>'+back;
 const tabs=[['shop','🛒 Κατάστημα'],['activity','🎯 Άθληση'],['plans','📅 Ομαδικά'],['awards','🏅 Επιτεύγματα'],['members','👥 Μέλη'],['gift','🎁 Δώρα'],['chat','💬 Chat'],['private','✉️ Μηνύματα']];
 const labels={pending:'Σε έγκριση',approved:'Εγκρίθηκε',rejected:'Απορρίφθηκε'};let content='';
 if(gameTab==='activity'){const rate=x.rates.find(r=>r.sport===gameSport);const sportButtons='<div class="game-grid">'+Object.entries(gameSports).map(([k,v])=>gbtn(v[0]+' '+v[1],'sport','data-sport="'+k+'" aria-pressed="'+(k===gameSport)+'"')).join('')+'</div>';const activityForm=gameSport==='steps'?'<section class="game-plan"><strong>Αυτόματος συγχρονισμός βημάτων</strong><p>Τα βήματα εισάγονται από το Health Connect και πιστώνονται αυτόματα στο προφίλ σου, χωρίς χειροκίνητη καταχώριση.</p><p class="muted">'+rate.rate+' νομίσματα ανά 1.000 βήματα · ημερήσιο όριο '+gfmt(rate.daily_cap*1000)+' βημάτων.</p><button type="button" class="btn secondary" data-go="members">Σύνδεση δεδομένων υγείας στο προφίλ</button></section>':'<form id="gameActivityForm"><div class="game-form-pair"><label>'+gameSports[gameSport][2]+'<input name="amount" type="number" step="'+(gameSport==='gym'?'1':'0.01')+'" min="'+(gameSport==='gym'?'1':'0.01')+'" max="'+rate.daily_cap+'" required></label><label>Ημερομηνία<input name="day" type="date" value="'+gday()+'" min="'+greekDay(-7)+'" max="'+gday()+'" required></label></div><p class="muted">'+rate.rate+' νομίσματα/'+gameSports[gameSport][2]+' · Όριο '+rate.daily_cap+' ανά ημέρα. Πίστωση μετά από έγκριση.</p>'+gameGroupForm(x)+'<button class="btn" type="submit">Καταχώριση δραστηριότητας</button></form>';content=gameGroupInvites(x)+sportButtons+activityForm+'<h3>Ιστορικό</h3>'+'<div class="game-history-grid">'+Object.entries(gameSports).map(([k,v])=>'<div><span>'+v[0]+' '+v[1]+'</span><b>'+gfmt(x.totals[k])+' '+v[2]+'</b></div>').join('')+'</div>'+x.activities.map(a=>'<div class="game-row"><span>'+safe(a.day)+' · '+gameSports[a.sport][0]+' '+gfmt(a.amount)+' '+gameSports[a.sport][2]+'<small>'+labels[a.status]+'</small></span><b>+'+a.reward+' 🪙</b></div>').join('')}
 else if(gameTab==='plans'){content=gamePlanMarkup(x)}
 else if(gameTab==='shop'||gameTab==='gift'){const gift=gameTab==='gift',items=(gift?x.catalog.filter(c=>gameStoreFilter==='Αξεσουάρ ποδηλάτου'?c.source_category==='bike_accessory':c.source_category==='gift'):gameShopItems(x,gameStoreGroup)).filter(c=>gift||!gameStoreFilter||c.category===gameStoreFilter),shown=items.slice(0,gameStorePage*24);
 const recipients=gift?x.members.filter(m=>m.id!==memberAccount.id):[];if(gift&&!recipients.some(m=>m.id===gameRecipient))gameRecipient='';const giftForm=gift?'<h3>Παραλήπτης</h3><div class="game-gift-recipients">'+(recipients.length?recipients.map(m=>'<button type="button" class="game-gift-person" data-game="giftMember" data-target="'+safe(m.id)+'" aria-pressed="'+(gameRecipient===m.id)+'">'+riderAvatar(db.publicMembers?.find(p=>p.name===m.name)||{name:m.name})+'<span>'+safe(m.name)+'</span><span class="gift-person-check" aria-hidden="true">'+(gameRecipient===m.id?'✓':'›')+'</span></button>').join(''):'<p class="muted">Δεν υπάρχουν άλλα εγκεκριμένα μέλη ακόμη.</p>')+'</div><div class="game-gift-settings"><label>Εμφάνιση δώρου<select id="gameGiftVisibility"><option value="private" '+(!gameGiftVisible?'selected':'')+'>🔒 Κρυφό — μόνο ο παραλήπτης</option><option value="public" '+(gameGiftVisible?'selected':'')+'>👁 Φανερό — εμφανίζεται στο προφίλ</option></select></label></div>':'';
 const renderProduct=c=>{const owned=x.owned.includes(c.id),disabled=(!gift&&owned)||x.coins<c.price||(gift&&!gameRecipient);return '<article class="game-item '+(c.price>=10000?'game-premium-item':'')+'">'+gamePicture(c,false)+'<strong>'+safe(c.name)+'</strong>'+gameAccessoryDescription(c)+'<b>🪙 '+gfmt(c.price)+'</b>'+(!gift?gameProductProgress(x,c):'')+'<div class="game-product-actions">'+(!gift&&gameIsPersonal(c)?gbtn('Ζωντανή προεπισκόπηση','preview','data-item="'+safe(c.id)+'"'):'')+gbtn(gift?'Δώρο':owned?'Αποκτήθηκε':'Αγορά',gift?'gift':'buy','data-item="'+safe(c.id)+'" '+(disabled?'disabled':''))+'</div></article>'};
 content=giftForm+(gift?'<div class="game-grid game-gift-categories">'+gbtn('🎁 Δώρα','category','data-category="Δώρα" aria-pressed="'+(gameStoreFilter!=='Αξεσουάρ ποδηλάτου')+'"')+gbtn('🚲 Αξεσουάρ ποδηλάτου','category','data-category="Αξεσουάρ ποδηλάτου" aria-pressed="'+(gameStoreFilter==='Αξεσουάρ ποδηλάτου')+'"')+'</div>':'')+(!gift&&!gameStoreGroup?gameShopGroups(x):!gift&&!gameStoreFilter?gameShopCategories(x):'<div class="game-section-head game-category-header"><small>'+items.length+' προϊόντα</small></div>'+(gameStoreFilter==='Αξεσουάρ ποδηλάτου'?gameAccessorySections(shown,renderProduct):'<div class="game-grid game-products">'+shown.map(renderProduct).join('')+'</div>')+(items.length>shown.length?gbtn('Περισσότερα ('+shown.length+'/'+items.length+')','moreItems'):''));
 }
 else if(gameTab==='owned'){content=gameIdentity(x,db.publicMembers?.find(p=>p.name===memberName())||{name:memberName()})+'<h3>Η εμφάνισή μου</h3><div class="game-grid">'+['blue','gold','green'].map((k,i)=>gbtn(['🔵 Μπλε','✨ Χρυσό','🌿 Πράσινο'][i]+(x.style===k?' ✓':''),'style','data-style="'+k+'" '+(k!=='blue'&&!x.owned.includes(k)?'disabled':''))).join('')+'</div><h3>Τα αποκτήματά μου</h3><div class="game-grid">'+x.catalog.filter(c=>x.owned.includes(c.id)).map(c=>'<article class="game-item">'+gamePicture(c)+'<strong>'+safe(c.name)+'</strong><small>'+safe(c.category)+'</small>'+(gameCosmeticCats.includes(c.source_category)?gbtn('Ζωντανή προεπισκόπηση','preview','data-item="'+safe(c.id)+'"')+gbtn(x.appearance?.[c.source_category]===c.id?'Αφαίρεση':'Εφαρμογή',x.appearance?.[c.source_category]===c.id?'unequip':'equip','data-item="'+safe(c.id)+'" data-category="'+safe(c.source_category)+'"'):'')+'</article>').join('')+'</div>'+(!x.owned.length?'<p class="muted">Δεν έχεις αποκτήματα ακόμη.</p>':'')}
 else if(gameTab==='awards'){const milestones=[['🚴','Ποδηλασία','km',x.totals.bike,[100,500,1000,5000]],['🏃','Τρέξιμο','km',x.totals.run,[25,100,250,1000]],['🚶','Περπάτημα','km',x.totals.walk,[50,200,500,1000]],['🏋️','Γυμναστήριο','ώρες',Number(x.totals.gym||0)/60,[10,50,100,250]],['images/awards/level.svg','Επίπεδο','',gameLevel(x.xp).level,[5,10,25,50]],['images/awards/items.svg','Αποκτήματα','',x.owned.length,[5,15,30,50]]];content='<div class="game-grid game-awards-grid">'+milestones.map(([icon,name,unit,value,goals])=>{const v=Number(value)||0,done=goals.filter(g=>v>=g).length,next=goals[done]||goals[goals.length-1];return '<article class="game-item game-award"><span class="game-award-icon">'+icon+'</span><strong>'+name+'</strong><b>'+gfmt(Math.min(v,next))+' / '+gfmt(next)+' '+unit+'</b><progress max="'+next+'" value="'+Math.min(v,next)+'"></progress><small>'+(['Χάλκινο','Ασημένιο','Χρυσό','Πλατινένιο'][Math.min(done,3)])+' · '+done+'/4 βαθμίδες</small></article>'}).join('')+'</div>'}
 else if(gameTab==='members'){const ranking=gameMemberRanking(x),view=x.members.find(m=>m.id===gameViewingMember);content=view?gamePublicProfile(view):ranking.sel+ranking.rows.map((m,i)=>'<div class="game-row game-member-row '+(i<3?'game-rank-'+(i+1):'')+'" '+gameCosmeticStyle(m)+'>'+riderAvatar(db.publicMembers?.find(p=>p.name===m.name)||{name:m.name})+'<span><strong>'+(i+1)+'. '+safe(m.name)+'</strong><small>Επίπεδο '+gameLevel(m.xp).level+' · '+gfmt(m.coins)+' 🪙</small><small>'+Object.entries(gameSports).map(([k,v])=>v[0]+' '+gfmt(m.totals[k])).join(' · ')+'</small><small>'+m.owned.map(id=>x.catalog.find(c=>c.id===id)?.icon||'').join(' ')+'</small>'+gameCosmeticTitle(m)+'</span><b>'+gfmt(ranking.val(m))+' '+(gameRankingSport==='xp'?'XP':gameSports[gameRankingSport][2])+'</b>'+gbtn('Προφίλ','viewMember','data-target="'+safe(m.id)+'"')+'</div>').join('')}
 else {const priv=gameTab==='private',people=x.members.filter(m=>m.id!==memberAccount.id);if(priv&&!people.some(m=>m.id===gameRecipient))gameRecipient='';const messages=x.messages.filter(m=>priv?(gameRecipient&&(m.sender===gameRecipient||m.recipient===gameRecipient)&&m.recipient!==null):m.recipient===null);content=(priv?'<div class="game-chat-members">'+people.map(m=>'<button type="button" class="game-chat-person" data-game="chatMember" data-target="'+safe(m.id)+'" aria-pressed="'+(gameRecipient===m.id)+'">'+riderAvatar(db.publicMembers?.find(p=>p.name===m.name)||{name:m.name})+'<span>'+safe(m.name)+'</span></button>').join('')+'</div>':'')+(priv&&!gameRecipient?'<p class="muted game-chat-empty">'+(people.length?'Επίλεξε μέλος για συνομιλία.':'Δεν υπάρχουν άλλα εγκεκριμένα μέλη ακόμη.')+'</p>':'<div class="game-messages game-chat-thread">'+(messages.length?messages.map(m=>'<div class="game-chat-line '+(m.sender===memberAccount.id?'own':'other')+'">'+(m.sender!==memberAccount.id?riderAvatar(db.publicMembers?.find(p=>p.name===m.name)||{name:m.name}):'')+'<div class="game-bubble"><small>'+safe(m.name)+'</small><span>'+safe(m.body)+'</span></div></div>').join(''):'<p class="muted">'+(priv&&!gameRecipient?'Επίλεξε μέλος για συνομιλία.':'Δεν υπάρχουν ακόμη μηνύματα.')+'</p>')+'</div><form id="gameMessageForm" class="game-composer"><input name="body" aria-label="Μήνυμα" placeholder="Γράψε μήνυμα…" maxlength="500" required '+(priv&&!gameRecipient?'disabled':'')+'><button type="submit" class="btn" aria-label="Αποστολή" '+(priv&&!gameRecipient?'disabled':'')+'>➤</button></form>')}

 return header+'<section class="card game-card game-style-'+safe(x.style)+'" '+gameCosmeticStyle(x)+'>'+(appearanceOnly?'':shopOnly?gameShopHero(x):sportOnly?gameSummary(x):'')+((shopOnly||appearanceOnly)&&gamePreviewItem&&x.catalog.find(c=>c.id===gamePreviewItem&&gameIsPersonal(c))?gamePreview(x,x.catalog.find(c=>c.id===gamePreviewItem)):'')+(gameError?'<p class="alert">'+safe(gameError)+'</p>':'')+content+'</section>'+back}
function normalizeMemberSearch(value){return String(value??'').trim().normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('el').replace(/ς/g,'σ');}
function gameEnhanceSelects(){
 if(typeof document.createElement!=='function')return;
 app.querySelectorAll('.game-card select').forEach(sel=>{
  if(sel.dataset.customPicker)return;sel.dataset.customPicker='1';sel.hidden=true;
  const btn=document.createElement('button');btn.type='button';btn.className='game-select-trigger';btn.textContent=sel.selectedOptions[0]?.textContent||'Επιλογή';btn.setAttribute('aria-haspopup','dialog');sel.after(btn);
  sel.addEventListener('change',()=>btn.textContent=sel.selectedOptions[0]?.textContent||'Επιλογή');
  btn.addEventListener('click',()=>{const dialog=document.createElement('dialog');dialog.className='game-picker-dialog';dialog.setAttribute('aria-label','Επιλογή');const head=document.createElement('div');head.className='game-picker-head';const title=document.createElement('strong');title.textContent=sel.closest('label')?.childNodes[0]?.textContent?.trim()||'Επιλογή';const close=document.createElement('button');close.type='button';close.textContent='✕';close.setAttribute('aria-label','Κλείσιμο');head.append(title,close);const search=document.createElement('input');search.type='search';search.placeholder='Αναζήτηση…';search.setAttribute('aria-label','Αναζήτηση επιλογών');const list=document.createElement('div');list.className='game-picker-list';function draw(){list.replaceChildren();const q=normalizeMemberSearch(search.value);for(const opt of sel.options){if(opt.disabled||!normalizeMemberSearch(opt.textContent).includes(q))continue;const row=document.createElement('button');row.type='button';row.className='game-picker-row';row.textContent=opt.textContent+(opt.selected?' ✓':'');row.setAttribute('aria-pressed',String(opt.selected));row.onclick=()=>{sel.value=opt.value;dialog.close();sel.dispatchEvent(new Event('change',{bubbles:true}));};list.append(row)}}search.addEventListener('input',draw);close.onclick=()=>dialog.close();dialog.addEventListener('close',()=>{dialog.remove();if(btn.isConnected)btn.focus({preventScroll:true})},{once:true});dialog.append(head,search,list);document.body.append(dialog);draw();dialog.showModal();close.focus({preventScroll:true});});
 });
}
function gameAdminEconomy(x){const mult=x.multipliers||[],products=x.catalog||[],chosen=products.find(c=>c.id===gameAdminProduct)||products[0];return '<details class="game-rate-form"><summary>Πολλαπλασιαστές (1–50 μέλη)</summary><form class="game-economy-form" data-action="set_multiplier"><label>Συμμετέχοντες<select id="gameAdminPeople" name="people">'+mult.map(m=>'<option value="'+m.people+'" '+(m.people===gameAdminMultiplier?'selected':'')+'>'+m.people+' άτομα · ×'+gfmt(m.multiplier)+'</option>').join('')+'</select></label><label>Πολλαπλασιαστής<input name="multiplier" type="number" step="0.01" min="1" max="50" value="'+(mult.find(m=>m.people===gameAdminMultiplier)?.multiplier||1)+'" required></label><button class="btn" type="submit">Αποθήκευση</button></form></details><details class="game-rate-form"><summary>Τιμές καταστήματος</summary><form class="game-economy-form" data-action="set_price"><label>Αντικείμενο<select id="gameAdminProduct" name="item">'+products.map(c=>'<option value="'+safe(c.id)+'" '+(chosen?.id===c.id?'selected':'')+'>'+safe(c.name)+' · '+gfmt(c.price)+' 🪙</option>').join('')+'</select></label><label>Τιμή<input name="price" type="number" min="1" max="1000000" value="'+(chosen?.price||1)+'" required></label><button type="submit" class="btn">Αποθήκευση</button></form></details>'}

let gameAdminTab="requests";
async function gameEconomyRequest(action,fields){
 const at=adminToken;if(!admin||!at)throw Error("Απαιτείται Admin");
 const r=await fetch(gameUrl,{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",signal:AbortSignal.timeout(20000),body:JSON.stringify({action,...fields,adminToken:at})});
 const x=await r.json();if(!r.ok||!x?.ok)throw Error(x?.error||"Η ενέργεια απέτυχε.");if(at!==adminToken||!admin)throw Error("Η σύνδεση άλλαξε.");return x;
}
function gameEconomyWizard(){
 if(!admin||gameBusy||document.getElementById("gameEconomyWizard"))return;
 const d=document.createElement("dialog");d.id="gameEconomyWizard";d.setAttribute("aria-label","Οδηγός οικονομίας");d.style.cssText="position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(94vw,420px);max-height:88dvh;overflow:auto;background:#102b48;color:#e5efff;border:1px solid #4779ab;border-radius:16px;padding:14px";
 const make=(tag,t)=>{const x=document.createElement(tag);if(t!=null)x.textContent=t;return x},button=(t,fn)=>{const b=make("button",t);b.type="button";b.className="btn";b.onclick=fn;return b};
 const content=make("div"),error=make("p");error.setAttribute("role","status");let plan=null,working=false;
 const rewards=economyChoices([.5,.75,1,1.25,1.5,2,3].map(v=>[v,"×"+gfmt(v)]),1,"Πολλαπλασιαστής ανταμοιβών",4),pace=economyChoices([[1,"Ίδια εξέλιξη"],[1.25,"Σταδιακή"],[1.5,"Μακροχρόνια"],[2,"Δύσκολη"],[3,"Πολύ μακροχρόνια"]],1,"Ρυθμός απόκτησης αντικειμένων",2);
 const label=(t,f,hint)=>{const l=make("div");const help=make("small",hint);help.className="economy-wizard-hint";l.append(make("strong",t),f,help);return l};
 function setBusy(v){working=v;rewards.disabled=pace.disabled=preview.disabled=v;apply.disabled=v||!plan}
 function close(){if(!working){d.close();d.remove()}}
 function invalidate(){plan=null;content.replaceChildren();apply.disabled=true;error.textContent=""}
 function row(title,value){const r=make("div");r.style.cssText="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #31577e";r.append(make("span",title),make("strong",String(value)));content.append(r)}
 const preview=button("2 · Προεπισκόπηση",async()=>{if(working)return;invalidate();setBusy(true);try{const x=await gameEconomyRequest("economy_plan",{reward:Number(rewards.value),pace:Number(pace.value)});plan=x;content.append(make("h3","Νέες ανταμοιβές και τιμές"));for(const r of x.rates||[])row(gameSports[r.sport]?.[1]||r.sport,gfmt(r.old_rate)+" → "+gfmt(r.new_rate)+" 🪙 / "+(gameSports[r.sport]?.[2]||"μονάδα"));row("Αντικείμενα και δώρα",x.item_count);row("Σύνολο τιμών",gfmt(x.old_total)+" → "+gfmt(x.new_total));row("Διάμεση εβδομαδιαία ανταμοιβή",x.sample_members?gfmt(x.median_weekly_earned)+" 🪙":"Χωρίς δείγμα");for(const item of x.samples||[])row(item.name,gfmt(item.old_price)+" → "+gfmt(item.new_price));content.append(make("small","Τα υπάρχοντα υπόλοιπα, αντικείμενα, καταγραφές και ημερήσια όρια άσκησης παραμένουν ίδια. Οι αλλαγές αφορούν νέες ανταμοιβές και αγορές."))}catch(e){error.textContent=e.message}finally{setBusy(false)}});
 const apply=button("3 · Εφαρμογή πλάνου",async()=>{if(working||!plan)return;if(!await appConfirm("Να εφαρμοστούν όλες οι νέες ανταμοιβές και τιμές;"))return;setBusy(true);try{await gameEconomyRequest("economy_apply",{reward:plan.reward,pace:plan.pace,expected:plan.fingerprint});working=false;close();toast("Το πλάνο οικονομίας αποθηκεύτηκε.");await gameCall("admin_state",{},true)}catch(e){error.textContent=e.message;setBusy(false)}});
 apply.disabled=true;rewards.onchange=pace.onchange=invalidate;
 const actions=make("div");actions.className="economy-wizard-actions";actions.append(apply,button("Κλείσιμο",close));preview.style.width="100%";d.append(make("h2","Οδηγός οικονομίας"),make("small","1 · Αλλαγή σε σχέση με τις τρέχουσες τιμές"),label("Πολλαπλασιαστής ανταμοιβών",rewards,"Αλλάζει τις ανταμοιβές και αναλογικά τις τιμές."),label("Ρυθμός απόκτησης αντικειμένων",pace,"Μεγαλύτερη δυσκολία = υψηλότερες τιμές."),preview,content,error,actions);
 d.addEventListener("cancel",e=>{e.preventDefault();close()});d.addEventListener("close",()=>d.remove(),{once:true});document.body.append(d);d.showModal();
}

function gameSeasonWizard(){
 if(!admin||gameBusy||document.getElementById("gameSeasonWizard"))return;
 const d=document.createElement("dialog");d.id="gameSeasonWizard";d.setAttribute("aria-label","Διαχείριση σεζόν");d.style.cssText="position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(94vw,420px);max-height:88dvh;overflow:auto;background:#102b48;color:#e5efff;border:1px solid #4779ab;border-radius:16px;padding:14px";
 const make=(tag,t)=>{const x=document.createElement(tag);if(t!=null)x.textContent=t;return x},button=(t,fn)=>{const b=make("button",t);b.type="button";b.className="btn";b.onclick=fn;return b};
 const body=make("div"),error=make("p");let model=null,working=true;
 function close(){if(!working){d.close();d.remove()}}
 const start=button("Έναρξη επόμενης σεζόν",async()=>{if(working||!model||model.pending_old)return;if(!await appConfirm("Να κλείσει η Σεζόν "+model.current.season_no+"; Η νέα κατάταξη ξεκινά από σήμερα. Τα νομίσματα και τα αποκτήματα διατηρούνται."))return;working=true;start.disabled=true;try{await gameEconomyRequest("season_start",{expected:model.current.season_no});working=false;close();toast("Η νέα σεζόν ξεκίνησε.");await gameCall("admin_state",{},true)}catch(e){error.textContent=e.message;working=false;start.disabled=false}});start.disabled=true;
 d.append(make("h2","Διαχείριση σεζόν"),body,make("small","Η νέα κατάταξη ανά άθλημα υπολογίζεται από τη σημερινή ημερομηνία. Το συνολικό ιστορικό, τα XP, τα νομίσματα και τα αποκτήματα διατηρούνται."),error,start,button("Κλείσιμο",close));
 d.addEventListener("cancel",e=>{e.preventDefault();close()});d.addEventListener("close",()=>d.remove(),{once:true});document.body.append(d);d.showModal();
 gameEconomyRequest("season_state",{}).then(x=>{model=x;body.append(make("h3","Ενεργή σεζόν "+x.current.season_no),make("p","Έναρξη: "+x.current.started_on.split("-").reverse().join("/")));if(x.pending_old)body.append(make("p","Πρώτα ολοκλήρωσε "+x.pending_old+" παλαιότερες εκκρεμότητες."));for(const archive of x.archives||[]){const group=make("details");group.append(make("summary","Σεζόν "+archive.season_no+" · "+archive.started_on+" – "+archive.ended_on));for(const member of archive.standings||[]){const values=Object.entries(member.totals||{}).map(([k,v])=>gfmt(v)+" "+(gameSports[k]?.[2]||"")+" "+(gameSports[k]?.[1]||k)).join(" · ");group.append(make("p",member.name+" · "+(values||"—")))}body.append(group)}start.disabled=!!x.pending_old}).catch(e=>{error.textContent=e.message}).finally(()=>{working=false});
}
function gameAdminPage(){
 if(!admin)return auth();const x=gameAdminData;
 const header=pageToolbar("Διαχείριση άθλησης","settings","adminRefresh"),menu='<div class="game-more-grid">'+[["requests","✅","Αιτήματα"],["economy","🪙","Οικονομία"],["season","🏆","Σεζόν"],["manual","⚙️","Αναλυτικές ρυθμίσεις"]].map(([key,i,t])=>'<button class="game-more-tile" data-game="adminTab" data-view="'+key+'" aria-pressed="'+(gameAdminTab===key)+'"><span>'+i+'</span>'+t+'</button>').join("")+'</div>';
 if(!x)return header+'<section class="card game-card">'+menu+(gameAdminError?'<p class="alert">'+safe(gameAdminError)+'</p>':'<p>Φόρτωση…</p>')+'</section>';
 let panel="";
 if(gameAdminTab==="requests"){
 panel='<h2>Αιτήσεις μελών</h2>'+(x.pendingMembers.map(m=>'<div class="game-row"><span>'+safe(m.name)+'</span>'+gbtn("Έγκριση","approve_member",'data-target="'+safe(m.id)+'"')+'</div>').join("")||'<p class="muted">Καμία εκκρεμής αίτηση.</p>')+
 '<h2>Δραστηριότητες σε αναμονή</h2>'+(x.pendingActivities.map(a=>'<div class="game-row"><span>'+safe(a.name)+'<small>'+safe(a.day)+' · '+gameSports[a.sport][1]+' '+gfmt(a.amount)+' · '+a.reward+' 🪙</small></span><div>'+gbtn("✓","approve_activity",'data-target="'+safe(a.id)+'"')+gbtn("✗","reject_activity",'data-target="'+safe(a.id)+'"')+'</div></div>').join("")||'<p class="muted">Καμία εκκρεμότητα.</p>')+
 '<h2>Ομαδικές δραστηριότητες</h2>'+((x.pendingGroups||[]).map(g=>'<div class="game-row"><span>'+safe(g.name)+'<small>'+gameSports[g.sport][1]+' '+gfmt(g.amount)+' · '+g.people+' επιβεβαιωμένοι · '+g.waiting+' σε αναμονή</small></span><div>'+gbtn("✓","approve_group",'data-target="'+safe(g.id)+'" '+(g.waiting?'disabled':''))+gbtn("✗","reject_group",'data-target="'+safe(g.id)+'"')+'</div></div>').join("")||'<p class="muted">Καμία εκκρεμότητα.</p>');
 }else if(gameAdminTab==="economy"){
 panel='<h2>Οικονομία</h2><p class="muted">Συνδέει τις ανταμοιβές με τις τιμές του καταστήματος.</p>'+gbtn("Οδηγός οικονομίας","economyWizard");
 }else if(gameAdminTab==="season"){
 panel='<h2>Σεζόν</h2><p class="muted">Νέα κατάταξη ανά άθλημα, χωρίς απώλεια ιστορικού.</p>'+gbtn("Διαχείριση σεζόν","seasonWizard");
 }else{
 panel='<h2>Ανταμοιβές και όρια</h2><div class="game-admin-rates">'+x.rates.map(r=>'<form class="game-rate-form game-sport-rate" data-sport="'+r.sport+'"><strong>'+gameSports[r.sport][0]+' '+gameSports[r.sport][1]+'</strong><div class="game-form-pair"><label>Νομίσματα / '+gameSports[r.sport][2]+'<input type="number" name="rate" min="1" max="1000" value="'+r.rate+'" required></label><label>Ημερήσιο όριο<input type="number" name="cap" min="1" max="1000" value="'+r.daily_cap+'" required></label></div><button class="btn secondary" type="submit">Αποθήκευση</button></form>').join("")+'</div>'+gameAdminEconomy(x);
 }
 return header+'<section class="card game-card">'+menu+(gameAdminError?'<p class="alert">'+safe(gameAdminError)+'</p>':'')+panel+'</section>';
}
async function handleGameClick(b){const d=b.dataset,act=d.game;if(act==='adminTab'){if(admin&&['requests','economy','season','manual'].includes(d.view)){gameAdminTab=d.view;render()}return}if(act==='economyWizard'){gameEconomyWizard();return}if(act==='seasonWizard'){gameSeasonWizard();return}if(act==='directoryTab'){if(!['members','ranking'].includes(d.view))return;directoryView=d.view;directorySelectedName='';render();return}if(act==='directoryProfile'){directorySelectedName=d.person;render();document.querySelector('.shell')?.scrollTo?.(0,0);return}if(act==='directoryBack'){directorySelectedName='';render();document.querySelector('.shell')?.scrollTo?.(0,0);return}
 if(act==='shopGroup'||act==='shopBack'){if(act==='shopGroup'){if(!gameShopLabels[d.group])return;gameStoreGroup=d.group;gameStoreFilter=''}else if(gameStoreFilter)gameStoreFilter='';else gameStoreGroup='';gamePreviewItem='';gameStorePage=1;render();document.querySelector('.shell')?.scrollTo?.(0,0);return}
 if(act==='preview'){if(!['activityGame','activityAppearance'].includes(route)||!gameData?.catalog.some(c=>c.id===d.item&&gameIsPersonal(c)))return;gamePreviewItem=d.item;render();return}
 if(act==='closePreview'){const last=gamePreviewItem;gamePreviewItem='';render();app.querySelectorAll?.('[data-game="preview"]').forEach(el=>{if(el.dataset.item===last)el.focus?.({preventScroll:true})});return}
 if(gameBusy)return;
 if(act==='chatMember'||act==='giftMember'){if(!gameData?.members.some(m=>m.id===d.target&&m.id!==memberAccount?.id))return;gameRecipient=d.target;gamePreviewItem='';render();return}if(act==='viewMember'){gameViewingMember=d.target;render();return}if(act==='closeMember'){gameViewingMember='';render();return}if(['confirm_group','decline_group'].includes(act)){await gameCall(act,{target:d.target});return}if(act==='category'){gamePreviewItem='';gameStoreFilter=d.category||'';gameStorePage=1;render();document.querySelector('.shell')?.scrollTo?.(0,0);return}if(act==='open'){gameTab=d.gameTab;if(['gift','private'].includes(gameTab))gameRecipient='';gamePreviewItem='';gameStoreGroup='';gameStoreFilter='';gameStorePage=1;gameViewingMember='';navigate(gameTab==='owned'?'activityAppearance':gameTab==='shop'?'activityGame':gameTab==='activity'?'sportGame':'communityGame');return}
 if(act==='tab'){gameTab=d.gameTab;gameStoreFilter='';gameStorePage=1;render();return}
 if(act==='sport'){gameSport=d.sport;render();return}
 if(act==='refresh'){await gameCall('state');return}
 if(act==='adminRefresh'){await gameCall('admin_state',{},true);return}
 if(act==='join'){await gameCall('join');return}
 if(act==='style'){gamePreviewItem='';await gameCall('style',{style:d.style});return}if(act==='equip'||act==='unequip'){gamePreviewItem='';await gameCall(act,{item:d.item,category:d.category});return}if(act==='moreItems'){gameStorePage++;render();return}if(act==='planForm'){gamePlanFormOpen=!gamePlanFormOpen;render();return}if(['rsvp','leave_plan','cancel_plan'].includes(act)){if(act==='cancel_plan'&&!await appConfirm('Να ακυρωθεί η δραστηριότητα;'))return;await gameCall(act,{target:d.target});return}
 if(['approve_member','approve_activity','reject_activity','approve_group','reject_group'].includes(act)){await gameCall(act,{target:d.target},true);return}
 if(['buy','gift'].includes(act)){const item=gameData?.catalog.find(c=>c.id===d.item);if(!item)return;if(act==='gift'&&!gameRecipient){toast('Επίλεξε παραλήπτη.');return}if(!await appConfirm(item.name+' · '+gfmt(item.price)+' νομίσματα. Επιβεβαίωση;'))return;await gameCall(act,{item:item.id,target:gameRecipient,visible:gameGiftVisible,requestId:crypto.randomUUID(),expectedPrice:Number(item.price)})}
}
app.addEventListener('input',e=>{if(e.target.closest?.('#gameActivityForm'))gameUpdateReward()});
app.addEventListener('change',e=>{if(e.target.id==='gameAdminPeople'){gameAdminMultiplier=Number(e.target.value);const f=e.target.closest('form');f.elements.multiplier.value=gameAdminData.multipliers.find(m=>m.people===gameAdminMultiplier)?.multiplier||1;return}if(e.target.id==='gameAdminProduct'){gameAdminProduct=e.target.value;const f=e.target.closest('form');f.elements.price.value=gameAdminData.catalog.find(c=>c.id===gameAdminProduct)?.price||1;return}if(e.target.id==='gameGroupMode'){gameGroupMode=e.target.checked;const panel=app.querySelector('#gameGroupPeople');if(panel)panel.hidden=!gameGroupMode;gameUpdateReward();return}if(e.target.name==='participants'){gameUpdateReward();return}if(e.target.id==='gameGiftVisibility'){gameGiftVisible=e.target.value==='public';return}if(e.target.id==='gameRecipient'){gameRecipient=e.target.value;render()}if(e.target.id==='gameStoreFilter'){gameStoreFilter=e.target.value;gameStorePage=1;render()}if(e.target.id==='gameRankingSport'){gameRankingSport=e.target.value;render()}if(e.target.id==='gameRankingPeriod'){gameRankingPeriod=e.target.value;render()}});
async function handleGameSubmit(e){const f=e.target;e.preventDefault();if(gameBusy)return;const v=Object.fromEntries(new FormData(f));const b=f.querySelector('button');if(b)b.disabled=true;try{if(f.id==='gameActivityForm'){const participants=gameGroupMode?new FormData(f).getAll('participants'):[];if(gameGroupMode&&!participants.length){toast('Επίλεξε τουλάχιστον ένα άλλο μέλος.');return}await gameCall(participants.length?'group_activity':'activity',{sport:gameSport,amount:Number(v.amount),day:v.day,participants,requestId:crypto.randomUUID()})}else if(f.id==='gamePlanForm'){gamePlanFormOpen=false;await gameCall('plan',{...v,amount:Number(v.amount),duration:Number(v.duration),requestId:crypto.randomUUID()})}else if(f.id==='gameMessageForm'){if(gameTab==='private'&&!gameRecipient){toast('Επίλεξε μέλος.');return}await gameCall('message',{body:v.body,target:gameTab==='private'?gameRecipient:''})}else if(f.dataset.action==='set_multiplier')await gameCall('set_multiplier',{people:Number(v.people),multiplier:Number(v.multiplier)},true);else if(f.dataset.action==='set_price')await gameCall('set_price',{item:v.item,price:Number(v.price)},true);else await gameCall('set_rate',{sport:f.dataset.sport,rate:Number(v.rate),cap:Number(v.cap)},true)}finally{if(b)b.disabled=false}}

start();
if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js').catch(()=>{});
// Re-publish v42: retain all existing features and completed-ride editor.

function appConfirm(message){return appDialog(message)}
function appDialog(message,opt={}){
 return new Promise(resolve=>{
  if(document.querySelector("dialog[data-app-dialog]")){resolve(opt.input?null:false);return}
  const previous=document.activeElement,d=document.createElement("dialog");d.dataset.appDialog="1";
  d.setAttribute("aria-label",opt.title||"Επιβεβαίωση");
  d.style.cssText="position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(92vw,380px);max-height:85dvh;overflow:auto;padding:16px;border:1px solid #4779ab;border-radius:16px;background:#102b48;color:#e5efff;box-shadow:0 12px 50px #0009;font:14px/1.45 system-ui";
  const h=document.createElement("h2"),p=document.createElement("p"),row=document.createElement("div");h.textContent=opt.title||"Επιβεβαίωση";h.style.cssText="font-size:17px;margin:0 0 8px;color:#fff";p.textContent=String(message);p.style.cssText="margin:0 0 12px;color:#d4e5f5;overflow-wrap:anywhere";row.style.cssText="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px";
  let input=null,done=false;if(opt.input){input=document.createElement("input");input.type=opt.password?"password":"text";input.value=opt.value||"";input.setAttribute("aria-label",opt.title||"Κείμενο");input.autocomplete=opt.password?"new-password":"off";input.style.cssText="box-sizing:border-box;width:100%;padding:10px;border:1px solid #4779ab;border-radius:8px;background:#173958;color:white;font:inherit"}
  function finish(v){if(done)return;done=true;d.close();d.remove();if(previous?.isConnected)previous.focus({preventScroll:true});resolve(v)}
  for(const [label,primary] of [["Ακύρωση",false],[opt.ok||"Επιβεβαίωση",true]]){const b=document.createElement("button");b.type="button";b.textContent=label;b.style.cssText="min-height:42px;width:100%;padding:8px;border:1px solid #4779ab;border-radius:9px;color:white;font:inherit;cursor:pointer;background:"+(primary?"#2874bf":"#244765");b.onclick=()=>finish(primary?(opt.input?input.value:true):(opt.input?null:false));row.append(b)}
  d.append(h,p);if(input)d.append(input);d.append(row);document.body.append(d);d.addEventListener("cancel",e=>{e.preventDefault();finish(opt.input?null:false)});d.addEventListener("close",()=>finish(opt.input?null:false),{once:true});
  if(input)input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();finish(input.value)}});
  try{d.showModal();(input||row.firstChild).focus()}catch{d.remove();resolve(opt.input?null:false)}
 });
}

function economyChoices(options,initial,label,columns=3){
 const group=document.createElement("div");group.className="economy-choices";group.setAttribute("role","group");group.setAttribute("aria-label",label);group.style.gridTemplateColumns="repeat("+columns+",minmax(0,1fr))";
 let value=String(initial),disabled=false;
 function sync(){for(const b of group.children){b.setAttribute("aria-pressed",String(b.dataset.value===value));b.disabled=disabled}}
 function add(v,t){v=String(v);if([...group.children].some(b=>b.dataset.value===v))return;const b=document.createElement("button");b.type="button";b.className="economy-choice";b.dataset.value=v;b.textContent=t;b.onclick=()=>{if(disabled||value===v)return;value=v;sync();group.onchange?.()};group.append(b);sync()}
 Object.defineProperties(group,{value:{get:()=>value,set:v=>{value=String(v);sync()}},disabled:{get:()=>disabled,set:v=>{disabled=!!v;sync()}}});
 group.addChoice=add;for(const [v,t] of options)add(v,t);return group;
}
