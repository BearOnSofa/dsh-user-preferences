window.__ModuleLoader__.load({
  id: 'dsh-user-preferences',
  factory(require) {
// Host and editor share this lossless section parser. Offsets are UTF-16 indices.
function sections(text){
  const list=[];let fence=null;
  for(const line of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)){
    const body=line[0].replace(/[\r\n]+$/,'');
    if(fence){
      const closing=/^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(body);
      if(closing&&closing[1][0]===fence[0]&&closing[1].length>=fence.length)fence=null;
      continue;
    }
    const opening=/^ {0,3}(`{3,}|~{3,})/.exec(body);
    if(opening){fence=opening[1];continue}
    const m=/^ {0,3}##[ \t]+(.+)$/.exec(body);
    if(!m)continue;
    const title=m[1].replace(/[ \t]+#+[ \t]*$/,'').trim();if(!title)continue;
    if(list.length)list.at(-1).end=line.index;
    list.push({title,start:line.index,end:text.length});
  }
  return list;
}
function verifyText(text){
  if(typeof text!=='string'||text.length>200000)throw Error('全文需为不超过 20 万字符的文本');
  const titles=sections(text).map(x=>x.title);
  if(titles.length>300)throw Error('最多支持 300 个小标题');
  if(new Set(titles).size!==titles.length)throw Error('存在同名二级标题，请先在全文中区分名称');
  return titles;
}
function replacePart(text,part,value){
  const tail=text.slice(part.end);
  return text.slice(0,part.start)+value+(tail&&value&&!/[\r\n]$/.test(value)?(text.includes('\r\n')?'\r\n':'\n'):'')+tail;
}
function readDoc(value){
  const d=value?.document?JSON.parse(value.document):null;
  if(!d||d.version===2){
    const text=d?d.rules.map(r=>r.text).join('\n\n'):value?.text??'';
    return {version:4,text,assign:{},history:[]};
  }
  if(d.version!==4||typeof d.text!=='string'||!Array.isArray(d.history)||!d.assign||typeof d.assign!=='object'||Array.isArray(d.assign))throw Error('提示词数据格式不正确');
  return d;
}
function importBody(raw){
  const obj=JSON.parse(raw);
  if(obj?.version===4 && typeof obj.text==='string')return obj.text;
  if(obj?.version===2)return readDoc({document:raw}).text;
  throw Error('请选择本插件导出的正文文件');
}
function chosen(doc,id){return Object.hasOwn(doc.assign,id)?doc.assign[id]:[]}
function content(doc,id){
  if(!id)return '';
  const pick=chosen(doc,id);
  if(pick==='*')return doc.text;
  if(!Array.isArray(pick)||!pick.length)return '';
  const wanted=new Set(pick);
  return sections(doc.text).filter(s=>wanted.has(s.title)).map(s=>doc.text.slice(s.start,s.end)).join('');
}
function selectFor(doc,id,pick){
  const titles=verifyText(doc.text);
  const assign={...doc.assign};
  if(pick==='*')assign[id]='*';
  else {
    const selected=titles.filter(t=>pick.includes(t));
    if(!selected.length)delete assign[id];
    else assign[id]=selected.length===titles.length?'*':selected;
  }
  return {...doc,assign};
}
function editText(doc,text,rename){
  const names=verifyText(text),assign={};
  for(const [id,pick] of Object.entries(doc.assign)){
    if(pick==='*'){assign[id]='*';continue}
    const kept=new Set(pick.map(t=>t===rename?.from?rename.to:t));
    const current=names.filter(t=>kept.has(t));
    if(current.length)assign[id]=current;
  }
  const history=doc.history.slice(0,4);
  if(text!==doc.text||!history.length)history.unshift({at:new Date().toISOString(),text});
  while(history.length>1&&JSON.stringify(history).length>360000)history.pop();
  return {...doc,text,assign,history};
}
function historyDate(at){
  const date=new Date(at);
  if(!Number.isFinite(date.getTime()))return '日期未知';
  const pad=n=>String(n).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
function markdownFile(item,draft=false){
  const date=historyDate(item.at);
  const filename=(draft?'提示词草稿_':'提示词_')+date.replace(' ','_').replace(/:/g,'-')+'.md';
  const body=(draft?'导出日期：':'修改日期：')+date+'\n\n---\n\n'+item.text;
  return {filename,blob:new Blob([body],{type:'text/markdown;charset=utf-8'})};
}
function effortLabel(id){
  const labels={default:'默认强度',auto:'默认强度',off:'关闭推理',none:'关闭推理',disabled:'关闭推理',minimal:'极低推理',low:'低推理',medium:'中推理',high:'高推理',xhigh:'极高推理',max:'最高推理'};
  return Object.hasOwn(labels,id)?labels[id]:id;
}
function internalPreset(id){return /-child-[0-9a-f]{10}$/i.test(id)}
function makeDefaults(ctx,R){
  const h=R.createElement;
  const forms=['agent-default-model','agent-preset-registry','permission'].map(ns=>ctx.configForms.get(ns));
  const useForm=forms.map(form=>{
    const subscribe=f=>form.subscribe(f), snapshot=()=>form.getSnapshot();
    return ()=>R.useSyncExternalStore(subscribe,snapshot);
  });
  const presetNames=new Map(Object.entries({standard:'标准模式',chat:'聊天模式',cordis:'创造模式',ptc:'PTC 模式',minimal:'极简模式'}));
  const permissionNames=new Map(Object.entries({'read-only':'只读','workspace-write':'工作区写入','danger-full-access':'完全访问',auto:'自动审核'}));
  function permissions(rows){return rows.map(p=>({id:p.value,label:permissionNames.get(p.value)||p.name||p.value}))}
  const listeners=new Set();
  let epoch=0, catalog={models:[],presets:[],permissions:[],sessionPermissions:[],loading:true,errors:[]};
  function publish(value){catalog=value;for(const fn of listeners)fn()}
  async function refresh(){
    const request=++epoch;
    publish({...catalog,loading:true});
    const jobs=[()=>ctx.remote.models.catalog(),()=>ctx.remote.agentPresets.list(),()=>ctx.remote.permissionPresets.catalog()];
    const results=await Promise.allSettled(jobs.map(async get=>{const result=await get();if(!result.ok)throw Error(result.error?.code);return result.value}));
    if(request!==epoch)return;
    const [m,a,p]=results.map(r=>r.status==='fulfilled'?r.value:null);
    const errors=results.flatMap((r,i)=>r.status==='rejected'?[['模型','Agent 预设','权限'][i]+'列表加载失败']:[]);
    if(m?.failures?.length)errors.push('部分模型供应商不可用');
    const models=(m?.groups||[]).flatMap(g=>g.models.map(v=>({provider:g.id,id:v.id,label:(g.name||g.id)+' · '+(v.name||v.id),efforts:(v.reasoning?.efforts||[]).map(e=>e.id)})));
    const presets=(a?.presets||[]).filter(v=>!v.broken&&!internalPreset(v.id)).map(v=>({id:v.id,label:presetNames.get(v.id)||v.name||v.id}));
    publish({models,presets,permissions:permissions(p?.defaultOptions||[]),sessionPermissions:permissions(p?.options||[]),loading:false,errors,
      modelDefault:m?.default,presetDefault:a?.presets?.find(v=>v.isDefault)?.id,permissionDefault:p?.defaultPreset});
  }
  const subscribe=f=>{listeners.add(f);if(listeners.size===1&&!catalog.models.length)void refresh();return ()=>listeners.delete(f)};
  const snapshot=()=>catalog;
  const invalidate=()=>{if(listeners.size)void refresh();else catalog={...catalog,models:[],loading:true}};
  for(const event of ['llm/adapters-updated','llm/models-updated','permission-presets/catalog-changed','credentials/record-updated','credentials/reference-updated'])ctx.remote.$on(event,invalidate);
  ctx.on('connection/reset',invalidate);
  function useOptions(){
    const m=useForm[0](), a=useForm[1](), p=useForm[2]();
    const c=R.useSyncExternalStore(subscribe,snapshot);
    return R.useMemo(()=>{
      const model=m.value??c.modelDefault;
      return {...c,refresh,snapshots:[m,a,p],global:{provider:model?.provider??'',model:model?.model??'',reasoningEffort:model?.reasoningEffort??'',agentPreset:a.value?.selectedDefault??c.presetDefault??'',permission:p.value?.defaultPreset??c.permissionDefault??''}};
    },[c,m,a,p]);
  }
  const key=(provider,id)=>JSON.stringify([provider,id]);
  const set=(field,value)=>({op:'set',path:[field],value});
  function GlobalGroup({index,options:o,title}){
    const s=o.snapshots[index], form=forms[index], g=o.global;
    const [draft,edit]=R.useState(null), [busy,wait]=R.useState(false), [msg,note]=R.useState('');
    const current=index===0?key(g.provider,g.model):index===1?g.agentPreset:g.permission;
    const value=draft?.value??current, effort=draft?.effort??g.reasoningEffort;
    const rows=index===0?o.models.map(v=>({...v,id:key(v.provider,v.id)})):index===1?o.presets:o.permissions;
    const selected=rows.find(v=>v.id===value);
    const stale=draft&&(draft.rev!==s.revision||draft.source!==JSON.stringify(s.value));
    const changed=value!==current||index===0&&effort!==g.reasoningEffort;
    const blocked=busy||o.loading||!s.writable||s.status!=='ready'||s.revision===undefined;
    const valid=selected&&(index!==0||!effort||selected.efforts.includes(effort));
    function change(next,level){
      note('');edit({value:next,effort:level,rev:draft?.rev??s.revision,source:draft?.source??JSON.stringify(s.value)});
    }
    async function save(){
      if(blocked||!draft||!changed||!valid||stale)return;
      if(index===2){
        const warning=value==='danger-full-access'?'\n完全访问允许不经审批读写工作区以外的文件。':'';
        if(!window.confirm('将全局默认权限改为「'+selected.label+'」？所有继承全局权限的新会话都会受到影响。'+warning))return;
      }
      const ops=[];
      if(index===0){
        const [provider,model]=JSON.parse(value);
        if(provider!==g.provider)ops.push(set('provider',provider));
        if(model!==g.model)ops.push(set('model',model));
        if(effort!==g.reasoningEffort)ops.push(effort?set('reasoningEffort',effort):{op:'unset',path:['reasoningEffort']});
      }else ops.push(set(index===1?'selectedDefault':'defaultPreset',value));
      wait(true);note('');
      try{
        const before=form.getSnapshot();
        if(before.revision!==draft.rev||JSON.stringify(before.value)!==draft.source||!await form.mutate(ops,draft.rev))throw Error();
        const saved=form.getSnapshot().value;
        const same=index===0?saved&&key(saved.provider,saved.model)===value&&(saved.reasoningEffort??'')===effort:saved?.[index===1?'selectedDefault':'defaultPreset']===value;
        edit(null);note(same?'已保存':'已提交，但实际值与选择不同，请检查继承设置。');
      }catch{note('保存未获确认，请重新核对当前设置。')}finally{wait(false)}
    }
    const input=(name,choices,chosen,onChange,disabled=false)=>h('label',null,name,
      h('select',{value:chosen,disabled:blocked||disabled,onChange:e=>onChange(e.target.value)},
        !choices.some(x=>x.id===chosen)&&h('option',{disabled:true,value:chosen},chosen?(index===0&&name===title?JSON.parse(chosen).join(' · '):chosen)+'（不可用）':'未设置'),
        choices.map(x=>h('option',{key:x.id,value:x.id},x.label))));
    return h('section',null,input(title,rows,value,next=>change(next,next===current?g.reasoningEffort:'')),
      index===0&&input('推理强度',[{id:'',label:'默认强度'},...(selected?.efforts||[]).map(id=>({id,label:effortLabel(id)}))],effort,next=>change(value,next),!selected||!selected.efforts.length&&!effort),
      (draft||msg||!s.writable)&&h('div',null,h('span',{role:'status'},stale?'设置已变更，请重新加载。':msg||(s.status==='unavailable'?'此项不可用':!s.writable?'只读':changed?'尚未保存':'')),
        draft&&h('button',{type:'button',disabled:busy,onClick:()=>{edit(null);note('')}},stale?'加载最新':'取消'),
        draft&&h('button',{type:'button',disabled:blocked||!changed||!valid||!!stale,onClick:save},busy?'保存中…':index===0?'保存模型和推理强度':'保存'+title)));
  }
  function Global(){
    const options=useOptions();
    return h('div',{className:'sws-global'},h('style',null,`
.sws-global{color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.6;min-width:0}
.sws-global p,.sws-global span{font-size:12px;color:var(--dsw-alias-label-secondary)}
.sws-global section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,208px),1fr));gap:12px;padding:16px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}
.sws-global label{display:grid;gap:5px;min-width:0}.sws-global section>div{grid-column:1/-1;display:flex;align-items:center;gap:8px;flex-wrap:wrap}.sws-global span{flex:1 1 80px}
.sws-global :is(button,select){font:inherit;color:inherit;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:6px 10px;min-width:0;max-width:100%;cursor:pointer}.sws-global select{width:100%}
.sws-global section button:last-child{color:var(--dsw-alias-label-primary-foreground);background:var(--dsw-alias-button-primary-fill)}.sws-global :disabled{opacity:.55;cursor:not-allowed}.sws-global :focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}
`),h('p',null,'修改与DSH全局设置同步，仅对新对话起效。'),
      options.loading&&h('p',{role:'status'},'正在加载可用选项…'),
      options.errors.length>0&&h('p',{role:'alert'},options.errors.join('；')),
      ['默认模型','Agent 预设','默认权限'].map((title,index)=>h(GlobalGroup,{key:index,index,title,options})),h('button',{className:'link',disabled:options.loading,onClick:refresh},'刷新可用选项'));
  }
  function readOptions(){
    const [m,a,p]=forms.map(f=>f.getSnapshot().value);
    const model=m??catalog.modelDefault;
    return {...catalog,global:{provider:model?.provider??'',model:model?.model??'',reasoningEffort:model?.reasoningEffort??'',agentPreset:a?.selectedDefault??catalog.presetDefault??'',permission:p?.defaultPreset??catalog.permissionDefault??''}};
  }
  return {useOptions,Global,readOptions};
}

function makeWorkspaceUI(ctx,R,form,PromptPage){
 const h=R.createElement, {Global,useOptions,readOptions}=makeDefaults(ctx,R);
 const get=()=>form.getSnapshot(), watch=fn=>form.subscribe(fn), list=ctx.workspaces.list;
 const key=r=>r?.model?JSON.stringify([r.provider,r.model]):'';
 const inherited='跟随全局';
 const css=`.sws3{font:inherit;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6;min-width:0;overflow-wrap:anywhere}.sws3 *{box-sizing:border-box;min-width:0}.sws3 :is(button,input,select){font:inherit;color:inherit;max-width:100%;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:6px 10px}.sws3 :is(button,summary,select){cursor:pointer}.sws3 :is(input,select){width:100%}.sws3 :is(button,summary):hover{background:var(--dsw-alias-bg-layer-2)}.sws3 :disabled{opacity:.5;cursor:not-allowed}.sws3 :focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}.sws3 .swcard{padding:14px 16px;margin:12px 0;border:1px solid var(--dsw-alias-border-l2);border-radius:14px}.sws3 .swrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.sws3 small,.sws3 p{color:var(--dsw-alias-label-secondary);font-size:12px}.sws3 p{margin:5px 0 12px}.sws3 .swfields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,218px),1fr));gap:12px 16px;margin:14px 0}.sws3 .swfields label{display:grid;gap:5px}.sws3 .swmain{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}.sws3 .link{border:0;color:var(--dsw-alias-brand-primary);padding-left:0}.sws3 .swheading{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:none;border:0;padding:0;flex-wrap:wrap}.sws3 .swheading b{font-size:15px}.sws3 .swheading small{flex:1;text-align:right}.sws3 .swheading em{font-size:12px;font-style:normal;color:var(--dsw-alias-brand-primary)}.sws3 .swtabs{display:flex;gap:22px;margin-bottom:16px;border-bottom:1px solid var(--dsw-alias-border-l2)}.sws3 .swtabs button{border:0;background:none;border-radius:0;padding:6px 0 10px;color:var(--dsw-alias-label-secondary)}.sws3 .swtabs button[aria-pressed=true]{font-weight:600;color:inherit;border-bottom:2px solid currentColor}.sws3 .error{color:var(--dsw-alias-state-error-primary)}.sws3 summary{font-weight:600}.sws3 .swrow span{flex:1 1 70px;font-size:12px}
.sws3 .swtabs{display:grid;grid-template-columns:repeat(2,1fr);gap:4px;background:var(--dsw-alias-bg-layer-2);padding:4px;border:0;border-radius:12px;margin:2px 0 20px}
.sws3 .swtabs button{padding:7px 2px;border-radius:9px;font-size:13px;line-height:20px}
.sws3 .swtabs button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1);box-shadow:0 1px 4px var(--dsw-alias-border-l1);border:0;color:var(--dsw-alias-label-primary)}
.sws3 .swheading small{display:block;text-align:left;margin-top:4px}.sws3 .swheading .up-grow{flex:1 1 0;min-width:0;color:var(--dsw-alias-label-primary)}
.sws3 .swheading em,.sws3 .up-tag{margin-left:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);padding:2px 6px;border-radius:5px}
.sws3 .swheading .up-summary{display:flex;flex-wrap:wrap;gap:3px 16px;line-height:1.7}
.sws3 .up-summary>span{color:var(--dsw-alias-label-primary);font-size:12px}.sws3 .up-summary>span span{color:var(--dsw-alias-label-secondary);font-size:12px}
.sws3 .up-global{background:var(--dsw-alias-bg-layer-2);margin-top:0}.sws3 .up-global .swheading{background:transparent}
.sws3 .up-grow{flex:1}.sws3 .up-line{display:flex;justify-content:space-between;align-items:center;gap:4px;flex-wrap:wrap;font-size:13px}.sws3 .up-field{display:flex;flex-direction:column;gap:6px}
.sws3 .swrow{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px}.sws3 .swfields{margin:17px 0;align-items:start}
.sws3 .sws-global label{font-size:14px;font-weight:500}.sws3 .sws-global select{font-weight:400}.sws3 .sws-global section{padding:18px 0}.sws3 .sws-global>.link{margin-top:12px;border:0;padding-left:0;color:var(--dsw-alias-brand-primary)}
.sws3 .sws-global section button:only-of-type,.sws3 .sws-global section button:first-of-type:not(:last-child){background:transparent;color:inherit}
.sws3 .up-titlebar .up-buttons{display:flex;gap:8px;margin-left:auto;align-items:center;flex-wrap:wrap;justify-content:flex-end}.sws3 .up-buttons button{padding:5px 12px;font-size:13px}.sws3 .swrow .up-note:empty{display:none}.sws3 .up-buttons .swmain{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:transparent}.sws3 .up-buttons .swmain:hover{background:var(--dsw-alias-button-primary-hover)}

.sws3 .swcard{margin:8px 0;padding:10px 14px;border-radius:10px;container-type:inline-size}
.sws3 .swheading,.sws3 .swheading .up-grow{display:flex;flex-wrap:nowrap;gap:8px;align-items:center;min-height:25px}
.sws3 .swheading b{max-width:32%;font-size:14px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;flex:none}
.sws3 .swheading em{flex:none;margin:0;font-size:11px;padding:1px 5px}.sws3 .swheading>span[aria-label]{flex:none;font-size:16px;color:var(--dsw-alias-label-secondary)}
.sws3 .swheading .up-path{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0;text-align:left}
.sws3 .swheading .up-summary{display:flex;justify-content:flex-start;gap:0;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin;white-space:nowrap;margin:0 0 0 auto;flex:0 1 auto}
.sws3 .swheading .up-summary>span{color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;overflow:hidden;flex:0 0 auto;font-size:13px}
.sws3 .swheading .up-summary>span:first-child{flex:none}.sws3 .up-summary>span+span:before{content:'·';padding:0 8px}
.sws3 .swfields,.sws3 .sws-global section{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin:10px 0;padding:0;border:0}
.sws3 .swfields .up-field,.sws3 .sws-global section label{display:grid;grid-template-columns:clamp(82px,24%,148px) minmax(0,1fr);align-items:center;gap:8px;font-size:13px}
.sws3 .up-line strong{font-weight:500}.sws3 .swfields select,.sws3 .sws-global select{width:100%;font-size:13px;height:34px;padding:4px 9px;text-overflow:ellipsis}
.sws3 .swrow{padding-top:8px}.sws3 .swrow .up-note{font-size:12px;color:var(--dsw-alias-label-secondary)}.sws3 .swrow .link{font-size:12px}.sws3 .swrow .link{padding-block:1px}.sws3 .sws-global>.link{margin-top:0}
@container (max-width:465px){.sws3 .swheading .up-summary{overflow-x:auto;justify-content:flex-start;flex:0 1 auto;margin-left:auto}.sws3 .swheading .up-summary>span:first-child{flex:none}.sws3 .up-summary>span+span:before{padding:0 4px}.sws3 .swheading .up-summary>span{font-size:12px}.sws3 .swheading b{max-width:30%}}

.sws3 .swheading .up-summary{display:grid;height:42px;align-content:center;grid-template-columns:minmax(0,1fr);gap:2px;text-align:right;overflow:hidden;flex:1 1 0;line-height:1.5}
.sws3 .swheading .up-summary>span:first-child{font-weight:500;color:var(--dsw-alias-label-primary)}
.sws3 .swheading .up-summary>span+span:before{content:none}.sws3 .swheading .up-summary>span+span{font-size:12px}
.sws3 .swfields,.sws3 .sws-global{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 18px;align-items:start}
.sws3 .sws-global section{display:block;padding:0;margin:0}.sws3 .sws-global section:first-of-type{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-column:1/-1;gap:10px 18px}
.sws3 .sws-global>p,.sws3 .sws-global>.link{grid-column:1/-1;margin:0;justify-self:start}.sws3 .sws-global section>div{margin-top:5px}
.sws3 .swfields .up-field,.sws3 .sws-global section label{grid-template-columns:74px minmax(0,1fr);gap:6px}.sws3 .swfields select,.sws3 .sws-global select{padding-inline:5px}
.sws3{container-type:inline-size}@container (max-width:510px){.sws3 .swfields .up-field,.sws3 .sws-global section label{grid-template-columns:minmax(0,1fr);gap:3px}.sws3 .swfields,.sws3 .sws-global{gap:9px}.sws3 .swheading .up-summary{overflow-x:auto;grid-template-columns:max-content;justify-content:safe end}}

.sws3 .up-titlebar{display:flex;align-items:center;gap:9px;flex-wrap:nowrap}
.sws3 .up-titlebar .swheading{flex:1 1 auto;width:auto;min-width:0}
.sws3 .up-titlebar .swheading b{max-width:55%}
.sws3 .up-titlebar .up-buttons{flex:none;flex-wrap:nowrap}
.sws3 .up-titlebar .up-collapse{flex:none;padding:4px;border:0;background:none;font-size:16px}
.sws3 .up-titlebar+.swfields{margin:12px 0 2px}
.sws3 .up-titlebar~small[role=status]{display:block;margin-top:6px}
@container (max-width:450px){.sws3 .up-buttons small{display:none}.sws3 .up-titlebar{gap:4px}.sws3 .up-titlebar .up-buttons{gap:4px}.sws3 .up-buttons button{padding:5px 7px;font-size:12px}.sws3 .up-titlebar .swheading b{max-width:100%}.sws3 .up-titlebar .swheading em{display:none}}
@container (max-width:340px){.sws3 .up-titlebar .up-path{display:none}.sws3 .up-titlebar .up-grow{gap:0}.sws3 .up-buttons button{padding-inline:4px}}
`;
 function data(s){const doc=JSON.parse(s.value?.workspaceDefaults||'{}');if(!doc||Array.isArray(doc)||typeof doc!=='object')throw Error('工作区配置损坏');return doc}
 function own(s,w){const v=data(s)[w.workspaceId];return v?.path===w.path?v:{}}
 function fields(v,o){
   const g=o.global, model=o.models.find(m=>key(v.model?v:g)===JSON.stringify([m.provider,m.id]));
   const levels=(model?.efforts||[]).map(id=>({id,label:effortLabel(id)}));
   const rows=[['model','默认模型',o.models.map(m=>({id:JSON.stringify([m.provider,m.id]),label:m.label,provider:m.provider})),key(v)],['reasoningEffort','推理强度',levels,v.reasoningEffort],['agentPreset','Agent 预设',o.presets,v.agentPreset],['permission','默认权限',o.permissions,v.permission]];
   return rows.map(([field,title,options,value=''])=>{
     const choices=[{id:'',label:inherited},...options];
     const found=choices.find(x=>x.id===value);
     if(!found)choices.push({id:value,label:value+'（不可用）',disabled:true});
     return {field,title,value,choices,valid:!!found,label:found?.label||'不可用'};
   });
 }
 function change(v,k,x){const next={...v};if(k==='model'){delete next.provider;delete next.model;if(x)[next.provider,next.model]=JSON.parse(x);
    const o=readOptions(),target=next.model?next:o.global;
    if(!o.models.find(m=>JSON.stringify([m.provider,m.id])===key(target))?.efforts.includes(v.reasoningEffort))delete next.reasoningEffort}else if(x)next[k]=x;else delete next[k];return next}
 const changed=(a,b)=>JSON.stringify(a)!==JSON.stringify(b);
 async function save(w,initial,next){
   const s=get(), id=w.workspaceId, prev=own(initial,w), now=own(s,w);
   if(!s.writable||s.status!=='ready'||s.revision===undefined||changed(prev,now)||!list.getSnapshot().items.some(a=>a.workspaceId===id&&a.path===w.path))throw Error('工作区配置已变更，请重新加载');
   const opts=readOptions();
   if(Object.keys(next).length&&fields(next,opts).some(f=>!f.valid))throw Error('选项已不可用，请重新选择');
   if(prev.reasoningEffort&&!next.reasoningEffort&&key(prev)!==key(next)&&!window.confirm('切换后推理强度将恢复为默认值，继续？'))return false;
   if(prev.permission!==next.permission){
     const target=next.permission||opts.global.permission;
     const title=opts.permissions.find(x=>x.id===target)?.label||target;
     if(!window.confirm(`确认「${w.title}」的新对话使用${next.permission?'':'全局默认权限：'}${title}？`+(target==='danger-full-access'?'\n完全访问可读写工作区以外的文件，且可能无需逐次审批。':'')))return false;
   }
   const doc=data(s);const record={...next};delete record.path;
   if(Object.keys(record).length)doc[id]={...record,path:w.path};else delete doc[id];
   const value=JSON.stringify(doc);
   if(!await form.mutate([{op:'set',path:['workspaceDefaults'],value}],s.revision)||get().value.workspaceDefaults!==value)throw Error('保存未确认，请重新加载。');
   return true;
 }


 function summary(v,o,globalCard=false){
   if(!globalCard&&!v.model&&!v.reasoningEffort&&!v.agentPreset&&!v.permission)return h('small',{className:'up-summary'},h('span',null,inherited));
   if(o.loading&&!o.models.length)return h('small',null,'正在读取预设…');
   const parts=fields(globalCard?o.global:v,o).map(f=>{
     const value=globalCard&&!f.value?(f.field==='reasoningEffort'?'默认强度':'未设置'):f.label;
     return {id:f.field,full:f.title+'：'+value,short:value};
   });
   const detail=parts.map(p=>p.full).join(' / ');
   return h('small',{className:'up-summary',title:detail,'aria-label':detail},h('span',null,parts[0].short),h('span',null,parts.slice(1).map(p=>p.short).join(' · ')));
 }
 function Card({w,active,expanded,toggle}){
   const s=R.useSyncExternalStore(watch,get),o=useOptions();
   const [draft,edit]=R.useState(null);


   const open=expanded,[busy,lock]=R.useState(false),[msg,note]=R.useState('');
   if(s.status!=='ready')return h('p',null,'正在读取工作区配置…');
   const saved=own(s,w),v=draft?.v||saved, fs=fields(v,o),stale=draft&&changed(own(draft.base,w),saved), disabled=busy||!s.writable;
   const update=next=>{edit(fields(saved,o).every((f,i)=>f.value===fields(next,o)[i].value)?null:{base:draft?.base||s,v:next});note('')};
   async function commit(){lock(true);try{if(await save(w,draft.base,v)){edit(null);note('已保存')}}catch(e){note(e.message)}finally{lock(false)}}
   const overrides=fs.filter(f=>f.value);
   const canSave=!!draft&&!disabled&&!stale&&!o.loading&&fs.every(f=>f.valid);
   const status=stale?'此工作区已在其他窗口修改，请取消后重试':msg||(!s.writable?'只读':'');

   function field(f){

     const options=f.choices;
     return h('div',{key:f.field,className:'up-field'},
      h('div',{className:'up-line'},h('strong',null,f.title)),
      h('select',{'aria-label':f.title,title:f.label,value:f.value,disabled:disabled||o.loading,onChange:e=>update(change(v,f.field,e.target.value))},options.map(x=>h('option',{key:x.id,value:x.id,disabled:x.disabled,title:x.label},x.label))));

   }
   const actions=open&&h('div',{className:'up-buttons'},
        status==='已保存'&&h('small',{role:'status'},'已保存'),
        h('button',{type:'button',disabled:disabled||!!stale||!overrides.length,onClick:()=>update({})},'恢复默认'),
        h('button',{type:'button',disabled:busy||!draft,onClick:()=>{edit(null);note('')}},'取消'),
        h('button',{type:'button',className:canSave?'swmain':'',disabled:!canSave,onClick:commit},busy?'保存中…':'保存'));
   const heading=h('span',{className:'up-grow'},h('b',{title:w.title||w.path},w.title||w.path),active&&h('em',null,'当前'),open?h('small',{className:'up-path',title:w.path},w.path):summary(saved,o));
   return h('article',{className:'swcard'},
     !open?h('button',{type:'button',className:'swheading','aria-expanded':false,onClick:toggle},heading,draft&&h('em',null,'未保存'),h('span',{'aria-label':'修改'},'⌄')):
     h(R.Fragment,null,
       h('div',{className:'up-titlebar'},
         h('button',{type:'button',className:'swheading','aria-expanded':true,onClick:toggle},heading),
         actions,
         h('button',{type:'button',className:'up-collapse','aria-label':'收起'+w.title,'aria-expanded':true,onClick:toggle},'⌃')),
       h('div',{className:'swfields'},fs.map(field)),
       !o.loading&&fs.some(f=>!f.valid)&&h('p',{className:'error'},'已选项不可用，请重新选择或恢复全局默认。'),
       status&&status!=='已保存'&&h('small',{role:'status',className:stale||msg?'error':''},status)));
 }
 function Workspace({useWorkspaces,useSessions}){
   const ws=useWorkspaces(x=>x.items),sid=useSessions(x=>Object.values(x.byId).find(v=>v.retainedBy?.mainView)?.id), [q,set]=R.useState('');
   const [opened,pick]=R.useState(null),o=useOptions();
   const active=w=>!!sid&&w.sessionIds.includes(sid), filtered=ws.filter(w=>(w.title+' '+w.path).toLowerCase().includes(q.trim().toLowerCase()));
   const globalOpen=opened===':global';
   return h('div',null,
      h('article',{className:'swcard up-global'},h('button',{type:'button',className:'swheading','aria-expanded':globalOpen,onClick:()=>pick(globalOpen?null:':global')},
        h('div',{className:'up-grow'},h('b',null,'全局默认'),!globalOpen&&summary({},o,true)),h('span',{'aria-label':globalOpen?'收起':'修改'},globalOpen?'⌃':'⌄')),
        h('div',{hidden:!globalOpen},h(Global))),

     h('input',{type:'search',value:q,'aria-label':'搜索工作区',placeholder:'搜索工作区名称或路径',onChange:e=>set(e.target.value)}),
      ws.map(w=>h('div',{key:JSON.stringify([w.workspaceId,w.path]),hidden:!filtered.includes(w)},h(Card,{w,active:active(w),expanded:w.workspaceId===opened,toggle:()=>pick(opened===w.workspaceId?null:w.workspaceId)}))),
      !filtered.length&&h('p',null,'没有匹配的工作区'));
 }
 return function Settings(props){
   const [tab,set]=R.useState(0);
   const pages=[Workspace,PromptPage];
   return h(R.Fragment,null,h('style',null,css),h('div',{className:'sws3'},
     h('div',{className:'swtabs',role:'group','aria-label':'用户偏好'},['工作区设置','提示词设置'].map((x,i)=>h('button',{type:'button',key:i,'aria-pressed':tab===i,onClick:()=>set(i)},x)))),
     pages.map((Page,i)=>h('div',{key:i,hidden:tab!==i,className:i===1?'':'sws3'},h(Page,props))));
 };
}
    const R = require('react'), h = R.createElement, ns = 'user-preferences';
    const zh={title:'用户偏好'}, en={title:'User preferences'};
    const style=`.up4{font-size:14px;color:var(--dsw-alias-label-primary);line-height:1.55;overflow-wrap:anywhere;min-width:0}
.up4 *{box-sizing:border-box;min-width:0}.up4 .bar,.up4 .tabs,.up4 .agent,.up4 .tags{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.up4 .grow{flex:1 1 110px}.up4>.bar:first-of-type strong{font-size:16px}.up4 small,.up4 .muted,.up4 .tags{font-size:12px;color:var(--dsw-alias-label-secondary)}
.up4 button,.up4 textarea,.up4 dialog{background:var(--dsw-alias-bg-layer-1);color:inherit;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;font:inherit}.up4 button{cursor:pointer;padding:4px 11px;font-size:13px;max-width:100%}.up4 button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.up4 button:disabled{cursor:default;opacity:.52}.up4 :focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}.up4 button.primary:not(:disabled){color:var(--dsw-alias-label-primary-foreground);background:var(--dsw-alias-button-primary-fill)}
.up4 .tabs{margin:12px 0;gap:6px}.up4 .tabs button,.up4 .part,.up4 .full{border:0;border-radius:7px;font-size:12px;padding:4px 10px;background:var(--dsw-alias-bg-layer-2)}.up4 .tabs button[aria-pressed=true],.up4 .part{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);color:var(--dsw-alias-brand-primary);font-weight:600}.up4 .full{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);font-weight:600}
.up4 textarea{width:100%;display:block;background:var(--dsw-alias-bg-layer-2);height:clamp(180px,27vh,360px);resize:vertical;padding:12px 14px;line-height:1.7;font-size:13px}.up4 dialog{width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:16px}.up4 dialog[open]{display:flex;flex-direction:column;gap:12px}.up4 dialog textarea{flex:1;resize:none}.up4 .split-ok{display:inline-flex;align-items:center;font-size:12px;font-weight:500;margin-left:9px;padding:1px 8px;border-radius:12px;white-space:nowrap;color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 11%,transparent)}.up4 .stats{margin:4px 0 10px}.up4 .link{background:none;border:0;padding-inline:2px;color:var(--dsw-alias-brand-primary)}
.up4 article,.up4 .history{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;margin:8px 0}.up4 .history{padding:12px}.up4 .history .bar+.bar{margin-top:6px}.up4 .agent{width:100%;min-height:48px;border:none;text-align:left;padding:10px 14px;flex-wrap:nowrap}.up4 .agent strong{font-size:14px;max-width:45%}.up4 .tags{flex:1;justify-content:flex-end;gap:5px}.up4 .options{padding:0 14px 10px}.up4 .checks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,max(140px,30%)),1fr));gap:10px 14px;padding-block:8px}.up4 label{display:flex;gap:8px;align-items:center;cursor:pointer;font-size:13px}.up4 input[type=checkbox]{accent-color:var(--dsw-alias-brand-primary);width:16px;height:16px;margin:0;flex:none}.up4 .end{padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1);margin-top:8px;justify-content:flex-end}.up4 .end button:nth-last-child(2){margin-left:10px}
`;
    function Icon({size=18}) {
      return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round','aria-hidden':true},h('rect',{x:4,y:3,width:16,height:18,rx:3}),h('path',{d:'M8 8h8M8 12h8M8 16h4'}));
    }
    return {inject:['slots','locale','configForms','remote','remote.agentPresets','remote.models','remote.permissionPresets','workspaces','sessions'],apply(ctx){
      ctx.effect(()=>ctx.locale.register(ns,{zh,en}));
      const tr=ctx.locale.bind(ns), form=ctx.configForms.get(ns);
      const watch=f=>form.subscribe(f), snapshot=()=>form.getSnapshot();
      function Page({t=tr}){
        const s=R.useSyncExternalStore(watch,snapshot);
        const [roster,rows]=R.useState(null),[retry,load]=R.useState(0);
        const [dirty,setDirty]=R.useState(null),[busy,lock]=R.useState(false),[notice,note]=R.useState('');
        const [open,expand]=R.useState(''),[choices,setChoices]=R.useState(null),[history,show]=R.useState(false);
        const dialog=R.useRef(null);
        R.useEffect(()=>{let active=true;ctx.remote.agentPresets.list().then(r=>{if(active)rows(r.ok?r.value.presets.filter(p=>!p.broken&&!internalPreset(p.id)):false)}).catch(()=>{if(active)rows(false)});return()=>{active=false}},[retry]);
        const saved=R.useMemo(()=>{try{return readDoc(s.value)}catch{return null}},[s.value]);
        if(s.status!=='ready'||!saved)return h('p',{role:'alert'},s.status==='loading'?'正在读取…':'配置不可用，请刷新后重试');
        const source=JSON.stringify([s.value.document,s.value.text]);
        const writable=s.writable&&!busy&&s.revision!==undefined;
        const model=(dirty&&(dirty.modified||dirty.source===source)?dirty:null)||{source,text:saved.text,parts:sections(saved.text),index:-1,modified:false};
        const part=model.parts[model.index],text=model.text,body=part?text.slice(part.start,part.end):text;
        const hasEdit=model.modified,conflict=(hasEdit&&model.source!==source)||(choices&&choices.source!==source);
        const titles=sections(saved.text).map(x=>x.title);
        const button=(label,run,disabled=false,style='')=>h('button',{type:'button',disabled:disabled||busy,className:style,onClick:run},label);
        function changeBody(value){
          if(!part){setDirty({...model,text:value,parts:[],modified:true,splitOK:false});note('');return}
          const next=replacePart(text,part,value),delta=next.length-text.length;
          const parts=model.parts.map((p,i)=>i<model.index?p:i===model.index?{...p,end:p.end+delta}:{...p,start:p.start+delta,end:p.end+delta});
          setDirty({...model,text:next,parts,modified:true,splitOK:false});note('');
        }
        function split(){try{const names=verifyText(text);setDirty({...model,parts:sections(text),index:-1,splitOK:names.length>0});note(names.length?'':'未找到 ## 二级标题，仍可选择全文注入。')}catch(e){note(e.message)}}
        function switchTo(index){setDirty({...model,index});note('')}
        async function write(next){
          const raw=JSON.stringify(next);
          if(!writable||conflict||model.source!==source||source!==JSON.stringify([snapshot().value.document,snapshot().value.text]))throw Error('配置已更新，请重新载入。');
          if(!await form.mutate([{op:'set',path:['document'],value:raw}],s.revision)||snapshot().value.document!==raw)throw Error('保存未确认，请核对最新设置。');
        }
        async function saveText(){
          try{
            const names=verifyText(text), removed=titles.filter(k=>!names.includes(k));
            const replacements=names.filter(k=>!titles.includes(k));
            const rename=removed.length===1&&replacements.length===1&&model.index>=0&&part?.title===removed[0]?{from:removed[0],to:replacements[0]}:null;
            const next=editText(saved,text,rename);
            const active=model.parts[model.index]?.title;
            if(removed.length&&!rename&&!window.confirm('以下小标题已移除或改名，关联的局部选择将取消：'+removed.join('、')+'。继续保存？'))return;
            lock(true);await write(next);const parts=sections(text);setDirty({source:JSON.stringify([snapshot().value.document,snapshot().value.text]),text,parts,index:parts.findIndex(x=>x.title===(rename?.to||active)),modified:false,splitOK:model.splitOK});note('全文已保存');
          }catch(e){note(e.message)}finally{lock(false)}
        }
        async function savePick(id,pick){
          try{lock(true);await write(selectFor(saved,id,pick));setChoices(null);setDirty(null);expand('');note('预设已保存')}
          catch(e){note(e.message)}finally{lock(false)}
        }
        function reset(){setDirty(null);setChoices(null);expand('');note('')}
        function toggle(id){if(choices&&id!==open&&!window.confirm('放弃当前预设未保存的选择？'))return;setChoices(null);expand(id===open?'':id);note('')}
        const setPick=pick=>setChoices({source,pick});
        const count=v=>Array.from(v).length.toLocaleString('zh-CN');
        const editor=()=>h('textarea',{key:model.index,'aria-label':part?.title||'提示词全文',value:body,readOnly:!writable||!!choices||!!conflict,spellCheck:false,placeholder:'在这里粘贴全文，用 ## 小标题 分段，再点击「拆解」。',onChange:e=>changeBody(e.target.value)});
        function agent(p){
          const id=p.id,active=open===id, name=({__proto__:null,standard:'标准模式',chat:'聊天模式',ptc:'PTC 模式',minimal:'极简模式',cordis:'创造模式'})[id]||p.name||id;
          const last=chosen(saved,id),pick=active&&choices?choices.pick:last,all=pick==='*',checked=all?titles:pick;
          const unavailable=!writable||!!conflict||hasEdit;
          const tag=(title,cls)=>h('span',{key:title,className:cls},title);
          const summary=last==='*'?tag('✓ 全文注入','full'):last.length?last.map(v=>tag(v,'part')):tag('不注入','muted');
          return h('article',{key:id},h('button',{className:'agent',type:'button',disabled:busy,'aria-expanded':active,onClick:()=>toggle(id)},h('strong',{title:id},name),h('span',{className:'tags'},active?(all?'全文注入':'已选 '+checked.length+' / '+titles.length):summary),active?'⌃':'⌄'),
            active&&h('div',{className:'options'},
              titles.length?h('div',{className:'checks'},titles.map(title=>h('label',{key:title},h('input',{type:'checkbox',checked:checked.includes(title),disabled:unavailable,onChange:e=>{const a=e.target.checked?[...checked,title]:checked.filter(v=>v!==title);setPick(a.length===titles.length?'*':a)}}),title))):h('small',null,'暂无小标题，点击「全选」可使用完整正文。'),
              h('div',{className:'bar end'},h('small',{className:'grow'},hasEdit?'请先保存上方正文':'仅应用于'+name),button('全选',()=>setPick('*'),unavailable||all||!saved.text.trim()),button('清空',()=>setPick([]),unavailable||(!all&&!checked.length)),button('取消',()=>{setChoices(null);expand('');note('')}),button('保存',()=>savePick(id,pick),unavailable||!choices,'primary'))));
        }
        function download(item,draft=false){
          try{
            const {filename,blob}=markdownFile(item,draft);
            const url=URL.createObjectURL(blob);
            try{const link=document.createElement('a');link.href=url;link.download=filename;link.click()}
            finally{setTimeout(()=>URL.revokeObjectURL(url),30000)}
          }catch(err){note('导出失败：'+err.message)}
        }
        function restore(value){if(hasEdit&&!window.confirm('替换未保存的正文？'))return;setDirty({source,text:value,parts:sections(value),index:-1,modified:true});show(false);note('已载入草稿，保存后生效')}
        return h('section',{className:'up4'},h('style',null,style),
          h('div',{className:'bar'},h('strong',{className:'grow'},'提示词设计'),button('历史',()=>show(!history)),button('拆解',split,!!choices||!!conflict),button('保存',saveText,!writable||!!choices||!!conflict||(!hasEdit&&saved.history.length>0),'primary')),
          history&&h('div',{className:'history'},!saved.history.length&&h('p',null,'暂无保存记录'),
            saved.history.map((v,i)=>h('div',{className:'bar',key:i},
              h('span',{className:'grow'},historyDate(v.at)+' · '+count(v.text)+' 字'),
              button('导出',()=>download(v)),button('载入',()=>restore(v.text),!writable||!!choices)))),
          h('div',{className:'tabs'},['全文',...model.parts.map(x=>x.title)].map((title,i)=>h('button',{key:i,type:'button','aria-pressed':model.index===i-1,onClick:()=>switchTo(i-1)},title))),
          editor(),h('dialog',{ref:dialog,'aria-label':'全屏编辑',onKeyDown:e=>{if(e.key==='Escape')e.stopPropagation()}},h('div',{className:'bar'},h('strong',{className:'grow'},part?.title||'全文'),button('退出全屏',()=>dialog.current.close())),editor()),
          h('div',{className:'bar stats'},h('small',{className:'grow'},'全文 '+count(text)+' 字 · '+sections(text).length+' 个小标题',model.splitOK&&h('span',{className:'split-ok',role:'status'},'✓ 已拆解'),part?' / 当前段落 '+count(body)+' 字':''),hasEdit&&button('撤销修改',reset,false,'link'),button('全屏编辑',()=>dialog.current.showModal(),false,'link')),
          (conflict||notice||choices||hasEdit||!s.writable)&&h('div',{className:'bar',role:'status'},h('small',{className:'grow'},conflict?'配置已变化，请导出草稿后重新载入':notice||(!s.writable?'只读':hasEdit?'正文未保存，退出设置将丢弃修改':'请先保存或取消下方勾选')),conflict&&button('导出草稿',()=>download({at:Date.now(),text},true)),conflict&&button('重新载入',reset)),
          roster===null?'正在读取预设…':roster===false?button('预设加载失败，点击重试',()=>load(retry+1)):roster.map(agent));
      }
      ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:ns,order:35,locale:ns,label:()=>tr('title')},makeWorkspaceUI(ctx,R,form,Page)));
      ctx.slots.inject('settings.section.icon',()=>ctx.slots.register({name:'settings.section.icon',id:ns},Icon));
    }};
  }
});
