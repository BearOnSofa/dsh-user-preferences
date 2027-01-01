import { AsyncLocalStorage } from 'node:async_hooks';
import { isAbsolute } from 'node:path';

// DSH 0.4 moved the canonical workspace path into the default environment.
function mainPath(registry,w){
  return w.defaultEnvironmentId != null && registry.environments?.mainDirectory
    ? registry.environments.mainDirectory(w.defaultEnvironmentId) : w.path;
}
async function destination(registry,request){
  if(request.workspaceId!==undefined)return request.cwd===undefined?registry.get(request.workspaceId):undefined;
  if(typeof request.cwd!=='string'||!isAbsolute(request.cwd))return;
  try{
    if(registry.findByMainDirectory){
      const matches=await registry.findByMainDirectory(request.cwd);
      return matches.length===1?matches[0]:undefined;
    }
    return await registry.resolveByPath?.(request.cwd);
  }catch{return undefined}
}
// Never treat an observation error as proof that a session is new.
async function priorSession(ctx,id){
  if(!id)return null;
  const agent=ctx.agents.get(id);
  if(agent)return {preset:ctx.agentPresets.presetForSession(agent.session)??agent.session.header.agentPreset};
  try{
    const observation=await ctx.sessionQuery.observeSession(id);
    try{return {preset:observation.projections?.values?.agentPreset??observation.header.agentPreset,started:observation.events?.some(e=>e.type==='turn/start')}}
    finally{observation[Symbol.dispose]()}
  }catch(error){if(error?.code==='SESSION_QUERY_SESSION_NOT_FOUND')return null;throw error}
}
export function installCreation(ctx,config){
  const controller=ctx.sessionController, registry=ctx.workspaceRegistry;
  const original=Object.getPrototypeOf(controller)?.create;
  if(typeof original!=='function'||Object.hasOwn(controller,'create'))throw Error('Unsupported session.create service; refusing to replace an existing customization');
  // Track only startup events belonging to this exact invocation. A reserved
  // id alone cannot distinguish first delivery from a resumed or reused blank.
  const calls=new AsyncLocalStorage();
  ctx.on('agent/created',({agent,source})=>{
    if(source==='startup')calls.getStore()?.add(agent.id);
  },{global:true});
  async function create(request){
    const call=arg=>Reflect.apply(original,this,[arg]);
    if(!request)return call(request);
    const workspace=await destination(registry,request);
    if(!workspace)return call(request);
    const id=request.workspaceId??workspace.id;
    const records=JSON.parse(config.workspaceDefaults.get());
    const row=Object.hasOwn(records,id)?records[id]:undefined;
    if(!row||!row.path||mainPath(registry,workspace)!==row.path)return call(request);
    const prior=await priorSession(ctx,request.sessionId);
    let reuse=!!prior&&!prior.started;
    if(prior){
      const live=ctx.agents.get(request.sessionId);
      if(live){const b=ctx.agents.turnBoundaryOf(live.session);reuse=b.lastTurn===0&&b.openTurnStartSeq===null}
      if(request.workspaceId!==undefined&&!workspace.sessionIds.includes(request.sessionId))reuse=false;
      if(registry.archivedSessionIds?.includes(request.sessionId))reuse=false;
    }
    const preset=request.agentPreset??(reuse?prior.preset:row.agentPreset);
    const permission=row.permission;
    if(permission){
      if(!ctx.permissionPresets.catalog().defaultOptions.some(p=>p.value===permission))throw Error('工作区权限已不可用，请重新选择');
      ctx.permissionPresets.resolve(permission);
    }
    let selection;
    if(row.model||row.reasoningEffort){
      const g=ctx.agentDefaultModel.currentSelection();
      const provider=row.model?row.provider:g.provider, model=row.model||g.model;
      if(!provider||!model||!await ctx.llm.isModelInCatalog(provider,model))throw Error('工作区模型不可用，请重新选择');
      const levels=(await ctx.llm.resolveModelInfo(provider,model)).reasoning?.efforts??[];
      const effort=row.reasoningEffort||(levels.some(v=>v.id===g.reasoningEffort)?g.reasoningEffort:undefined);
      if(effort&&!levels.some(v=>v.id===effort))throw Error('工作区推理强度不可用，请重新选择');
      selection={provider,model,...(effort?{reasoningEffort:effort}:{})};
      await ctx.llm.resolveCallConfig(selection);
    }
    const started=new Set();
    const result=await calls.run(started,()=>call(preset?{...request,agentPreset:preset}:request));
    if(result.sessionId===request.sessionId&&(prior||!started.has(result.sessionId)))return result;
    const agent=ctx.agents.get(result.sessionId);
    const header=agent?.session.header;
    if(!header||header.origin||header.parentSession||header.isSeeded)return result;
    const current=registry.get(id);
    if(!current||mainPath(registry,current)!==row.path||header.cwd!==row.path)throw Error('无法确认新会话工作区');
    const boundary=ctx.agents.turnBoundaryOf(agent.session);
    if(boundary.lastTurn!==0||boundary.openTurnStartSeq!==null)return result;
    if(permission)ctx.permissionPresets.set(agent.session,permission);
    if(selection)agent.model.select(selection);
    return result;
  }
  ctx.effect(()=>{
    Object.defineProperty(controller,'create',{value:create,configurable:true,writable:true});
    return ()=>{if(Object.getOwnPropertyDescriptor(controller,'create')?.value===create)Reflect.deleteProperty(controller,'create');calls.disable()};
  });
}
