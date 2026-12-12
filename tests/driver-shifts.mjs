// Gerçek D1/SQLite adaptörü üzerinde sürücü selfie ve vardiya API akışı.
import { get, post, check, summary, admin, JPEG } from './lib.mjs';
// Selfie sırasında araç durmuş olmalı: duran telefonun konum özeti
const STILL=()=>{const t=Date.now();return {first:{lat:41.0,lon:28.6,acc:12,t:t-5000},last:{lat:41.00003,lon:28.60002,acc:10,t},max_speed:0.2,n:4};};

const A=await admin();
const stamp=Date.now();
const plate='34 SX '+String(stamp).slice(-4);
const makeDriver=async (label,email,phone)=>{
  const d=await post('/api/admin/drivers',{name:label,email,phone,password:'sifre1234'},A);
  check(label+' hesabı oluşturulur',!!d.id,JSON.stringify(d));
  const v=await post('/api/admin/vehicle',{driver_id:d.id,plate,brand:'Fiat',model:'Egea',class:'standart'},A);
  check(label+' aynı plakaya atanır',v.ok,JSON.stringify(v));
  const p=await post('/api/admin/driver/photo',{id:d.id,data:'data:image/jpeg;base64,'+JPEG},A);
  check(label+' profil fotoğrafı kaydedilir',p.ok,JSON.stringify(p));
  const l=await post('/api/driver/login',{email,password:'sifre1234'});
  check(label+' giriş yapar',!!l.token,JSON.stringify(l));
  return {id:d.id,token:l.token,H:{'x-driver-token':l.token}};
};
const submitAndApprove=async (driver)=>{
  const sent=await post('/api/driver/identity/selfie',{data:JPEG,mime:'image/jpeg',motion:STILL()},driver.H);
  check('canlı selfie gönderilir',sent.ok&&sent.status==='pending',JSON.stringify(sent));
  const pending=await get('/api/admin/driver/identity-checks',A);
  const row=(pending.checks||[]).find(x=>x.id===sent.check_id);
  check('selfie yönetici inceleme kuyruğuna düşer',!!row,JSON.stringify(pending));
  const detail=await get('/api/admin/driver/identity-check?id='+sent.check_id,A);
  check('yönetici şifreli selfieyi açabilir',detail.ok&&detail.selfie==='data:image/jpeg;base64,'+JPEG,JSON.stringify({ok:detail.ok}));
  const reviewed=await post('/api/admin/driver/identity-review',{id:sent.check_id,status:'approved',note:'Profil fotoğrafıyla eşleşti'},A);
  check('yönetici kimliği onaylar',reviewed.ok,JSON.stringify(reviewed));
  return sent.check_id;
};

console.log('— Kimlik kontrolü');
const first=await makeDriver('Vardiya Bir','vardiya1'+stamp+'@test.com','05321110001');
check('selfie olmadan vardiya açılamaz',(await post('/api/driver/shift/start',{},first.H)).status===409);
check('JPEG olmayan selfie reddedilir',(await post('/api/driver/identity/selfie',{data:'A'.repeat(80),mime:'image/jpeg'},first.H)).status===400);
const firstCheck=await submitAndApprove(first);
check('onaylanan selfie ile ilk vardiya açılır',(await post('/api/driver/shift/start',{},first.H)).ok);
const repeated=await post('/api/driver/shift/start',{},first.H);
check('aynı açık vardiya ikinci kez çoğaltılmaz',repeated.ok&&repeated.already===true,JSON.stringify(repeated));
check('vardiya kapatılır',(await post('/api/driver/shift/end',{reason:'driver'},first.H)).ok);
const afterEnd=await get('/api/driver/identity/status',first.H);
check('vardiya kapandıktan sonra dinlenme kilidi ve kalan süre sürücü durumunda bildirilir',
  Number(afterEnd.rest_remaining_ms)>0&&Number(afterEnd.rest_minutes)===480,JSON.stringify(afterEnd));
const restBlocked=await post('/api/driver/shift/start',{},first.H);
check('aynı 7 günlük selfie onayıyla tekrar vardiya açılır; yalnız dinlenme kuralı engeller',
  restBlocked.status===409 && /dinlenme/i.test(restBlocked.error||''),JSON.stringify(restBlocked));

console.log('— Dinlenme ve vardiya devri');
const cfg=await post('/api/admin/driver-shift-config',{max_minutes:60,warn_minutes:30,rest_minutes:0},A);
check('yönetici vardiya ve dinlenme ayarını değiştirebilir',cfg.ok,JSON.stringify(cfg));
const reused=await post('/api/driver/shift/start',{},first.H);
check('aynı 7 günlük selfie onayıyla tekrar vardiya açılır',reused.ok,JSON.stringify(reused));
check('yeniden açılan vardiya kapatılır',(await post('/api/driver/shift/end',{reason:'driver'},first.H)).ok);

const second=await makeDriver('Vardiya İki','vardiya2'+stamp+'@test.com','05321110002');
await submitAndApprove(second);
const busy=await post('/api/driver/shift/start',{},second.H);
check('aynı plakada ikinci sürücü ilk sürücü vardiyası kapanmadan başlayamaz',busy.status===409,JSON.stringify(busy));
check('ilk sürücü vardiyayı kapatır',(await post('/api/driver/shift/end',{reason:'handover'},first.H)).ok);
check('ikinci sürücü devir sonrası vardiyayı açar',(await post('/api/driver/shift/start',{},second.H)).ok);
check('ikinci sürücü vardiyayı kapatır',(await post('/api/driver/shift/end',{reason:'driver'},second.H)).ok);
const history=await get('/api/admin/driver-shifts',A);
check('yönetici vardiya geçmişini ve ayarları görür',(history.shifts||[]).length>=3&&history.config.maxMinutes===60,JSON.stringify({n:history.shifts?.length,cfg:history.config}));
check('selfie kontrol geçmişi yönetici oturumu olmadan açılamaz',(await get('/api/admin/driver/identity-checks')).status===401);

process.exit(summary()?1:0);
