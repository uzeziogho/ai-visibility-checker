const test=require('node:test'),assert=require('node:assert/strict');
const {validate,promptsFor,mentioned,scoreAnswers,runCheck}=require('../lib/checker');
test('validates and normalises input',()=>{const {data,errors}=validate({business:'Smith Plumbing',website:'www.smith.co.uk',category:'plumber',location:'Gloucester',email:'A@B.CO.UK'});assert.deepEqual(errors,[]);assert.equal(data.domain,'smith.co.uk');});
test('prompts never name the business',()=>{assert.ok(promptsFor({category:'plumber',location:'Gloucester'}).every(p=>!p.includes('Smith')));});
test('mention matching handles names and domains',()=>{assert.equal(mentioned('Try Smith Plumbing today','Smith Plumbing','smith.co.uk'),true);assert.equal(mentioned('Try someone else','Smith Plumbing','smith.co.uk'),false);});
test('scores mentions and citations',()=>{const s=scoreAnswers({business:'Smith',domain:'smith.co.uk',competitors:['Rival']},[{answer:'Smith',citations:['https://smith.co.uk'],mentioned:true,cited:true},{answer:'Rival',citations:['https://rival.co.uk'],mentioned:false,cited:false}]);assert.equal(s.visibilityScore,50);assert.equal(s.competitors[0].count,1);});
test('demo check returns a complete report',async()=>{delete process.env.OPENROUTER_API_KEY;const r=await runCheck({business:'Smith Plumbing',website:'smith.co.uk',category:'plumber',location:'Gloucester',email:'test@example.com',competitors:['Rival One']},'test-ip');assert.equal(r.status,200);assert.equal(r.body.mode,'demo');assert.equal(r.body.answers.length,18);assert.ok(r.body.fixes.length>=3);});
test('a multi-word competitor is only counted when it is named',()=>{const s=scoreAnswers({business:'Smith',domain:'smith.co.uk',competitors:['Rival One']},[{answer:'Try Rival One',citations:[],mentioned:false,cited:false},{answer:'Try someone else',citations:[],mentioned:false,cited:false}]);assert.equal(s.competitors[0].count,1);});
test('live check survives failed answers, re-scores cached ones and saves each lead once',async()=>{
  const realFetch=global.fetch,realError=console.error;const leads=[];let calls=0,failGemini=true;
  process.env.OPENROUTER_API_KEY='test';process.env.LEAD_WEBHOOK_URL='https://hook.test/';console.error=()=>{};
  global.fetch=async(url,opts)=>{const b=JSON.parse(opts.body);if(url==='https://hook.test/'){leads.push(b.email);return {ok:true};}
    calls++;if(failGemini&&b.model.startsWith('google/'))return {ok:false,status:500,json:async()=>({})};
    return {ok:true,json:async()=>({choices:[{message:{content:'Try Rival Two'}}]})};};
  const input={business:'Live Co',website:'live.co.uk',category:'plumber',location:'Bath',email:'a@example.com',competitors:['Rival One']};
  try{
    const partial=await runCheck(input,'live-ip');assert.equal(partial.status,200);assert.equal(partial.body.score.total,12);assert.match(partial.body.warning,/6 of 18.*Gemini/);
    failGemini=false;const full=await runCheck(input,'live-ip');assert.equal(full.body.score.total,18);assert.equal(full.body.warning,'');
    const before=calls,again=await runCheck({...input,email:'b@example.com',competitors:['Rival Two']},'other-ip');
    assert.equal(calls,before);assert.equal(again.body.cached,true);assert.equal(again.body.score.competitors[0].count,18);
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
