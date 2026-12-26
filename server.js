const http=require('http'),fs=require('fs'),path=require('path');
try{process.loadEnvFile(path.join(__dirname,'.env'));}catch{/* no .env file, or Node older than 20.12 */}
const {runCheck}=require('./lib/checker');
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.txt':'text/plain'};
http.createServer(async(req,res)=>{
  if(req.url==='/api/check'&&req.method==='POST'){
    let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>20000){res.writeHead(413);return res.end('{}');}}
    try{const result=await runCheck(JSON.parse(raw||'{}'),req.socket.remoteAddress);res.writeHead(result.status,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(result.body));}
    catch(e){console.error(e);res.writeHead(502,{'Content-Type':'application/json'});return res.end(JSON.stringify({ok:false,errors:['Check failed.']}));}
  }
  const clean=req.url.split('?')[0].replace(/^\/+/,'')||'index.html';
  const root=path.join(__dirname,'public')+path.sep,file=path.join(root,clean);
  if(!file.startsWith(root)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){res.writeHead(404);return res.end('Not found');}
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);
}).listen(process.env.PORT||3000,()=>console.log(`AI Visibility Checker: http://localhost:${process.env.PORT||3000}`));
