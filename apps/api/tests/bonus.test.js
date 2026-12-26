import 'dotenv/config';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { configureTestDatabase } from '../support/db-setup.js';
import { mealPeriod } from '../src/commerce/meal-suggestions.js';
configureTestDatabase();
const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/db/client.js');
const { loadConfig } = await import('../src/config/env.js');
const { ensureCatalogueSeeded } = await import('../support/catalogue.js');
let time, app;
const route='/api/commerce/groups';
const post=(path,auth,body)=>request(app).post(path).set('Authorization','Bearer '+auth).send(body);
async function user(overrides={}) {
 const res=await request(app).post('/api/eval/token').send({diet:'veg',city:'Bengaluru',allergens:['peanut'],budget:1000,...overrides});
 assert.equal(res.status,200,JSON.stringify(res.body));return res.body.token;
}
async function create(auth,max_total=1500,restaurant_id='R001'){
 const res=await post(route,auth,{restaurant_id,max_total});
 assert.equal(res.status,200,JSON.stringify(res.body));return res.body;
}
const cart=auth=>request(app).get('/api/commerce/cart').set('Authorization','Bearer '+auth);
const orders=auth=>request(app).get('/api/commerce/orders').set('Authorization','Bearer '+auth);
const edit=(auth,g,dish_id,quantity)=>post(route+'/item',auth,{token:g.token,version:g.version,dish_id,quantity});
before(async()=>{await ensureCatalogueSeeded(prisma)});
beforeEach(async()=>{await prisma.user.deleteMany();time=new Date('2026-12-25T04:00:00Z');app=createApp({db:prisma,config:loadConfig(),now:()=>time});});
after(async()=>{await prisma.user.deleteMany();await prisma.$disconnect();});

test('shared group link is authenticated, scoped, hashed, budget/diet/allergy checked; owner alone imports', async()=>{
 const host=await user(), friend=await user({allergens:['tree_nut']}), outsider=await user({city:'Pune'});
 let g=await create(host,1000);
 const token=g.token;
 assert.equal(g.owner,true);assert.equal(g.items.length,0);assert.equal(g.menu.some(x=>x.id==='D0001'),true);
 const row=await prisma.groupOrder.findFirst();assert.notEqual(row.tokenHash,token);assert.equal(row.tokenHash.length,64);
 assert.equal((await request(app).post(route+'/view').send({token})).status,401);
 assert.equal((await post(route+'/view',friend,{token:'x'.repeat(43)})).status,404);
 assert.equal((await post(route+'/view',outsider,{token})).status,409);
 const v=await post(route+'/view',friend,{token});assert.equal(v.status,200);assert.equal(v.body.owner,false);
 assert.equal(JSON.stringify(v.body).includes('address'),false);assert.equal(JSON.stringify(v.body).includes('ownerId'),false);
 assert.equal((await edit(friend,g,'D0002',1)).status,409);
 assert.equal((await edit(friend,g,'D0010',1)).status,409);
 assert.equal((await edit(friend,g,'D0003',1)).status,409);
 const f=await edit(friend,g,'D0001',1);assert.equal(f.status,200,JSON.stringify(f.body));g={...f.body,token};
 assert.equal((await edit(host,{...g,version:0},'D0001',1)).status,409);
 assert.equal((await edit(host,g,'D0001',3)).status,409);
 const h=await edit(host,g,'D0001',1);assert.equal(h.status,200,JSON.stringify(h.body));g={...h.body,token};
 assert.equal(g.total,686);assert.equal(g.items.length,2);assert.equal(g.items.filter(i=>i.mine).length,1);
 assert.equal((await cart(host)).body.items.length,0);assert.equal((await cart(friend)).body.items.length,0);
 assert.equal((await post(route+'/import',friend,{token,version:g.version})).status,403);
 const hostLine=g.items.find(i=>i.mine);
 assert.equal((await post(route+'/item',friend,{token,version:g.version,remove_id:hostLine.id})).status,403);
 const imported=await post(route+'/import',host,{token,version:g.version});
 assert.equal(imported.status,200,JSON.stringify(imported.body));assert.equal((await cart(host)).body.items[0].quantity,2);
 assert.equal((await cart(host)).body.total,686);assert.equal((await cart(host)).body.constraints.max_total,1000);
 assert.equal((await cart(friend)).body.items.length,0);assert.equal((await orders(host)).body.orders.length,0);
 assert.equal((await post(route+'/import',host,{token,version:g.version})).status,410);
 const preview=await post('/api/commerce/orders/preview',host,{});assert.equal(preview.status,200);
 assert.equal((await orders(host)).body.orders.length,0);
});

test('group import rolls back atomically if normal cart has a tighter budget; owner may close and link expires',async()=>{
 const host=await user(),friend=await user();
 let g=await create(host,1000);const token=g.token;
 const f=await edit(friend,g,'D0001',2);assert.equal(f.status,200);g={...f.body,token};
 const add=await post('/api/commerce/cart/items',host,{dish_id:'D0001',quantity:1,max_total:400});
 assert.equal(add.status,200,JSON.stringify(add.body));const old=(await cart(host)).body;
 assert.equal((await post(route+'/import',host,{token,version:g.version})).status,409);
 const afterCart=(await cart(host)).body;assert.equal(afterCart.version,old.version);assert.equal(afterCart.total,old.total);
 assert.equal((await post(route+'/view',host,{token})).status,200);
 assert.equal((await post(route+'/close',friend,{token})).status,403);
 assert.equal((await post(route+'/close',host,{token})).status,200);
 assert.equal((await post(route+'/view',friend,{token})).status,410);
 const expiring=await create(host);
 time=new Date(time.getTime()+2*60*60*1000);
 assert.equal((await post(route+'/view',host,{token:expiring.token})).status,410);
});

test('group additions combine participant restrictions and revalidate at transfer',async()=>{
 const host=await user(),friend=await user({allergens:[]});
 let g=await create(host,1500);const token=g.token;
 // D0003 is vegetarian but contains tree nuts and gluten.
 const first=await edit(friend,g,'D0003',1);assert.equal(first.status,200,JSON.stringify(first.body));g={...first.body,token};
 const res=await request(app).patch('/api/profile').set('Authorization','Bearer '+friend).send({allergens:['tree_nut']});
 assert.equal(res.status,200,JSON.stringify(res.body));
 assert.equal((await post(route+'/import',host,{token,version:g.version})).status,409);
 assert.equal((await cart(host)).body.items.length,0);
 const ownerView=await post(route+'/view',host,{token});assert.equal(ownerView.body.can_import,false);
 const remove=await post(route+'/item',host,{token,version:g.version,remove_id:ownerView.body.items[0].id});assert.equal(remove.status,200,JSON.stringify(remove.body));
 assert.equal(remove.body.items.length,0);
});

test('time of day suggestions are grounded, nonmutating and profile safe in Indian time',async()=>{
 const host=await user({budget:400,allergens:['peanut']});
 assert.equal(mealPeriod(new Date('2026-12-25T00:00:00Z')).period,'breakfast');
 assert.equal(mealPeriod(new Date('2026-12-25T07:00:00Z')).period,'lunch');
 assert.equal(mealPeriod(new Date('2026-12-25T12:00:00Z')).period,'snack');
 assert.equal(mealPeriod(new Date('2026-12-25T15:00:00Z')).period,'dinner');
 const periods=[['04:00','breakfast'],['07:00','lunch'],['12:00','snack'],['15:00','dinner']];
 for(const [hour,period] of periods){
  time=new Date('2026-12-25T'+hour+':00Z');
  const result=await request(app).get('/api/commerce/suggestions').set('Authorization','Bearer '+host);
  assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.period,period);
  assert.ok(result.body.dishes.length>0 && result.body.dishes.length<=4);
  for(const d of result.body.dishes){assert.equal(d.veg_type,'veg');assert.ok(d.price<=400);assert.equal(d.allergens.includes('peanut'),false);assert.ok(d.eta_minutes>0);}
 }
 assert.equal((await cart(host)).body.items.length,0);
});