const test=require('node:test'),assert=require('node:assert/strict');
const {validate,promptsFor,mentioned,citationsFrom,scoreAnswers,runCheck,exampleReport,memoryStore}=require('../lib/checker');
const {route}=require('../lib/routes');
// The call that lists business names is the only one that asks for JSON.
const isNames=b=>b.response_format?.type==='json_object';
const reply=content=>({ok:true,status:200,json:async()=>({choices:[{message:{content}}]})});
test('validates and normalises input',()=>{const {data,errors}=validate({business:'Smith Plumbing',website:'www.smith.co.uk',category:'plumber',location:'Gloucester',email:'A@B.CO.UK'});assert.deepEqual(errors,[]);assert.equal(data.domain,'smith.co.uk');});
test('prompts never name the business',()=>{assert.ok(promptsFor({category:'plumber',location:'Gloucester'}).every(p=>!p.includes('Smith')));});
const smith={business:'Smith Plumbing Ltd',domain:'smithplumbing.co.uk',category:'plumber',location:'Gloucester'};
const oratos={business:'Oratos Digital',domain:'oratosdigital.co.uk',category:'digital marketing agency',location:'London'};
test('mention matching handles names, company endings and domains',()=>{
  assert.equal(mentioned('Try **Smith Plumbing** today',smith),true);
  assert.equal(mentioned('See https://www.smithplumbing.co.uk/about',smith),true);
  assert.equal(mentioned('Try someone else',smith),false);
  assert.equal(mentioned('Ask Smith and Sons',{business:'Smith & Sons',domain:'ss.co.uk'}),true);
  assert.equal(mentioned("Try O'Neill Roofing",{business:'O’Neill Roofing',domain:'or.co.uk'}),true);
});
test('a short name counts only when the answers use it as a business name',()=>{
  assert.equal(mentioned('I would call Oratos first',oratos,['Oratos']),true);
  assert.equal(mentioned('I would call Oratos first',oratos),false);
  assert.equal(mentioned('Try Smith & Jones',smith,['Smith & Jones']),false);
  assert.equal(mentioned('Try Smith & Jones',smith,['Smith','Smith & Jones']),false);
  assert.equal(mentioned('London has many agencies',{...oratos,business:'London Digital'},['London']),false);
});
test('a domain made of ordinary trade words is not a mention',()=>{assert.equal(mentioned('Find a local plumber',{business:'Bobs Pipes',domain:'plumber.co.uk',category:'plumber',location:'Bath'}),false);});
test('scores mentions and citations',()=>{const s=scoreAnswers({business:'Smith',domain:'smith.co.uk'},[{answer:'Smith',citations:['https://smith.co.uk'],mentioned:true,cited:true},{answer:'Rival',citations:['https://rival.co.uk'],mentioned:false,cited:false}],['Rival']);assert.equal(s.visibilityScore,50);assert.deepEqual(s.rivals,[{name:'Rival',count:1,rate:50}]);});
test('rivals are merged, and exclude the business, directories and invented names',()=>{
  const answers=['Try Rival Heating Ltd or Smith Plumbing','Rival Heating is good. See Checkatrade.'].map(answer=>({answer,citations:[]}));
  assert.deepEqual(scoreAnswers(smith,answers,['Rival Heating Ltd','Rival Heating','Smith Plumbing','Checkatrade','Made Up Co']).rivals.map(r=>[r.name,r.count]),[['Rival Heating Ltd',2]]);
});
test('demo check returns a complete report',async()=>{delete process.env.OPENROUTER_API_KEY;const r=await runCheck({business:'Smith Plumbing',website:'smith.co.uk',category:'plumber',location:'Gloucester',email:'test@example.com'},'test-ip');assert.equal(r.status,200);assert.equal(r.body.mode,'demo');assert.equal(r.body.answers.length,18);assert.ok(r.body.fixes.length>=3);});
test('live check survives failed answers, re-scores cached ones and saves each lead once',async()=>{
  const realFetch=global.fetch,realError=console.error;const leads=[];let calls=0,failGemini=true;
  process.env.OPENROUTER_API_KEY='test';process.env.LEAD_WEBHOOK_URL='https://hook.test/';console.error=()=>{};
  global.fetch=async(url,opts)=>{const b=JSON.parse(opts.body);if(url==='https://hook.test/'){leads.push(b.email);return {ok:true};}
    calls++;if(isNames(b))return reply('{"names":["Rival Two"]}');if(failGemini&&b.model.startsWith('google/'))return {ok:false,status:500,json:async()=>({})};
    return {ok:true,json:async()=>({choices:[{message:{content:'Try Rival Two'}}]})};};
  const input={business:'Live Co',website:'live.co.uk',category:'plumber',location:'Bath',email:'a@example.com'};
  try{
    const partial=await runCheck(input,'live-ip');assert.equal(partial.status,200);assert.equal(partial.body.score.total,12);assert.match(partial.body.warning,/6 of 18.*Gemini/);
    failGemini=false;const full=await runCheck(input,'live-ip');assert.equal(full.body.score.total,18);assert.equal(full.body.warning,'');
    const before=calls,again=await runCheck({...input,email:'b@example.com'},'other-ip');
    assert.equal(calls,before);assert.equal(again.body.cached,true);assert.equal(again.body.score.rivals[0].count,18);
    await runCheck({...input,email:'b@example.com'},'other-ip');assert.deepEqual(leads,['a@example.com','b@example.com']);
  }finally{global.fetch=realFetch;console.error=realError;delete process.env.OPENROUTER_API_KEY;delete process.env.LEAD_WEBHOOK_URL;}
});
test('concurrency limit is respected',async()=>{
  const realFetch=global.fetch;let active=0,peak=0;process.env.OPENROUTER_API_KEY='test';
  global.fetch=async()=>{peak=Math.max(peak,++active);await new Promise(r=>setTimeout(r,2));active--;return {ok:true,json:async()=>({choices:[{message:{content:'ok'}}]})};};
  try{const r=await runCheck({business:'Limit Co',website:'limit.co.uk',category:'plumber',location:'Bath',email:'l@example.com'},'limit-ip',{concurrency:6});assert.equal(r.body.answers.length,18);assert.equal(peak,6);}
  finally{global.fetch=realFetch;delete process.env.OPENROUTER_API_KEY;}
});
test('demo checks do not use up the daily limits',async()=>{for(let i=0;i<5;i++)assert.equal((await runCheck({business:'Demo Co',website:'demo.co.uk',category:'plumber',location:'Bath',email:'d@example.com'},'demo-ip')).status,200);});
test('live checks stop at the daily limit',async()=>{
  const realFetch=global.fetch;process.env.OPENROUTER_API_KEY='test';global.fetch=async()=>({ok:true,json:async()=>({choices:[{message:{content:'ok'}}]})});
  try{const s=[];for(let i=0;i<4;i++)s.push((await runCheck({business:'Cap Co',website:`cap${i}.co.uk`,category:'plumber',location:'Bath',email:`c${i}@example.com`},'cap-ip')).status);assert.deepEqual(s,[200,200,200,429]);}
  finally{global.fetch=realFetch;delete process.env.OPENROUTER_API_KEY;}
});
test('a mostly failed check reports safe reasons only',async()=>{
  const realFetch=global.fetch,realError=console.error;process.env.OPENROUTER_API_KEY='test';console.error=()=>{};
  global.fetch=async(u,o)=>{const m=JSON.parse(o.body).model;return m.startsWith('openai/')?{ok:true,status:200,json:async()=>({choices:[{finish_reason:'length',message:{content:''}}]})}:m.startsWith('google/')?{ok:true,status:200,json:async()=>({error:{code:429,message:'private detail'}})}:{ok:false,status:402,json:async()=>({error:{message:'private detail'}})};};
  try{const r=await runCheck({business:'Fail Co',website:'fail.co.uk',category:'plumber',location:'Bath',email:'f@example.com'},'fail-ip');assert.equal(r.status,502);assert.deepEqual(r.body.reasons.sort(),['ChatGPT: empty-length','Claude: 402','Gemini: 429']);assert.ok(!JSON.stringify(r.body).includes('private'));}
  finally{global.fetch=realFetch;console.error=realError;delete process.env.OPENROUTER_API_KEY;}
});
test('a failed name search still returns a report, with a warning, and is not cached',async()=>{
  const realFetch=global.fetch,realError=console.error;process.env.OPENROUTER_API_KEY='test';console.error=()=>{};
  global.fetch=async(u,o)=>reply(isNames(JSON.parse(o.body))?'not json':'Try Rival Two');
  const input={business:'Names Co',website:'names.co.uk',category:'plumber',location:'Bath',email:'n@example.com'};
  try{const r=await runCheck(input,'names-ip');assert.equal(r.status,200);assert.match(r.body.warning,/Rival names/);assert.deepEqual(r.body.score.rivals,[]);assert.ok(!(await runCheck(input,'names-ip')).body.cached);}
  finally{global.fetch=realFetch;console.error=realError;delete process.env.OPENROUTER_API_KEY;}
});
test('a failed check still saves the lead once',async()=>{
  const realFetch=global.fetch,realError=console.error,leads=[];process.env.OPENROUTER_API_KEY='test';process.env.LEAD_WEBHOOK_URL='https://hook.test/';console.error=()=>{};
  global.fetch=async(u,o)=>{if(u==='https://hook.test/'){leads.push(JSON.parse(o.body).mode);return {ok:true};}return {ok:false,status:402,json:async()=>({})};};
  const input={business:'Lead Co',website:'lead.co.uk',category:'plumber',location:'Bath',email:'lead@example.com'};
  try{await runCheck(input,'lead-ip');await runCheck(input,'lead-ip');assert.deepEqual(leads,['failed']);}
  finally{global.fetch=realFetch;console.error=realError;delete process.env.OPENROUTER_API_KEY;delete process.env.LEAD_WEBHOOK_URL;}
});
test('the example report names rivals and is labelled as an example',()=>{const r=exampleReport();assert.equal(r.mode,'example');assert.ok(r.score.rivals[0].count>r.score.mentions&&r.score.mentions>0);assert.ok(r.prompts.every(p=>!p.includes('Smith')));});
test('buy links go to Stripe, or to the closed page until a link is set',async()=>{
  const get=path=>route({method:'GET',path},{});
  assert.equal((await get('/buy/audit')).headers.Location,'/closed');
  process.env.STRIPE_REPORT_URL='https://buy.stripe.com/a';process.env.STRIPE_FOUNDING_URL='https://buy.stripe.com/f';
  try{assert.equal((await get('/buy/audit')).headers.Location,'https://buy.stripe.com/a');assert.equal((await get('/buy/founding')).headers.Location,'https://buy.stripe.com/f');}
  finally{delete process.env.STRIPE_REPORT_URL;delete process.env.STRIPE_FOUNDING_URL;}
  assert.equal(await get('/buy/constructor'),null);assert.equal(await get('/nothing'),null);assert.equal((await get('/api/check')).status,405);
});
test('the access code protects checks, skips per-person limits and cannot be guessed freely',async()=>{
  const realFetch=global.fetch;process.env.OPENROUTER_API_KEY='test';process.env.CHECK_ACCESS_CODE='secret';global.fetch=async(u,o)=>reply(isNames(JSON.parse(o.body))?'{"names":[]}':'ok');
  const store=memoryStore(),post=(code,i=0)=>route({method:'POST',path:'/api/check',ip:'code-ip',code,text:JSON.stringify({business:'Code Co',website:`code${i}.co.uk`,category:'plumber',location:'Bath',email:'c@example.com'})},{store});
  try{assert.equal((await post('')).status,401);
    for(let i=0;i<5;i++)assert.equal((await post('secret',i)).status,200);
    for(let i=0;i<20;i++)assert.equal((await post('wrong')).status,401);
    assert.equal((await post('wrong')).status,429);assert.equal((await post('secret')).status,429);
  }finally{global.fetch=realFetch;delete process.env.OPENROUTER_API_KEY;delete process.env.CHECK_ACCESS_CODE;}
});
test('bad request bodies are refused',async()=>{const post=text=>route({method:'POST',path:'/api/check',text,ip:'x',code:''},{});assert.equal((await post('{')).status,400);assert.equal((await post('x'.repeat(20001))).status,413);});
test('a one-word rival is not counted when it is an ordinary word',()=>{
  const answers=['Start with **Found**.','On the Google-review figures I found, Bird Marketing is strong.','ROAST is good','I like Roast'].map(answer=>({answer,citations:[]}));
  assert.deepEqual(scoreAnswers(oratos,answers,['Found','ROAST']).rivals.map(r=>[r.name,r.count]),[['ROAST',2],['Found',1]]);
  assert.equal(mentioned('the figures I found',{business:'Found',domain:'fnd.co.uk'}),false);
});
test('rivals that tie with the fifth are all shown',()=>{const names=['Aaa Co','Bbb Co','Ccc Co','Ddd Co','Eee Co','Fff Co','Ggg Co'];const s=scoreAnswers(oratos,[{answer:names.join(', '),citations:[]},{answer:names.slice(0,3).join(', '),citations:[]}],names);assert.equal(s.rivals.length,7);});
test('Gemini redirect links become the real website when the title gives it',()=>{
  const realWarn=console.warn;console.warn=()=>{};const hidden='https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc';
  try{const from=title=>citationsFrom({content:'',annotations:[{url_citation:{url:hidden,title}}]});
    assert.deepEqual(from('oratosdigital.co.uk'),['https://oratosdigital.co.uk/']);assert.deepEqual(from('Best agencies in London'),[hidden]);
  }finally{console.warn=realWarn;}
});
test('hidden sources are left out of the citation rate',()=>{
  const s=scoreAnswers(oratos,[{answer:'x',citations:[],cited:true,mentioned:true},{answer:'y',citations:[],sourcesHidden:true}]);
  assert.equal(s.citationRate,100);assert.equal(s.sourcesKnown,1);assert.equal(s.visibilityScore,65);
});
test('a live report hides redirect links and never advises getting listed on a rival site',async()=>{
  const realFetch=global.fetch,realWarn=console.warn;process.env.OPENROUTER_API_KEY='test';console.warn=()=>{};
  global.fetch=async(u,o)=>{const b=JSON.parse(o.body);if(isNames(b))return reply('{"names":["Found","Passion Digital","Bird Marketing"]}');
    const urls=b.model.startsWith('google/')?['https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc']:['https://found.co.uk/','https://passion.digital/','https://bird.co.uk/','https://clutch.co/x'];
    return {ok:true,status:200,json:async()=>({choices:[{message:{content:'Try Found',annotations:urls.map(url=>({url_citation:{url,title:''}}))}}]})};};
  try{const {body}=await runCheck({business:'Src Co',website:'src.co.uk',category:'agency',location:'Bath',email:'s@example.com'},'src-ip');
    assert.ok(!JSON.stringify(body).includes('vertexaisearch'));assert.equal(body.score.sourcesKnown,12);assert.match(body.warning,/Gemini did not show/);
    const listed=body.fixes.find(f=>f.startsWith('Get listed'));assert.match(listed,/clutch\.co/);assert.doesNotMatch(listed,/found|passion|bird/);
  }finally{global.fetch=realFetch;console.warn=realWarn;delete process.env.OPENROUTER_API_KEY;}
});
test('live checks are locked until an access code is set',async()=>{process.env.OPENROUTER_API_KEY='test';try{assert.equal((await route({method:'POST',path:'/api/check',text:'{}',ip:'x',code:''},{store:memoryStore()})).status,503);}finally{delete process.env.OPENROUTER_API_KEY;}});
