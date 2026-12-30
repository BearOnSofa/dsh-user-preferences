// Only the web session creation entry knows the requested workspace and explicit preset.
// Keep its receiver, access checks, existing session reuse and restoration semantics.
export function installCreation(ctx,config){
  const controller=ctx.sessionController;
  const original=Object.getPrototypeOf(controller)?.create;
  if(typeof original!=='function'||Object.hasOwn(controller,'create'))throw Error('Unsupported session.create service; refusing to replace an existing customization');
  async function create(request){
    const call=arg=>Reflect.apply(original,this,[arg]);
    const id=request?.workspaceId;
    if(!id||request.cwd!==undefined)return call(request);
    const records=JSON.parse(config.workspaceDefaults.get());
    const row=Object.hasOwn(records,id)?records[id]:undefined;
    if(!row)return call(request);
    const workspace=ctx.workspaceRegistry.get(id);
    if(!workspace||workspace.path!==row.path)return call(request);
    const preset=request.agentPreset??row.agentPreset;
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
    // The native controller records the requested preset before publication. Never
    // rewrite an explicit choice, or reconfigure a reused blank with a manual choice.
    const result=await call(preset?{...request,agentPreset:preset}:request);
    if(result.sessionId===request.sessionId)return result;
    const agent=ctx.agents.get(result.sessionId);
    if(!agent||agent.session.header.origin||agent.session.header.parentSession||agent.session.header.cwd!==workspace.path)throw Error('无法确认新会话工作区');
    const boundary=ctx.agents.turnBoundaryOf(agent.session);
    if(boundary.lastTurn!==0||boundary.openTurnStartSeq!==null)throw Error('会话已开始，未修改其设置');
    if(permission)ctx.permissionPresets.set(agent.session,permission);
    if(selection)agent.model.select(selection);
    return result;
  }
  ctx.effect(()=>{
    Object.defineProperty(controller,'create',{value:create,configurable:true,writable:true});
    return ()=>{if(Object.getOwnPropertyDescriptor(controller,'create')?.value===create)Reflect.deleteProperty(controller,'create')};
  });
}
