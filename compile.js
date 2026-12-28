// builds contracts/artifact.js (used by tournament-admin.html)
const solc=require('solc'),fs=require('fs');
const out=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:{'c.sol':{content:fs.readFileSync(__dirname+'/contracts/MetaCatTournament.sol','utf8')}},settings:{optimizer:{enabled:true,runs:200},evmVersion:'paris',outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}})));
const errs=(out.errors||[]).filter(e=>e.severity==='error');if(errs.length)throw new Error(errs.map(e=>e.formattedMessage).join('\n'));
const c=out.contracts['c.sol'].MetaCatTournament,a={abi:c.abi,bytecode:'0x'+c.evm.bytecode.object};
fs.writeFileSync(__dirname+'/contracts/artifact.js','window.MC_ARTIFACT='+JSON.stringify(a)+';');
module.exports=a;
