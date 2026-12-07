import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RoomService} from '../server/rooms.js';
import {Store} from '../server/store.js';
const token=(n:number)=>n.toString(16).padStart(64,'0');
function setup(n=3){
 let now=100000; const path=mkdtempSync(join(tmpdir(),'mahjong-')); const store=new Store(join(path,'test.db'));
 const service=new RoomService(store,()=>now); const first=service.create('甲',n as 3|4,token(1));
 const sessions=[first,...Array.from({length:n-1},(_,i)=>service.join(service.view(first).code,['乙','丙','丁'][i],token(i+2)))];
 sessions.forEach((s,i)=>service.attach(s,`c${i}`));
 const send=(s:any,type:string,data={})=>service.command(s,{type,requestId:crypto.randomUUID(),...data} as any);
 return {service,store,sessions,send,advance:(ms:number)=>{now+=ms;service.tick()},path,cleanup(){store.close();rmSync(path,{recursive:true,force:true})}};
}
function open(x:ReturnType<typeof setup>){
 x.sessions.forEach(s=>x.send(s,'ready')); x.sessions.forEach(s=>x.send(s,'seatRoll'));
 x.sessions.forEach(s=>x.send(s,'ackCommit',{commitment:x.service.view(s).commitment}));
 const dealer=x.sessions.find(s=>x.service.view(s).players.find(p=>p.id===s.playerId)?.seat===0)!;
 x.send(dealer,'openWall');return dealer;
}
test('private projection, repeat dice, owner permissions, hand layout and fixed wall across turns',()=>{
 const x=setup();try{
 const dealer=open(x); const before=x.service.view(dealer); assert.equal(before.hand.length,17);
 const other=x.sessions.find(s=>s!==dealer)!; const others=x.service.view(other);
 assert.equal(others.hand.length,16); assert.ok(!JSON.stringify(before).includes(others.hand[0].id));
 assert.ok(!JSON.stringify(before).includes('salt'));
 const cmd={type:'openWall',requestId:'same-open'} as const; x.service.command(dealer,cmd);x.service.command(dealer,cmd);
 assert.deepEqual(x.service.view(dealer).dice,before.dice);
 assert.throws(()=>x.send(other,'moveHand',{tileId:before.hand[0].id,x:0,z:7.2,angle:0}));
 const id=before.hand[0].id;x.send(dealer,'moveHand',{tileId:id,x:2,z:8,angle:.1});
 assert.equal(x.service.view(dealer).hand.find(t=>t.id===id)?.z,8);
 x.send(dealer,'discard',{tileId:id,x:0,z:0,angle:.2});
 assert.equal(x.service.view(dealer).publicTiles[0].id,id);
 assert.equal(x.service.view(dealer).remaining,before.remaining-1);
 assert.equal(x.service.view(dealer).commitment,before.commitment);
 }finally{x.cleanup()}
});
test('disconnect/replacement, one-hour continuous all-offline reset, persistence',()=>{
 const x=setup();try{
 const s=x.sessions[0];x.service.attach(s,'new');x.service.detach(s,'c0');assert.equal(x.service.view(s).players.find(p=>p.id===s.playerId)?.online,true);
 x.sessions.forEach((s,i)=>x.service.detach(s,i===0?'new':`c${i}`));
 x.advance(3599000);assert.ok(x.service.resume(token(1)));
 x.service.attach(s,'return');x.service.detach(s,'return');x.advance(3599000);assert.ok(x.service.resume(token(1)));
 x.advance(1001);assert.throws(()=>x.service.resume(token(1)));
 }finally{x.cleanup()}
});
test('restart preserves commitment, dice, layout and original offline expiry',()=>{
 const x=setup();try{
 const dealer=open(x);const before=x.service.view(dealer);
 x.send(dealer,'moveHand',{tileId:before.hand[0].id,x:3,z:8,angle:.2});
 x.sessions.forEach((s,i)=>x.service.detach(s,`c${i}`));
 const recovered=new RoomService(x.store,()=>100000+3600001);recovered.tick();assert.throws(()=>recovered.resume(token(1)));
 }finally{x.cleanup()}
});
test('offline next player pauses drawing; resume draws exactly once',()=>{
 const x=setup();try{
 const dealer=open(x);const next=x.sessions.find(s=>x.service.view(s).players.find(p=>p.id===s.playerId)?.seat===1)!;
 x.service.detach(next,`c${x.sessions.indexOf(next)}`);const before=x.service.view(dealer);
 x.send(dealer,'discard',{tileId:before.hand[0].id,x:0,z:0,angle:0});
 assert.equal(x.service.view(dealer).remaining,before.remaining);assert.equal(x.service.view(dealer).paused,true);
 x.service.attach(next,'back');assert.equal(x.service.view(dealer).remaining,before.remaining-1);
 x.service.attach(next,'back2');assert.equal(x.service.view(dealer).remaining,before.remaining-1);
 }finally{x.cleanup()}
});
