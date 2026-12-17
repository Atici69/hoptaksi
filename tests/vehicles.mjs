import { admin, mkDriver, post, get, JPEG, check, summary } from './lib.mjs';

const A = await admin();
const D = await mkDriver(A, Math.floor(Date.now() % 90000), false);
function vehicle(plate) {
  return {
    plate, brand: 'Toyota', model: 'Corolla', color: 'Beyaz', year: 2024, class: 'standart',
    documents: [{ kind: 'ruhsat', name: 'ruhsat.jpg', mime: 'image/jpeg', data: JPEG }]
  };
}
const first = await post('/api/driver/vehicles', vehicle('34 TV 1201'), D.H);
check('sürücü ruhsat yükleyerek yeni araç başvurusu oluşturur', first.ok && first.approval_status === 'pending', JSON.stringify(first));
const firstList = await get('/api/driver/vehicles', D.H);
check('araç listesi belge ve inceleme durumunu döndürür', firstList.ok && firstList.vehicles.some(v => v.id === first.id && v.approval_status === 'pending') &&
  firstList.documents.some(x => x.vehicle_id === first.id && x.kind === 'ruhsat'));
const noVehicle = await get('/api/driver/me', D.H);
check('onay bekleyen araç aktif araç olarak kullanılamaz', noVehicle.ok && !noVehicle.vehicle);
const pendingActivate = await post('/api/driver/vehicles/activate', { id: first.id }, D.H);
check('onay bekleyen araç seçilemez', pendingActivate.status === 409);

const approved = await post('/api/admin/vehicle/review', { vehicle_id: first.id, status: 'approved' }, A);
check('yönetici aracı ayrı ayrı onaylayabilir', approved.ok && approved.approval_status === 'approved');
const meApproved = await get('/api/driver/me', D.H);
check('ilk onaylı araç sürücünün aktif aracı olur', meApproved.ok && meApproved.vehicle && meApproved.vehicle.plate === '34 TV 1201');

const second = await post('/api/driver/vehicles', vehicle('34 TV 1202'), D.H);
check('aynı sürücü ikinci aracı ekleyebilir', second.ok && second.approval_status === 'pending', JSON.stringify(second));
const secondApproved = await post('/api/admin/vehicle/review', { vehicle_id: second.id, status: 'approved' }, A);
check('ikinci araç da bağımsız onaylanır', secondApproved.ok);
const activateSecond = await post('/api/driver/vehicles/activate', { id: second.id }, D.H);
check('sürücü onaylı araçları arasında seçim yapabilir', activateSecond.ok);
const meSecond = await get('/api/driver/me', D.H);
check('seçilen ikinci araç aktif görünür', meSecond.ok && meSecond.vehicle && meSecond.vehicle.plate === '34 TV 1202');

const third = await post('/api/driver/vehicles', vehicle('34 TV 1203'), D.H);
check('sürücü üçüncü aracı da kaydedebilir', third.ok);
const fourth = await post('/api/driver/vehicles', vehicle('34 TV 1204'), D.H);
check('üç araç sınırı uygulanır', fourth.status === 409);

const rejected = await post('/api/admin/vehicle/review', { vehicle_id: third.id, status: 'rejected', note: 'Eksik belge: taksi ruhsatı okunaklı değil.' }, A);
check('yönetici araç için eksik belge notu verebilir', rejected.ok && rejected.approval_status === 'rejected');
const afterReject = await get('/api/driver/vehicles', D.H);
const rejectedVehicle = afterReject.vehicles.find(v => v.id === third.id);
check('sürücü ret/eksik belge geri bildirimini görür', !!rejectedVehicle && rejectedVehicle.approval_status === 'rejected' &&
  rejectedVehicle.review_note.includes('Eksik belge'));

const bypass = await post('/api/driver/profile', { plate: '34 ZZ 9999' }, D.H);
check('profil ekranından belge incelemesini atlayarak plaka değiştirilemez', bypass.status === 409);

if (summary()) process.exit(1);
