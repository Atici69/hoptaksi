import { DatabaseSync } from 'node:sqlite';
import { get, post, check, summary, admin } from './lib.mjs';

const now = Date.now();
function syntheticId(seed) {
  const d = String(seed).replace(/\\D/g, '').padStart(9, '2').slice(-9).split('').map(Number);
  if (!d[0]) d[0] = 2;
  const c10 = ((d[0]+d[2]+d[4]+d[6]+d[8])*7-(d[1]+d[3]+d[5]+d[7])+100)%10;
  const ten = [...d,c10];
  return [...ten,ten.reduce((a,b)=>a+b,0)%10].join('');
}
const id1 = syntheticId(now);
const id2 = syntheticId(now + 731);
const masked = id => '*********' + id.slice(-2);
const email = 'identity-' + now + '@test.invalid';
const password = 'test-password-123';
const reg = await post('/api/p/register',{name:'Identity Test',email,password,kvkk:true,terms:true,noticeVersion:'2026-12-09-v1'});
const headers = {'x-passenger-token':reg.token};
check('register',reg.ok && !!reg.token);
const saved = await post('/api/p/profile',{identity_number:id1},headers);
check('save encrypted identity',saved.ok && saved.passenger.identity_saved);
check('profile response is masked',saved.passenger.identity===masked(id1) && !JSON.stringify(saved).includes(id1));
const me = await get('/api/p/me',headers);
check('me response is masked',me.ok && me.passenger.identity===masked(id1) && !JSON.stringify(me).includes(id1));
const invalid = id1.slice(0,-1) + String((Number(id1.slice(-1))+1)%10);
const bad = await post('/api/p/profile',{identity_number:invalid},headers);
check('invalid check digit rejected',bad.status===400 && !bad.ok);
const changed = await post('/api/p/profile',{identity_number:id2},headers);
check('identity can be changed',changed.ok && changed.passenger.identity===masked(id2));
const A = await admin();
const detail = await get('/api/admin/passenger?id='+reg.passenger.id,A);
check('admin API never returns full or encrypted identity',detail.ok && !('identity_enc' in detail.passenger) && !JSON.stringify(detail).includes(id2));
check('admin view remains masked',detail.passenger.identity_mask===masked(id2));
if(process.env.DB_PATH){
 const db=new DatabaseSync(process.env.DB_PATH);
 const row=db.prepare('SELECT identity_enc,identity_iv,identity_mask FROM passengers WHERE id=?').get(reg.passenger.id);
 check('database stores ciphertext, not plaintext',!!row && !!row.identity_enc && !row.identity_enc.includes(id2));
 db.close();
}
const removed=await post('/api/p/profile',{identity_number:''},headers);
check('identity can be removed',removed.ok && !removed.passenger.identity_saved && !removed.passenger.identity);
const del=await post('/api/p/account/delete',{password,confirm:true},headers);
check('account deletion succeeds',del.ok);
const after=await get('/api/admin/passenger?id='+reg.passenger.id,A);
check('account deletion clears identity',after.ok && after.passenger.identity_mask==='' && after.passenger.identity_saved_at===null);
if(process.env.DB_PATH){
 const db=new DatabaseSync(process.env.DB_PATH);
 const row=db.prepare('SELECT identity_enc,identity_iv,identity_mask,identity_saved_at FROM passengers WHERE id=?').get(reg.passenger.id);
 check('identity ciphertext erased',!!row && row.identity_enc==='' && row.identity_iv==='' && row.identity_mask==='' && row.identity_saved_at===null);
 db.close();
}
process.exit(summary()?1:0);
