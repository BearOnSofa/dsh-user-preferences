import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {installCreation}=await import(pathToFileURL(path.resolve(process.argv[2]||'.','workspace.js')));
const dir=path.resolve('example');
const ws={id:'demo',defaultEnvironmentId:'env',sessionIds:[]};
const row={path:dir,provider:'demo',model:'flash',reasoningEffort:'off',agentPreset:'cordis',permission:'read-only'};
const active=new Map();let notify,dispose,lookups=0;
class Controller {
  async create(req){
    await Promise.resolve();const id=req.sessionId??'manual';
    if(!active.has(id)){
      const agent={id,session:{header:{cwd:dir,origin:id==='child'?'subagent':undefined},preset:req.agentPreset},model:{select(value){this.value=value}}};
      active.set(id,agent);ws.sessionIds.push(id);
      notify({agent,source:id==='restore'?'resume':'startup'});
    }
    return {sessionId:id};
  }
}
const c=new Controller();
const ctx={sessionController:c,on:(name,f)=>{assert.equal(name,'agent/created');notify=f},effect:f=>{dispose=f()},
 workspaceRegistry:{get:id=>id===ws.id?ws:undefined,environments:{mainDirectory:()=>dir},findByMainDirectory:async p=>p===dir?[ws]:[]},
 agents:{get:id=>active.get(id),turnBoundaryOf:s=>({lastTurn:0,openTurnStartSeq:null})},agentPresets:{presetForSession:s=>s.preset},
 sessionQuery:{async observeSession(id){lookups++;if(id==='error')throw Error('storage unavailable');throw Object.assign(Error('missing'),{code:'SESSION_QUERY_SESSION_NOT_FOUND'})}},
 permissionPresets:{catalog:()=>({defaultOptions:[{value:'read-only'}]}),resolve(){},set(s,p){s.permission=p}},
 agentDefaultModel:{currentSelection:()=>({provider:'global',model:'other',reasoningEffort:'high'})},
 llm:{isModelInCatalog:()=>true,resolveModelInfo:()=>({reasoning:{efforts:[{id:'off'}]}}),resolveCallConfig:async()=>{}}};
installCreation(ctx,{workspaceDefaults:{get:()=>JSON.stringify({demo:row})}});
const run=(sessionId,options={workspaceId:'demo'})=>c.create({sessionId,...options});
await Promise.all([run('new'),run('once',{workspaceId:'demo',agentPreset:'chat'}),run('restore'),run('child'),run('dir',{cwd:dir}),run('nested',{cwd:path.join(dir,'child')})]);
for(const id of ['new','once','dir']){assert.equal(active.get(id).model.value.reasoningEffort,'off');assert.equal(active.get(id).session.permission,'read-only')}
assert.equal(active.get('once').session.preset,'chat');assert.equal(active.get('new').session.preset,'cordis');
for(const id of ['restore','child','nested'])assert.equal(active.get(id).model.value,undefined);
active.get('once').model.value='manual';await run('once');assert.equal(active.get('once').model.value,'manual');
await assert.rejects(run('error'),/storage unavailable/);assert(!active.has('error'));
ctx.workspaceRegistry.findByMainDirectory=async()=>[ws,ws];await run('ambiguous',{cwd:dir});assert.equal(active.get('ambiguous').session.permission,undefined);
delete ws.defaultEnvironmentId;ws.path=dir;delete ctx.workspaceRegistry.findByMainDirectory;ctx.workspaceRegistry.resolveByPath=async()=>ws;await run('old',{cwd:dir});assert.equal(active.get('old').model.value.model,'flash');
const before=lookups;dispose();await run('uninstalled');assert.equal(before,lookups);assert.equal(active.get('uninstalled').session.permission,undefined);
console.log('PASS: reserved IDs, explicit preset, isolation, old and new paths, ambiguity, errors, disposal');
