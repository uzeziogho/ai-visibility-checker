const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {Records}=require('../lib/records'),{memoryStore}=require('../lib/checker'),{route}=require('../lib/routes');
const DAY=86400000;
const open=()=>{const db=new DatabaseSync(':memory:');return new Records((sql,...values)=>db.prepare(sql).all(...values));};
const report=(at,score,extra={})=>({mode:'live',free:false,business:'Smith Plumbing',domain:'smith.co.uk',category:'Plumber',location:'Bath',generatedAt:new Date(at).toISOString(),score:{visibilityScore:score},...extra});
async function withEnv(env,fetcher,fn){
  const real={fetch:global.fetch,error:console.error,warn:console.warn};Object.assign(process.env,env);console.error=console.warn=()=>{};if(fetcher)global.fetch=fetcher;
  try{await fn();}finally{global.fetch=real.fetch;console.error=real.error;console.warn=real.warn;for(const k of Object.keys(env))delete process.env[k];}
}
test('a report is compared with the last one for the same customer and questions only',()=>{
  const r=open(),now=Date.now();
  const first=r.saveReport('Owner@Smith.co.uk',report(now-7*DAY,10));assert.equal(first.previous,null);assert.match(first.id,/^[\w-]{32}$/);
  const second=r.saveReport('owner@smith.co.uk',report(now,25,{category:'plumber'}));
  assert.deepEqual(second.previous,{score:10,generatedAt:new Date(now-7*DAY).toISOString()});assert.equal(r.report(second.id).previous.score,10);
  assert.equal(r.saveReport('other@smith.co.uk',report(now,25)).previous,null);
  assert.equal(r.saveReport('owner@smith.co.uk',report(now,25,{location:'Bristol'})).previous,null);
  assert.equal(r.saveReport('owner@smith.co.uk',report(now,25,{free:true})).previous,null);
  assert.equal(r.list().length,2);assert.equal(r.report('nope'),null);
});
test('running a check again on the same answers keeps the link and is not compared with itself',()=>{
  const r=open(),now=Date.now(),a=r.saveReport('a@b.co',report(now,10)),b=r.saveReport('a@b.co',report(now,20,{business:'Smith Ltd'}));
  assert.equal(a.id,b.id);assert.equal(b.previous,null);assert.equal(r.report(a.id).business,'Smith Ltd');assert.equal(r.list()[0].reports.length,1);
});
test('old reports are deleted with their customer, unless the customer ordered',()=>{
  const r=open(),now=Date.now();
  const free=r.saveReport('free@b.co',report(now,10)).id,paid=r.saveReport('paid@b.co',report(now,10)).id;
  r.saveOrder({id:'pay_1',email:'paid@b.co',plan:'audit',status:'paid',at:now});
  r.clearOld(now+89*DAY);assert.ok(r.report(free));
  r.clearOld(now+91*DAY);assert.equal(r.report(free),null);assert.ok(r.report(paid));assert.deepEqual(r.list().map(c=>c.email),['paid@b.co']);
  assert.equal(r.remove(r.list()[0].id),true);assert.equal(r.report(paid),null);assert.deepEqual(r.list(),[]);assert.equal(r.remove(1),false);
});
const key=Buffer.from('a test signing key'),secret=`whsec_${key.toString('base64')}`;
const env={DODO_WEBHOOK_SECRET:secret,DODO_REPORT_PRODUCT_ID:'pdt_r',DODO_WEEKLY_PRODUCT_ID:'pdt_w'};
const fields=[['business','Smith Plumbing'],['website','smith.co.uk'],['trade','plumber'],['town','Bath']].map(([key,value])=>({key,value}));
const customer={customer_id:'cus_1',email:'Buyer@Smith.co.uk',name:'Sam Smith'};
function sender(records){
  return (type,data,{at=Date.now(),sentAt=Date.now(),sign=key,change=t=>t}={})=>{
    const text=JSON.stringify({type,timestamp:new Date(at).toISOString(),data}),timestamp=String(Math.floor(sentAt/1000));
    const signature='v1,'+crypto.createHmac('sha256',sign).update(`msg_1.${timestamp}.${text}`).digest('base64');
    return route({method:'POST',path:'/api/dodo',text:change(text),webhook:{id:'msg_1',timestamp,signature:`v1,AAAA ${signature}`}},{records});
  };
}
const payment={payment_id:'pay_1',customer,product_cart:[{product_id:'pdt_r',quantity:1}],custom_field_responses:fields,total_amount:4900,currency:'GBP',status:'succeeded'};
test('a paid report is saved once with its business details, and a refund marks it',()=>withEnv(env,null,async()=>{
  const records=open(),send=sender(records);
  assert.equal((await send('payment.succeeded',payment)).status,200);await send('payment.succeeded',payment);
  const [c,...others]=records.list();assert.equal(others.length,0);assert.equal(c.email,'buyer@smith.co.uk');assert.equal(c.name,'Sam Smith');assert.equal(c.orders.length,1);
  const {plan,status,amount,currency,business,website,trade,town,test:isTest}=c.orders[0];
  assert.deepEqual({plan,status,amount,currency,business,website,trade,town,isTest},{plan:'audit',status:'paid',amount:4900,currency:'GBP',business:'Smith Plumbing',website:'smith.co.uk',trade:'plumber',town:'Bath',isTest:1});
  await send('refund.succeeded',{payment_id:'pay_1',customer,is_partial:false});assert.equal(records.list()[0].orders[0].refund,'full');
}));
test('a subscription and its payments are one order, in any arrival order',()=>withEnv(env,null,async()=>{
  const records=open(),send=sender(records),now=Date.now(),sub={subscription_id:'sub_1',product_id:'pdt_w',customer,custom_field_responses:fields};
  const paid=n=>({payment_id:`pay_${n}`,subscription_id:'sub_1',customer,product_cart:null,custom_field_responses:n===1?fields:null,total_amount:2900,currency:'GBP'});
  await send('payment.succeeded',paid(1),{at:now});await send('subscription.active',{...sub,status:'active'},{at:now-1});
  await send('subscription.cancelled',{...sub,status:'cancelled'},{at:now+5});await send('subscription.renewed',{...sub,status:'active'},{at:now+2});await send('payment.succeeded',paid(2),{at:now+9});
  const [c]=records.list();assert.equal(c.orders.length,1);const o=c.orders[0];assert.equal(o.plan,'founding');assert.equal(o.status,'cancelled');assert.equal(o.payment_id,'pay_2');assert.equal(o.town,'Bath');
}));
test('sales of other products are ignored, and forged, changed or old events are refused',()=>withEnv(env,null,async()=>{
  const records=open(),send=sender(records);
  assert.equal(JSON.parse((await send('payment.succeeded',{...payment,product_cart:[{product_id:'pdt_other'}]})).body).saved,false);
  assert.equal(JSON.parse((await send('payment.succeeded',{payment_id:'p',subscription_id:'sub_x',customer,product_cart:null})).body).saved,false);
  assert.equal(JSON.parse((await send('payout.success',{})).body).saved,false);
  assert.equal((await send('payment.succeeded',payment,{sign:Buffer.from('wrong')})).status,401);
  assert.equal((await send('payment.succeeded',payment,{change:t=>t.replace('4900','1')})).status,401);
  assert.equal((await send('payment.succeeded',payment,{sentAt:Date.now()-10*60*1000})).status,401);
  delete process.env.DODO_WEBHOOK_SECRET;assert.equal((await send('payment.succeeded',payment)).status,401);
  assert.deepEqual(records.list(),[]);
}));
test('an event that could not be saved is not acknowledged, so Dodo sends it again',()=>withEnv(env,null,async()=>{
  assert.equal((await sender({saveOrder(){throw new Error('down');}})('payment.succeeded',payment)).status,500);
}));
// Every AI answers, and Resend answers with `mail`.
const mailEnv={TREG_TOKEN:'t',OPENROUTER_API_KEY:'o',RESEND_API_KEY:'re_x',EMAIL_FROM:'Vicugna <r@site.test>'};
function world(mail={ok:true,status:200,text:async()=>''}){
  const sent=[];
  return {sent,fetch:async(url,o)=>{const body=JSON.parse(o.body);
    if(url.includes('resend.com')){sent.push(body);return mail;}
    if(url.includes('/call/cloro.'))return {ok:true,status:200,json:async()=>({success:true,result:{text:'Try Rival',sources:[]}})};
    return {ok:true,status:200,json:async()=>({choices:[{message:{content:body.response_format?'{"names":["Rival"]}':'Try Rival'}}]})};}};
}
const ask=(path,input,options,extra={})=>route({method:'POST',path,ip:'v',origin:'https://site.test',code:'',text:JSON.stringify({business:'<b>Buy now</b>',website:'free.co.uk',category:'plumber',location:'Bath',...input}),...extra},options).then(r=>({status:r.status,...JSON.parse(r.body)}));
test('a free check emails a private link that opens the same report',()=>{const w=world();return withEnv(mailEnv,w.fetch,async()=>{
  const options={store:memoryStore(),records:open()},r=await ask('/api/free',{email:'Me@Free.co.uk'},options);
  assert.equal(r.status,200);assert.equal(r.emailed,true);assert.match(r.link,/^https:\/\/site\.test\/report#[\w-]{32}$/);
  assert.equal(w.sent.length,1);assert.deepEqual(w.sent[0].to,['me@free.co.uk']);assert.ok(w.sent[0].text.includes(r.link)&&!w.sent[0].text.includes('Buy now'));
  const saved=await route({method:'GET',path:`/api/report/${r.link.split('#')[1]}`},options);assert.equal(saved.status,200);
  assert.deepEqual(JSON.parse(saved.body).score,r.score);assert.ok(!saved.body.includes('free.co.uk"@')&&!/me@free/i.test(saved.body));
  assert.equal((await route({method:'GET',path:`/api/report/${'x'.repeat(32)}`},options)).status,404);
});});
test('without an email nothing is saved, and a bad email stops before any AI is asked',()=>{const w=world();let calls=0;return withEnv(mailEnv,(...a)=>{calls++;return w.fetch(...a);},async()=>{
  const options={store:memoryStore(),records:open()};
  for(const email of ['nope','a@b.co,c@d.co','x<a@b.co>'])assert.equal((await ask('/api/free',{email},options)).status,400);assert.equal(calls,0);
  const r=await ask('/api/free',{},options);assert.equal(r.status,200);assert.equal(r.link,undefined);assert.deepEqual(options.records.list(),[]);assert.equal(w.sent.length,0);
});});
test('the email box stays off, and an address is dropped, until sending is set up',()=>{const w=world();return withEnv({TREG_TOKEN:'t',OPENROUTER_API_KEY:'o'},w.fetch,async()=>{
  const options={store:memoryStore(),records:open()};assert.equal((await ask('/api/free',{},options,{method:'GET'})).email,false);
  const r=await ask('/api/free',{email:'me@free.co.uk'},options);assert.equal(r.status,200);assert.equal(r.emailed,undefined);assert.deepEqual(options.records.list(),[]);
  process.env.RESEND_API_KEY='x';process.env.EMAIL_FROM='y';assert.equal((await ask('/api/free',{},options,{method:'GET'})).email,true);delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;
});});
test('one address gets at most two emails a day, even when the answers are reused',()=>{const w=world();return withEnv(mailEnv,w.fetch,async()=>{
  const options={store:memoryStore(),records:open()},r=[];for(let i=0;i<3;i++)r.push((await ask('/api/free',{email:'me@free.co.uk'},options)).emailed);
  assert.deepEqual(r,[true,true,false]);assert.equal(w.sent.length,2);
});});
test('when the email or the database fails the visitor still gets the report',()=>{const w=world({ok:false,status:403,text:async()=>'no domain'});return withEnv(mailEnv,w.fetch,async()=>{
  const r=await ask('/api/free',{email:'me@free.co.uk'},{store:memoryStore(),records:open()});assert.equal(r.status,200);assert.equal(r.emailed,false);assert.ok(r.link&&r.score);
  const broken=await ask('/api/free',{email:'me@free.co.uk'},{store:memoryStore(),records:{saveReport(){throw new Error('down');}}});assert.equal(broken.status,200);assert.equal(broken.emailed,false);assert.equal(broken.link,undefined);
});});
test('a full check is saved with a link but emails nobody, and the customer list needs the code',()=>{const w=world();return withEnv({...mailEnv,CHECK_ACCESS_CODE:'secret'},w.fetch,async()=>{
  const options={store:memoryStore(),records:open()},r=await ask('/api/check',{email:'owner@free.co.uk'},options,{code:'secret'});
  assert.equal(r.status,200);assert.ok(r.link);assert.equal(w.sent.length,0);
  const list=(code,method='GET',body={})=>route({method,path:'/api/customers',ip:'c',code,text:JSON.stringify(body)},options);
  assert.equal((await list('')).status,401);assert.equal((await list('wrong')).status,401);assert.equal((await list('wrong','POST',{remove:1})).status,401);
  const {customers}=JSON.parse((await list('secret')).body);assert.equal(customers[0].email,'owner@free.co.uk');assert.equal(customers[0].reports.length,1);
  assert.equal((await list('secret','POST',{remove:'1 OR 1=1'})).status,400);assert.equal((await list('secret','POST',{remove:customers[0].id})).status,200);assert.equal(options.records.list().length,0);
  delete process.env.CHECK_ACCESS_CODE;assert.equal((await list('')).status,503);
});});
