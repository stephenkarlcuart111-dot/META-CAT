const ganache=require('ganache'),{ethers}=require('ethers'),assert=require('assert'),{abi,bytecode}=require('../compile');
(async()=>{
 const g=ganache.provider({logging:{quiet:true},chain:{chainId:1116},wallet:{totalAccounts:16,defaultBalance:1000}});
 const p=new ethers.BrowserProvider(g,undefined,{cacheTimeout:-1}),accts=await p.listAccounts(),[own,team,...pl]=accts;
 const signer=ethers.Wallet.createRandom();
 const c=await(await new ethers.ContractFactory(abi,bytecode,own).deploy(signer.address,team.address)).waitForDeployment(),addr=await c.getAddress();
 const now=async()=>(await p.getBlock('latest')).timestamp;
 const warp=async t=>{await g.request({method:'evm_increaseTime',params:[t-await now()]});await g.request({method:'evm_mine',params:[]})};
 let nonce=0,n=0;
 const quote=async(who,o={})=>{const q={week:await c.currentWeek(),amount:ethers.parseEther('10'),deadline:BigInt(await now()+90),nonce:++nonce,key:signer,...o};
  q.sig=await q.key.signMessage(ethers.getBytes(ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['uint256','address','address','uint256','uint256','uint256','uint256'],[1116,addr,who.address,q.week,q.amount,q.deadline,q.nonce]))));return q};
 const enter=(who,q,value=q.amount)=>c.connect(who).enter(q.week,q.amount,q.deadline,q.nonce,q.sig,{value}).then(t=>t.wait());
 const fails=async(f,why)=>{await assert.rejects(f,e=>{if(!String(e.shortMessage+JSON.stringify(e.info||{})+e.message).includes(why))throw new Error('expected "'+why+'" got '+e.message);return true});n++};
 const w=await c.currentWeek();
 // week boundary is Monday 00:00 UTC
 const end=Number(await c.weekEnd(w));assert.equal(new Date(end*1000).getUTCDay(),1);assert.equal(end%86400,0);
 const q=await quote(pl[0]);await enter(pl[0],q);
 await fails(()=>enter(pl[0],q),'already used');
 await fails(()=>enter(pl[1],q),'bad quote');
 await fails(async()=>{const x=await quote(pl[1]);return enter(pl[1],x,x.amount-1n)},'wrong amount');
 await fails(async()=>enter(pl[1],await quote(pl[1],{key:ethers.Wallet.createRandom()})),'bad quote');
 await fails(async()=>enter(pl[1],await quote(pl[1],{deadline:BigInt(await now()-1)})),'expired');
 await fails(async()=>enter(pl[1],await quote(pl[1],{deadline:BigInt(await now()+3600)})),'too long');
 await fails(async()=>enter(pl[1],await quote(pl[1],{week:w+1n})),'wrong week');
 for(let i=1;i<12;i++)await enter(pl[i],await quote(pl[i]));
 await enter(pl[0],await quote(pl[0]));            // second entry by the same player counts in the pool
 let info=await c.weekInfo(w);assert.equal(info[1],13n);assert.equal(info[0],ethers.parseEther('130'));
 const top=pl.slice(0,10).map(a=>a.address);
 await fails(()=>c.finalize(w,top),'week not over');
 await warp(end+3601);
 await fails(()=>c.connect(pl[0]).finalize(w,top),'not owner');
 await fails(()=>c.finalize(w,[top[0],top[0]]),'duplicate winner');
 await fails(()=>c.finalize(w,[own.address]),'did not enter');
 await fails(()=>c.connect(pl[0]).refund(w),'no refund');
 await(await c.finalize(w,top)).wait();
 await fails(()=>c.finalize(w,top),'closed');
 assert.equal(await c.claimable(top[0]),ethers.parseEther('31.2'));   // 30% of 104
 assert.equal(await c.claimable(top[9]),ethers.parseEther('3.12'));
 assert.equal(await c.claimable(team.address),ethers.parseEther('26')); // 20% of 130
 const before=await p.getBalance(team.address);await(await c.connect(team).claim()).wait();assert(await p.getBalance(team.address)>before);
 await fails(()=>c.connect(team).claim(),'nothing to claim');
 for(let i=0;i<10;i++)await(await c.connect(pl[i]).claim()).wait();
 assert.equal(await p.getBalance(addr),0n);
 // fewer than 10 winners still pays out the full 80%
 const w2=await c.currentWeek();await enter(pl[0],await quote(pl[0]));await enter(pl[1],await quote(pl[1]));await warp(Number(await c.weekEnd(w2))+3601);
 await(await c.finalize(w2,[top[0],top[1]])).wait();assert.equal(await c.claimable(top[0])+await c.claimable(top[1]),ethers.parseEther('16'));
 // organiser never finalises: players take their money back
 const w3=await c.currentWeek();await enter(pl[2],await quote(pl[2]));await warp(Number(await c.weekEnd(w3))+14*86400+1);
 await fails(()=>c.finalize(w3,[top[2]]),'closed');await(await c.connect(pl[2]).refund(w3)).wait();await fails(()=>c.connect(pl[2]).refund(w3),'nothing paid');
 console.log('ALL CONTRACT TESTS PASSED ('+n+' rejection cases + payout math)');process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1)});
