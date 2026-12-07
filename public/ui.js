const $=id=>document.getElementById(id);
const main=$('main'), dialog=$('dialog');
const labels={pending:'Pendente',pass:'Conforme',fail:'Não conforme',na:'Não aplicável'};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=value=>new Date(value).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'});
const pct=(n,total)=>total?Math.round(n*100/total):0;
const options=(map,selected)=>Object.entries(map).map(([k,v])=>`<option value="${esc(k)}" ${selected===k?'selected':''}>${esc(v)}</option>`).join('');
const metric=(n,label)=>`<div class="metric"><span class="muted">${label}</span><strong>${n}</strong></div>`;
const progress=(n,t)=>`<div class="progress"><small>${n} de ${t} revisados</small><div class="rail"><i style="width:${pct(n,t)}%"></i></div></div>`;
let user, catalog, current, routeVersion=0, register=false;
let filter={text:'',group:'',status:'',steps:''};
async function api(path,body){
  const r=await fetch('/api/'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json();
  if(!r.ok) throw Object.assign(new Error(data.error||'Falha na solicitação.'),{status:r.status});
  return data;
}
function notify(message){$('toast').textContent=message;setTimeout(()=>{if($('toast').textContent===message)$('toast').textContent=''},3500)}
function wireForm(form,handler){
  form.onsubmit=async e=>{
    e.preventDefault();
    const button=form.querySelector('[type=submit]');
    const error=form.querySelector('.error');
    error.textContent='';button.disabled=true;
    try{await handler(Object.fromEntries(new FormData(form)))}catch(err){error.textContent=err.message}finally{button.disabled=false}
  };
}
function modal(title,fields,submit,handler){
  dialog.innerHTML=`<div class="bar"><h2>${esc(title)}</h2><button class="secondary" id="close" aria-label="Fechar">×</button></div><form class="form">${fields}<p role="alert" class="error"></p><button type="submit">${esc(submit)}</button></form>`;
  $('close').onclick=()=>dialog.close();
  wireForm(dialog.querySelector('form'),handler);
  dialog.showModal();
}
function auth(){
  current=null;$('account').innerHTML='';
  main.innerHTML=`<section class="auth"><div class="art"><span class="kicker">SBIS · Estágio 1</span><h1>Validação de requisitos</h1><p>PEP para Clínica e Ambulatório<br>Versão 5.2</p></div><div class="login"><h2>${register?'Criar uma conta':'Acesse sua conta'}</h2><form class="form">${register?'<label>Nome<input required name="name" maxlength="90" autocomplete="name"></label>':''}<label>E-mail<input required type="email" name="email" autocomplete="email"></label><label>Senha<input required type="password" name="password" maxlength="256" ${register?'minlength="10" autocomplete="new-password" placeholder="Pelo menos 10 caracteres"':'autocomplete="current-password"'}></label><p class="error" role="alert"></p><button type="submit">${register?'Criar conta':'Entrar'}</button></form><button class="textbtn" id="switch">${register?'Já tenho uma conta':'Criar minha conta'}</button></div></section>`;
  $('switch').onclick=()=>{register=!register;auth()};
  wireForm(main.querySelector('form'),async data=>{
    const result=await api(register?'register':'login',data);
    if(result.resetRequired){
      modal('Definir nova senha',`<p>O administrador solicitou a troca de senha de <strong>${esc(data.email)}</strong>. Informe o código recebido para continuar.</p>
        <label>Código de redefinição<input name="code" required autocomplete="one-time-code" spellcheck="false"></label>
        <label>Nova senha<input type="password" name="password" minlength="10" maxlength="256" required autocomplete="new-password" placeholder="Pelo menos 10 caracteres"></label>`,'Salvar nova senha',async values=>{
        await api('reset-password',{...values,email:data.email});
        dialog.close();auth();
        main.querySelector('[name=email]').value=data.email;
        main.querySelector('[name=password]').focus();notify('Senha atualizada. Entre com a nova senha.');
      });
      return;
    }
    user=result;register=false;location.hash='';await route();
  });
}
function account(){
  $('account').innerHTML=`<span>${esc(user.name)}</span>${user.role==='admin'?'<a class="source" href="#usuarios">Usuários</a>':''}<button class="secondary" id="logout">Sair</button>`;
  $('logout').onclick=async()=>{try{await api('logout',{});user=null;location.hash='';auth()}catch(e){notify(e.message)}};
}
function adminUsers(rows){
  current=null;
  main.innerHTML=`<a class="back" href="#">‹ Painel inicial</a><section class="panel"><h1>Usuários</h1>
    ${rows.map(u=>`<article class="row"><div><strong>${esc(u.name)}</strong> ${u.role==='admin'?'<span class="status">Administrador</span>':''}<br><small>${esc(u.email)}</small></div>
    ${u.pending?'<span class="status">Troca de senha pendente</span>':''}
    <button class="secondary" data-reset="${u.id}">${u.pending?'Gerar novo código':'Redefinir senha'}</button></article>`).join('')}</section>`;
  main.querySelectorAll('[data-reset]').forEach(button=>button.onclick=()=>{
    const target=rows.find(u=>u.id===button.dataset.reset);
    modal('Redefinir senha',`<p>Ao confirmar, as sessões de <strong>${esc(target.email)}</strong> serão encerradas. Entregue o código gerado à pessoa para que ela defina a nova senha.</p>`,'Confirmar redefinição',async()=>{
      const result=await api('admin/users/'+target.id+'/reset',{});
      dialog.innerHTML=`<h2>Código de redefinição</h2><p>Entregue este código a ${esc(target.email)}. Ele vale por uma hora e pode ser usado uma vez.</p>
        <label>Código para copiar<input readonly value="${esc(result.code)}"></label><br><button id="code-done">Concluir</button>`;
      dialog.querySelector('input').select();
      $('code-done').onclick=()=>dialog.close();
      dialog.onclose=()=>{dialog.onclose=null;route()};
    });
  });
}
function validationRow(v){
  return `<article class="row"><div><a class="textbtn item-title" href="#${v.id}">${esc(v.title)}</a>
    <small>Responsável: ${esc(v.author)} · Equipe: ${v.team_size} · Início: ${date(v.started)}</small><br>
    <small>${v.ended?'Encerrada em '+date(v.ended):v.last_review?'Última revisão em '+date(v.last_review):'Aguardando a primeira revisão'}</small></div>
    <span class="status">${v.total-v.reviewed} pendentes</span><span class="status ${v.failed?'fail':''}">${v.failed} não conformes</span>${progress(v.reviewed,v.total)}</article>`;
}
function dashboard(rows){
  current=null;
  const active=rows.filter(v=>!v.ended),closed=rows.filter(v=>v.ended);
  const total=active.reduce((sum,v)=>sum+v.total,0);
  const reviewed=active.reduce((sum,v)=>sum+v.reviewed,0);
  const failed=active.reduce((sum,v)=>sum+v.failed,0);
  main.innerHTML=`<section class="hero"><span class="kicker">Clínica / Ambulatório · Estágio 1</span><h1>Painel inicial</h1><p>Progresso das validações em que você participa.</p><button id="new">+ Nova validação</button></section>
    <div class="grid">${metric(active.length,"Em andamento")}${metric(total?pct(reviewed,total)+"%":"—","Progresso das ativas")}${metric(total-reviewed,"Itens pendentes")}${metric(failed,"Itens não conformes")}</div>
    <section class="panel"><div class="bar"><h2>Validações em andamento</h2><a class="source" href="/referencia.pdf" target="_blank" rel="noopener">Caderno SBIS 5.2</a></div>
    ${active.map(validationRow).join("")||'<p class="empty">Você ainda não participa de uma validação em andamento.</p>'}</section>
    ${closed.length?`<details class="panel"><summary>Validações encerradas (${closed.length})</summary>${closed.map(validationRow).join("")}</details>`:""}`;
  $('new').onclick=()=>modal('Nova validação','<label>Nome da validação<input name="title" required maxlength="120" placeholder="Ex.: Sistema clínico · versão 2.1"></label><p>O checklist inclui os 137 requisitos do estágio 1 de ECF, NGS1 e NGS2.</p>','Iniciar validação',async data=>{
    const v=await api('validations',{title:data.title});dialog.close();location.hash=v.id;
  });
}
function detail(v){
  current=v;
  const counts={pending:0,pass:0,fail:0,na:0};
  for(const i of v.items) counts[i.status]++;
  const done=v.items.length-counts.pending;
  const owner=user.id===v.owner&&!v.ended;
  const minutes=Math.max(0,Math.floor(((v.ended?Date.parse(v.ended):Date.now())-Date.parse(v.started))/60000));
  const duration=minutes>=1440?Math.floor(minutes/1440)+' d '+Math.floor(minutes%1440/60)+' h':minutes>=60?Math.floor(minutes/60)+' h '+minutes%60+' min':minutes+' min';
  main.innerHTML=`<a class="back" href="#">‹ Minhas validações</a><section class="hero"><span class="kicker">Estágio 1 · ${v.ended?'Encerrada':'Em andamento'}</span><h1>${esc(v.title)}</h1><p>Início em ${date(v.started)}${v.ended?' · Fim em '+date(v.ended):''} · Duração de ${duration}</p><strong>${pct(done,v.items.length)}% revisado</strong><p>${done} de ${v.items.length} requisitos · ${v.ngs2?'ECF, NGS1 e NGS2':'ECF e NGS1'}</p></section><div class="grid">${Object.entries(counts).map(([k,n])=>metric(n,labels[k])).join('')}</div><section class="panel"><div class="bar"><div><h2>Equipe</h2><span>${v.members.map(m=>esc(m.name)+(v.owner===m.id?' (responsável)':'')).join(' · ')}</span></div>${owner?'<button class="secondary" id="share">Adicionar participante</button>':''}</div></section><section class="panel"><div class="bar"><h2>Checklist</h2>${owner?'<button id="finish" class="secondary">Encerrar validação</button>':''}</div><div class="filters"><input id="search" aria-label="Buscar requisito" placeholder="Buscar código ou título" value="${esc(filter.text)}"><select id="group" aria-label="Conjunto de requisitos">${options({'':'Todos os conjuntos',ECF:'ECF',NGS1:'NGS1',...(v.ngs2?{NGS2:'NGS2'}:{})},filter.group)}</select><select id="status" aria-label="Filtrar situação">${options({'':'Todas as situações',...labels},filter.status)}</select><select id="steps-filter" aria-label="Filtrar passos de validação">${options({'':'Todos os passos',missing:'Sem passos',ready:'Com passos'},filter.steps)}</select></div><div id="items"></div></section>`;
  if(owner){
    $('share').onclick=()=>modal('Adicionar participante','<label>E-mail da conta cadastrada<input type="email" name="email" required></label><p class="muted">A pessoa poderá revisar os itens desta validação.</p>','Adicionar à equipe',async data=>{await api('validations/'+v.id+'/share',data);dialog.close();await route();notify('Equipe atualizada.')});
    $('finish').onclick=()=>modal('Encerrar validação',counts.pending?`<p>Ainda há ${counts.pending} requisitos pendentes. Revise-os para encerrar a validação.</p>`:'<p>O encerramento registra a data final e bloqueia novas edições neste checklist.</p>',counts.pending?'Voltar ao checklist':'Confirmar encerramento',async()=>{if(!counts.pending)await api('validations/'+v.id+'/finish',{});dialog.close();await route()});
  }
  $('search').oninput=e=>{filter.text=e.target.value;drawItems()};
  $('group').onchange=e=>{filter.group=e.target.value;drawItems()};
  $('steps-filter').onchange=e=>{filter.steps=e.target.value;drawItems()};
  $('status').onchange=e=>{filter.status=e.target.value;drawItems()};
  drawItems();
}
function drawItems(){
  const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const list=current.items.filter(i=>{
    const r=catalog.get(i.code);
    if(filter.steps && filter.steps!==(i.steps?'ready':'missing')) return false;
    return (!filter.status||filter.status===i.status)&&(!filter.group||i.code.startsWith(filter.group))&&normalize(i.code+' '+r.title).includes(normalize(filter.text.trim()));
  });
  $('items').innerHTML=list.map(i=>`<article class="row"><div><span class="code">${i.code}</span><button class="textbtn item-title" data-code="${i.code}">${esc(catalog.get(i.code).title)}</button>${i.author?'<small>'+esc(i.author)+' · '+date(i.updated)+'</small>':''}</div><button class="step-button ${i.steps?'ready':'missing'}" data-steps="${i.code}" aria-label="${i.steps?'Ver passos':'Sem passos'} · ${i.code}" aria-haspopup="dialog"><span aria-hidden="true">☷</span> ${i.steps?'Ver passos':'Sem passos'}</button><span class="status ${i.status}">${labels[i.status]}</span></article>`).join('')||'<p class="empty">Nenhum requisito corresponde ao filtro.</p>';
  $('items').onclick=e=>{const steps=e.target.closest('[data-steps]');if(steps){openSteps(current.items.find(i=>i.code===steps.dataset.steps));return}const code=e.target.closest('[data-code]')?.dataset.code;if(code)openItem(current.items.find(i=>i.code===code))};
}
function openSteps(item){
  const v=current;
  const fields=`<div><span class="code">${esc(item.code)}</span><h3>${esc(catalog.get(item.code).title)}</h3>
    <p class="muted">Estes passos são compartilhados em todas as validações deste requisito.</p></div>
    <label>Passos de validação<textarea class="steps-editor" name="steps" maxlength="8000"
      placeholder="${v.ended?'Sem passos cadastrados.':'Descreva onde acessar o requisito no sistema, o que fazer e como verificar o resultado.'}"
      ${v.ended?'readonly':''}>${esc(item.steps)}</textarea></label>`;
  modal('Passos de validação',fields,v.ended?'Fechar':'Salvar passos',async data=>{
    if(!v.ended){
      await api('validations/'+v.id+'/steps',{code:item.code,steps:data.steps,version:item.steps_version});
      notify('Passos de validação salvos.');
    }
    dialog.close();
  });
  dialog.onclose=()=>{dialog.onclose=null;if(location.hash.slice(1)===v.id)route()};
}
function openItem(item){
  const v=current,r=catalog.get(item.code);
  const fields=`<div><span class="code">${esc(r.group)}</span><h3>${esc(r.title)}</h3><a class="source" href="/referencia.pdf#page=${r.page}" target="_blank" rel="noopener">Fonte · página ${r.page}</a></div><div class="description">${esc(r.description)}</div><label>Situação<select name="status" ${v.ended?'disabled':''}>${options(labels,item.status)}</select></label><label>Observações e evidências<textarea name="note" maxlength="4000" ${v.ended?'readonly':''}>${esc(item.note)}</textarea></label>`;
  modal(item.code,fields,v.ended?'Fechar':'Salvar revisão',async data=>{
    if(!v.ended)await api('validations/'+v.id+'/item',{...data,code:item.code,version:item.version});
    dialog.close();await route();
  });
  dialog.onclose=()=>{dialog.onclose=null;if(location.hash.slice(1)===v.id)route()};
}
async function route(){
  const turn=++routeVersion;
  try{
    if(!user)user=await api('me');
    account();
    if(!catalog)catalog=new Map((await api('catalog')).map(i=>[i.id,i]));
    const id=location.hash.slice(1);
    const data=await api(id==='usuarios'?'admin/users':id?'validations/'+encodeURIComponent(id):'validations');
    if(turn!==routeVersion)return;
    if(id==='usuarios')adminUsers(data);else if(id)detail(data);else dashboard(data);
  }catch(e){
    if(turn!==routeVersion)return;
    if(e.status===401){user=null;auth()}else{main.innerHTML=`<section class="panel"><h2>Não foi possível abrir a página</h2><p>${esc(e.message)}</p><a href="#">Voltar às validações</a></section>`}
  }
}
window.addEventListener('hashchange',()=>{filter={text:'',group:'',status:'',steps:''};if(dialog.open)dialog.close();route()});
window.addEventListener('focus',()=>{if(user&&!dialog.open)route()});
route();
