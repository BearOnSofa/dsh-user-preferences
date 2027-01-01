import {installCreation} from './workspace.js';
import {readFileSync} from 'node:fs';
import z from '@deepseek-ai/schemastery';
import {readDoc,content} from './rules.js';
export const name='user-preferences';
export const inject=['systemPrompt','agentPresets','agents'];
export const Config=z.object({
  workspaceDefaults:z.string().default('{}').volatile(),
  presets:z.array(z.string()).default([]).volatile(),
  text:z.string().default(readFileSync(new URL('./prompt.md',import.meta.url),'utf8')).volatile(),
  document:z.string().default('').volatile(),
});
function activePreset(ctx,session) {
  if (!session) return;
  try {
    const agent=ctx.agents.get(session.id);
    if (agent) {
      const id=ctx.agentPresets.composedPreset(agent.ctx);
      if (id) return id;
    }
    return ctx.agentPresets.presetForSession(session) ?? session.header?.agentPreset;
  } catch { return undefined; }
}
export function apply(ctx,config) {
  ctx.inject(['sessionController','workspaceRegistry','permissionPresets','agents','agentDefaultModel','llm','sessionQuery','agentPresets'],child=>{installCreation(child,config)});
  let cache, last, oldText, oldIds;
  function current() {
    const raw=config.document.get(), text=config.text.get(), presets=config.presets.get();
    if (raw!==last || text!==oldText || presets!==oldIds) {
      last=raw; oldText=text; oldIds=presets;
      try { cache=readDoc({document:raw,text,presets}); }
      catch { cache=undefined; ctx.logger.warn('Work spec: invalid configuration, prompt disabled'); }
    }
    return cache;
  }
  ctx.systemPrompt.section({name,order:100,interpolate:false,text:({session}={})=>{
    const doc=current();
    return doc ? content(doc,activePreset(ctx,session)) : '';
  }});
  ctx.inject(['settings'], child=>{child.effect(()=>child.settings.configure({auto:false},ctx.fiber));});
}
