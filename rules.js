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
export {importBody,sections,verifyText,replacePart,readDoc,chosen,content,selectFor,editText};
