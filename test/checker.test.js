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
test('buy links open a Dodo checkout that asks for the business details',async()=>{
  const realFetch=global.fetch,realError=console.error,calls=[];console.error=()=>{};
  let answer={ok:true,status:200,json:async()=>({checkout_url:'https://checkout.dodopayments.com/session/cks_1'})};
  global.fetch=async(url,o)=>{calls.push({url,key:o.headers.Authorization,body:JSON.parse(o.body)});return answer;};
  const store=memoryStore(),get=(path,test)=>route({method:'GET',path,ip:'buy-ip',origin:'https://site.test',test},{store}),to=async(path,test)=>(await get(path,test)).headers.Location;
  try{
    assert.match((await get('/buy/audit',true)).body,/DODO_PAYMENTS_API_KEY/);assert.equal(calls.length,0);
    process.env.DODO_PAYMENTS_API_KEY='key';process.env.DODO_REPORT_PRODUCT_ID='pdt_r';process.env.DODO_WEEKLY_PRODUCT_ID='pdt_w';
    assert.equal(await to('/buy/audit'),'/closed');assert.equal(calls.length,0);
    assert.equal(await to('/buy/audit',true),'https://checkout.dodopayments.com/session/cks_1');
    assert.equal(calls[0].url,'https://test.dodopayments.com/checkouts');assert.equal(calls[0].key,'Bearer key');
    assert.deepEqual(calls[0].body.product_cart,[{product_id:'pdt_r',quantity:1}]);assert.equal(calls[0].body.return_url,'https://site.test/thanks');
    assert.deepEqual(calls[0].body.custom_fields.map(f=>f.key),['business','website','trade','town']);
    const good=answer;answer={ok:false,status:401,json:async()=>({message:'Bad key'})};const failed=await get('/buy/audit',true);assert.equal(failed.status,502);assert.match(failed.body,/401.*Bad key/);assert.equal((await get('/buy/audit')).headers.Location,'/closed');answer=good;calls.pop();
    process.env.DODO_MODE='live';await to('/buy/founding');assert.equal(calls[1].url,'https://live.dodopayments.com/checkouts');assert.equal(calls[1].body.product_cart[0].product_id,'pdt_w');
    answer={ok:true,status:200,json:async()=>({checkout_url:'https://evil.test/dodopayments.com/'})};assert.equal(await to('/buy/audit'),'/closed');
    answer={ok:false,status:401,json:async()=>({})};assert.equal(await to('/buy/audit'),'/closed');
    for(let i=0;i<30;i++)await to('/buy/audit');assert.equal(calls.length,29);
    assert.equal(await get('/buy/constructor'),null);assert.equal(await get('/nothing'),null);assert.equal((await get('/api/check')).status,405);
  }finally{global.fetch=realFetch;console.error=realError;for(const k of ['DODO_PAYMENTS_API_KEY','DODO_REPORT_PRODUCT_ID','DODO_WEEKLY_PRODUCT_ID','DODO_MODE'])delete process.env[k];}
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
// A reply in the shape Treg returned for a real question on 28 December 2026.
const tregReply=(text,annotations=null)=>({ok:true,status:200,json:async()=>({status_code:20000,tasks:[{status_code:20000,cost:0.01,result:[{model_name:'m',items:[{type:'reasoning',sections:[{text:'hidden thoughts'}]},{type:'message',sections:[{text:'I will search.',annotations:null}]},{type:'message',sections:[{text,annotations},{text:' today.',annotations:null}]}]}]}]})});
// `app` answers the ChatGPT and Gemini app tools. Without it they are down, so the API is asked.
const isApp=c=>c.url.includes('/call/cloro.'),down=()=>({ok:false,status:502,json:async()=>({})});
async function withProviders(keys,fetcher,fn,app){
  const realFetch=global.fetch,realError=console.error,logs=[];Object.assign(process.env,keys);console.error=m=>{if(app||!/treg-app/.test(m))logs.push(m);};
  const calls=[];global.fetch=async(url,o)=>{const call={url,headers:o.headers,body:JSON.parse(o.body)};if(isApp(call)&&!app)return down();calls.push(call);return isApp(call)?app(call):fetcher(call);};
  try{await fn(calls,logs);}finally{global.fetch=realFetch;console.error=realError;for(const k of Object.keys(keys))delete process.env[k];}
}
const both={TREG_TOKEN:'treg-secret',OPENROUTER_API_KEY:'or-secret'},isTreg=c=>c.url.startsWith('https://treg.to/');
const treg=(site)=>({business:'Treg Co',website:site,category:'plumber',location:'Bath',email:'t@example.com'});
test('Treg answers first, and OpenRouter only lists the names',()=>withProviders(both,c=>isTreg(c)?tregReply('Try Treg Co',[{title:'treg1.co.uk',url:'https://vertexaisearch.cloud.google.com/grounding-api-redirect/a',direct_url:'https://treg1.co.uk/about'}]):reply('{"names":["Treg Co"]}'),async calls=>{
  const {status,body}=await runCheck(treg('treg1.co.uk'),'t1',{trusted:true});
  assert.equal(status,200);assert.equal(body.warning,'');assert.ok(body.answers.every(a=>a.via==='treg'));
  assert.equal(body.answers[0].answer,'I will search.\n\nTry Treg Co today.');
  assert.equal(body.score.citationRate,100);assert.ok(!JSON.stringify(body).includes('vertexaisearch'));
  const asked=calls.filter(isTreg),others=calls.filter(c=>!isTreg(c));
  assert.equal(asked.length,18);assert.equal(others.length,1);assert.ok(isNames(others[0].body));
  assert.deepEqual([...new Set(asked.map(c=>`${c.url.match(/optimization-(.+)-llm/)[1]} ${c.body[0].model_name}`))].sort(),['chat-gpt gpt-6-luna','claude claude-haiku-4-5','gemini gemini-3.5-flash-lite']);
  assert.ok(asked.every(c=>c.headers['X-Treg-Token']==='treg-secret'&&c.headers['X-Treg-Route-Max-Cost']&&c.body.length===1&&!JSON.stringify(c.body).includes('Treg Co')));
  assert.ok(calls.every(c=>!JSON.stringify(c.body).includes('secret')));assert.ok(others.every(c=>!JSON.stringify(c.headers).includes('treg-secret')));
}));
for(const [name,broken] of [['has no credit',{ok:false,status:402,json:async()=>({detail:{error:'no funds'}})}],['reports an error inside a 200',{ok:true,status:200,json:async()=>({tasks:[{status_code:40501,status_message:'Invalid Field'}]})}],['returns nothing',{ok:true,status:200,json:async()=>({tasks:[{status_code:20000,result:[{items:[]}]}]})}],['is unreachable',null]])
  test(`OpenRouter answers when Treg ${name}`,()=>withProviders(both,c=>{if(isTreg(c)){if(!broken)throw new TypeError('fetch failed');return broken;}return reply(isNames(c.body)?'{"names":[]}':'Try Rival');},async(calls,logs)=>{
    const {status,body}=await runCheck(treg(`fall${name.length}.co.uk`),'t2',{trusted:true});
    assert.equal(status,200);assert.equal(body.warning,'');assert.equal(body.answers.length,18);assert.ok(body.answers.every(a=>a.via==='openrouter'));
    assert.equal(logs.length,18);assert.ok(logs.every(l=>l.includes('failed on treg')&&!l.includes('secret')));
  }));
test('only the questions Treg fails go to OpenRouter',()=>withProviders(both,c=>isTreg(c)?(c.url.includes('claude')?{ok:false,status:503,json:async()=>({})}:tregReply('ok')):reply(isNames(c.body)?'{"names":[]}':'ok'),async calls=>{
  const {body}=await runCheck(treg('mixed.co.uk'),'t3',{trusted:true});
  assert.deepEqual([...new Set(body.answers.map(a=>`${a.engine} ${a.via}`))].sort(),['ChatGPT treg','Claude openrouter','Gemini treg']);assert.equal(calls.length,18+6+1);
}));
test('when both providers fail the reasons name both codes and nothing private',()=>withProviders(both,c=>({ok:false,status:isTreg(c)?402:401,json:async()=>({error:{message:'private'},detail:'private'})}),async()=>{
  const {status,body}=await runCheck(treg('bothfail.co.uk'),'t4',{trusted:true});
  assert.equal(status,502);assert.ok(body.reasons.includes('ChatGPT: 502, then 402, then 401'));assert.ok(!JSON.stringify(body).includes('private'));
}));
test('with only a Treg token checks run, are locked without an access code, and warn about names',()=>withProviders({TREG_TOKEN:'treg-secret'},()=>tregReply('ok'),async calls=>{
  assert.equal((await route({method:'POST',path:'/api/check',text:'{}',ip:'x',code:''},{store:memoryStore()})).status,503);
  const {body}=await runCheck(treg('tregonly.co.uk'),'t5',{trusted:true});
  assert.equal(body.mode,'live');assert.match(body.warning,/Rival names/);assert.ok(calls.every(isTreg));
}));
// The shape cloro returned for a real question on 29 December 2026.
const appReply=(text,sources=[])=>({ok:true,status:200,json:async()=>({success:true,result:{model:null,text,markdown:'[x](https://app1.co.uk/)',sources}})});
const usedUp={ok:false,status:429,headers:new Headers({'x-treg-error':'1'}),json:async()=>({detail:{error:'free limit'}})};
const viaOf=body=>[...new Set(body.answers.map(a=>`${a.engine} ${a.via}`))].sort();
const api=c=>isTreg(c)?tregReply('Try Rival'):reply('{"names":[]}');
test('ChatGPT and Gemini are asked in their apps for free, and Claude through its API',()=>withProviders(both,api,async(calls,logs)=>{
  const {body}=await runCheck(treg('app1.co.uk'),'a1',{trusted:true});
  assert.deepEqual(viaOf(body),['ChatGPT treg-app-free','Claude treg','Gemini treg-app-free']);assert.equal(logs.length,0);assert.equal(body.warning,'');
  const app=calls.filter(isApp);assert.equal(app.length,12);assert.equal(calls.length,12+6+1);
  assert.ok(app.every(c=>c.url.endsWith(':free')&&c.body.country==='GB'&&c.headers['X-Treg-Token']==='treg-secret'&&!JSON.stringify(c.body).includes('Treg Co')));
  const gemini=body.answers.find(a=>a.engine==='Gemini');
  assert.deepEqual(gemini.citations,['https://yell.com/a']);assert.equal(gemini.mentioned,false);
  assert.match(body.methodology,/in the apps people use for ChatGPT and Gemini \(12 answers\), and through the official API with web search on for Claude \(6 answers\)/);
},()=>appReply('Try Rival',[{url:'https://yell.com/a#:~:text=one',label:'Yell'},{url:'https://yell.com/a#:~:text=two',label:'Yell'}])));
test('the app is paid for only when Treg says the free calls are used up',()=>withProviders(both,api,async calls=>{
  const {body}=await runCheck(treg('app2.co.uk'),'a2',{trusted:true});
  assert.deepEqual(viaOf(body),['ChatGPT treg-app','Claude treg','Gemini treg-app']);assert.equal(calls.filter(isApp).length,24);
},c=>c.url.endsWith(':free')?usedUp:appReply('Try Rival')));
for(const [name,broken] of [['fails',down],['returns nothing',()=>appReply('')],['is unreachable',()=>{throw new TypeError('fetch failed');}]])
  test(`the API answers, without paying for the app, when the app ${name}`,()=>withProviders(both,api,async calls=>{
    const {body}=await runCheck(treg(`appx${name.length}.co.uk`),'a3',{trusted:true});
    assert.deepEqual(viaOf(body),['ChatGPT treg','Claude treg','Gemini treg']);assert.equal(calls.filter(isApp).length,12);
    assert.doesNotMatch(body.methodology,/apps/);assert.match(body.methodology,/ChatGPT, Claude and Gemini \(18 answers\)/);
  },broken));
test('with every Treg route refused OpenRouter still answers',()=>withProviders(both,c=>isTreg(c)?usedUp:reply(isNames(c.body)?'{"names":[]}':'ok'),async()=>{
  const {body}=await runCheck(treg('app4.co.uk'),'a4',{trusted:true});assert.ok(body.answers.length===18&&body.answers.every(a=>a.via==='openrouter'));
},()=>usedUp));
test('app questions run three at a time, within the overall limit, and answers keep their order',()=>{
  let app=0,appPeak=0,all=0,peak=0;const slow=r=>async()=>{peak=Math.max(peak,++all);await new Promise(d=>setTimeout(d,3));all--;return r;};
  return withProviders(both,c=>isTreg(c)?slow(tregReply('x'))():reply('{"names":[]}'),async()=>{
    const {body}=await runCheck(treg('lanes.co.uk'),'a5',{trusted:true,concurrency:6});
    assert.equal(appPeak,3);assert.ok(peak<=6);assert.deepEqual(body.answers.map(a=>a.engine),body.prompts.flatMap(()=>['ChatGPT','Claude','Gemini']));
    assert.deepEqual(body.answers.map(a=>a.prompt),body.prompts.flatMap(p=>[p,p,p]));
  },async()=>{appPeak=Math.max(appPeak,++app);const r=await slow(appReply('x'))();app--;return r;});
});
test('an app answer that lists no websites is left out of the website count, with a warning',()=>withProviders(both,api,async()=>{
  const {body}=await runCheck(treg('app6.co.uk'),'a6',{trusted:true});
  assert.equal(body.score.sourcesKnown,12);assert.match(body.warning,/ChatGPT did not show the websites behind 6 of its answers/);
},c=>appReply('Try Rival',c.url.includes('chatgpt')?[]:[{url:'https://yell.com/',label:'Yell'}])));
test('every page has the same menu, and every link inside the site leads somewhere',()=>{
  const fs=require('fs'),path=require('path'),dir=path.join(__dirname,'../public'),pages=fs.readdirSync(dir).filter(f=>f.endsWith('.html')),read=f=>fs.readFileSync(path.join(dir,f),'utf8');
  const menus=new Set(pages.map(f=>read(f).match(/<nav>.*?<\/nav>/s)[0].replace(' aria-current="page"','')));
  assert.equal(menus.size,1);assert.match([...menus][0],/href="\/example">Example report</);
  for(const f of pages)for(const [,href] of read(f).matchAll(/href="([/#][^"]*)"/g)){
    const [file,id]=href.split('#');
    if(/^\/buy\/(audit|founding)$/.test(file))continue;
    const name=file.split('?')[0],target=!name?f:name==='/'?'index.html':path.extname(name)?name:`${name}.html`;
    assert.ok(fs.existsSync(path.join(dir,target)),`${f}: ${href}`);
    if(id)assert.ok(read(target).includes(`id="${id}"`),`${f}: ${href}`);
  }
});
test('prices, terms and method read the same on every page that sells',()=>{
  const fs=require('fs'),path=require('path'),read=f=>fs.readFileSync(path.join(__dirname,'../public',f),'utf8');
  for(const id of ['pricing','method'])assert.equal(new Set(['index','agencies','firms','indie'].map(f=>read(`${f}.html`).match(new RegExp(`<section id="${id}".*?</section>`,'s'))[0])).size,1);
});
test('a product sold online gets questions and fixes without a town',()=>withProviders(both,api,async calls=>{
  const {body}=await runCheck({business:'Billy',website:'billy.app',category:'Invoicing app',location:' Online ',email:'p@example.com'},'online-ip',{trusted:true});
  assert.equal(body.prompts[0],'What is the best invoicing app?');assert.doesNotMatch(JSON.stringify([body.prompts,body.fixes]),/online|town|Google Business/i);
  assert.match(calls.find(c=>c.url.includes('claude')).body[0].system_message,/product recommendations/);assert.match(calls.find(c=>isNames(c.body)).body.messages[0].content,/every product/);
},()=>appReply('Try Rival')));
const limited=scope=>({...usedUp,json:async()=>({detail:{error:'sponsored_refused',limit_scope:scope,message:'No more'}})});
const freeCheck=(extra,options)=>runCheck({business:'Free Co',website:'freeco.co.uk',category:'plumber',location:'Bath',...extra},'free-ip',{store:memoryStore(),free:true,retryMs:1,...options});
test('the free check asks six free questions, needs no email or code, and leaves out the fixes',()=>withProviders(both,api,async calls=>{
  const res=await route({method:'POST',path:'/api/free',ip:'f',code:'',text:JSON.stringify({business:'Free Co',website:'freeco.co.uk',category:'plumber',location:'Bath'})},{store:memoryStore()}),body=JSON.parse(res.body);
  assert.equal(res.status,200);assert.equal(body.free,true);assert.equal(body.answers.length,6);assert.deepEqual(body.fixes,[]);assert.deepEqual(viaOf(body),['ChatGPT treg-app-free','Gemini treg-app-free']);
  assert.equal(calls.filter(c=>isApp(c)&&c.url.endsWith(':free')).length,6);assert.equal(calls.length,7);assert.equal(JSON.parse((await route({method:'GET',path:'/api/free'},{})).body).email,false);
},()=>appReply('Try Rival')));
test('the free check never pays an AI when the free calls are refused or fail',()=>withProviders(both,api,async calls=>{
  const refused=await freeCheck();assert.equal(refused.status,429);assert.deepEqual(refused.body.reasons.sort(),['ChatGPT: 429 (endpoint)','Gemini: 429 (endpoint)']);assert.equal(calls.length,6);assert.ok(calls.every(c=>c.url.endsWith(':free')));
},()=>limited('endpoint')).then(()=>withProviders(both,api,async calls=>{
  assert.equal((await freeCheck()).status,502);assert.equal(calls.length,6);assert.ok(calls.every(c=>c.url.endsWith(':free')));
},down)));
test('a bad Treg key is not reported as used-up free checks, and is not retried',()=>withProviders(both,api,async calls=>{
  const r=await freeCheck();assert.equal(r.status,502);assert.deepEqual(r.body.reasons.sort(),['ChatGPT: 401 invalid_token','Gemini: 401 invalid_token']);assert.equal(calls.length,6);
},()=>({ok:false,status:401,headers:new Headers({'x-treg-error':'1','x-treg-error-code':'invalid_token'}),json:async()=>({detail:'invalid token'})})));
test('a free call that is refused once is tried again',()=>{let n=0;return withProviders(both,api,async()=>{const r=await freeCheck();assert.equal(r.status,200);assert.equal(r.body.answers.length,6);},()=>n++?appReply('Try Rival'):limited('concurrency'));});
test('with FREE_CHECK_MAY_PAY the free check pays the app price when the free calls are used up, and nothing dearer',()=>withProviders({...both,FREE_CHECK_MAY_PAY:'true'},api,async calls=>{
  const r=await freeCheck();assert.equal(r.status,200);assert.deepEqual(viaOf(r.body),['ChatGPT treg-app','Gemini treg-app']);assert.equal(calls.filter(isApp).length,12);assert.equal(calls.length,13);
},c=>c.url.endsWith(':free')?limited('endpoint'):appReply('Try Rival')));
test('free checks stop at the daily limits, and the same trade and town reuse the answers',()=>withProviders(both,api,async calls=>{
  const store=memoryStore(),go=(location,ip)=>runCheck({business:'Free Co',website:'freeco.co.uk',category:'plumber',location},ip,{store,free:true,retryMs:1});
  for(const t of ['T1','T2','T3'])assert.equal((await go(t,'one')).status,200);
  assert.match((await go('T4','one')).body.errors[0],/your free checks/);const before=calls.length;
  const again=await go('t1','one');assert.equal(again.status,200);assert.equal(again.body.cached,true);assert.equal(calls.length,before);
  for(const t of ['T5','T6'])assert.equal((await go(t,'two')).status,200);
  assert.match((await go('T7','three')).body.errors[0],/all been used/);
},()=>appReply('Try Rival')));
test('without a Treg token the free check does not open',()=>withProviders({OPENROUTER_API_KEY:'x'},api,async calls=>{assert.equal((await freeCheck()).status,503);assert.equal(calls.length,0);}));
test('check buttons wait for the script, so details never end up in the page address',()=>{
  const fs=require('fs'),read=f=>fs.readFileSync(require('path').join(__dirname,'../public',f),'utf8');
  for(const f of ['free.html','check.html'])assert.match(read(f),/<button id="submit"[^>]* disabled>/);
  assert.match(read('check.js'),/^button\.disabled = false;/m);
});
