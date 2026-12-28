// end to end on a local chain; price feeds and Supabase are stand-ins
const ganache=require('ganache'),{ethers}=require('ethers'),assert=require('assert'),{abi,bytecode}=require('../compile');
(async()=>{
  const g=ganache.server({logging:{quiet:true},chain:{chainId:1116},wallet:{totalAccounts:4,defaultBalance:1000}});await g.listen(8546);
  const p=new ethers.JsonRpcProvider('http://127.0.0.1:8546',1116,{staticNetwork:true,cacheTimeout:-1,batchMaxCount:1}),own=await p.getSigner(0),team=await p.getSigner(1),player=ethers.Wallet.createRandom().connect(p),key=ethers.Wallet.createRandom();
  await(await own.sendTransaction({to:player.address,value:ethers.parseEther('500')})).wait();
  const c=await(await new ethers.ContractFactory(abi,bytecode,own).deploy(key.address,await team.getAddress())).waitForDeployment();
  Object.assign(process.env,{CORE_RPC_URL:'http://127.0.0.1:8546',TOURNAMENT_ADDRESS:await c.getAddress(),QUOTE_SIGNER_KEY:key.privateKey,SUPABASE_URL:'http://db.test',SUPABASE_SERVICE_KEY:'x'});
  let gecko=0.05,cg=0.0501;const runs=[],real=global.fetch,json=o=>new Response(JSON.stringify(o));
  global.fetch=async(u,o={})=>{u=String(u);
    if(u.includes('geckoterminal'))return json({data:{attributes:{token_prices:{'0x40375c92d9faf44d2f9db9bd9ba41a3317a2404f':String(gecko)}}}});
    if(u.includes('coingecko'))return json({coredaoorg:{usd:cg}});
    if(u.startsWith('http://db.test')){
      if(u.includes('tournament_best'))return json(runs.filter(r=>r.score!=null&&!r.flag));
      const id=(u.match(/id=eq\.([0-9a-f-]+)/)||[])[1];
      if(o.method==='POST'){const r={id:'00000000-0000-0000-0000-'+String(runs.length).padStart(12,'0'),started_at:new Date(Date.now()-60000).toISOString(),finished_at:null,...JSON.parse(o.body)};runs.push(r);return json([r])}
      const found=runs.filter(r=>r.id===id&&!r.finished_at);if(o.method==='PATCH')found.forEach(r=>Object.assign(r,JSON.parse(o.body)));return json(found);
    }
    return real(u,o);
  };
  const api=require('../api/tournament');
  const call=async(action,body)=>{const out={};await api({method:body?'POST':'GET',query:{action},body},{setHeader(){},status(s){out.s=s;return this},json(j){out.j=j}});return out};
  const w=player.address;
  cg=0.06;assert.equal((await call('quote',{wallet:w})).s,503,'disagreeing feeds must refuse');cg=0.0501;
  const q=(await call('quote',{wallet:w})).j;assert(Math.abs(Number(ethers.formatEther(q.amountWei))*q.price-3)<1e-6);
  const login=async()=>(await call('login',{wallet:w,signature:await player.signMessage(api.loginText(Number(await c.currentWeek())))})).j;
  let t=await login();
  assert.equal((await call('start',{wallet:w,token:t.token})).s,402,'unpaid wallet cannot start');
  await(await c.connect(player).enter(q.week,q.amountWei,q.deadline,q.nonce,q.sig,{value:q.amountWei})).wait();
  const st=(await call('status')).j;assert.equal(st.entries,1);assert.equal(st.poolWei,q.amountWei);
  assert.equal((await call('start',{wallet:w,token:'0'.repeat(64)})).s,401);
  const run=(await call('start',{wallet:w,token:t.token})).j.runId;
  assert.deepEqual((await call('finish',{wallet:w,token:t.token,runId:run,score:5000})).j,{accepted:true});
  assert.equal((await call('finish',{wallet:w,token:t.token,runId:run,score:9000})).s,409,'a run is submitted once');
  const run2=(await call('start',{wallet:w,token:t.token})).j.runId;
  assert.deepEqual((await call('finish',{wallet:w,token:t.token,runId:run2,score:4000000})).j,{accepted:false});
  assert.deepEqual((await call('board')).j.rows.map(r=>r.score),[5000]);
  delete process.env.QUOTE_SIGNER_KEY;assert.deepEqual((await call('status')).j,{open:false});
  console.log('ALL API TESTS PASSED');process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
