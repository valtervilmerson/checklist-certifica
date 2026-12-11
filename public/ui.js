const $=id=>document.getElementById(id);
const main=$('main'), dialog=$('dialog');
const labels={pending:'Pendente',pass:'Conforme',fail:'Não conforme',na:'Não aplicável'};
const situations={...labels,retest:'Retestar'};
const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=value=>new Date(value).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'});
const pct=(n,total)=>total?Math.round(n*100/total):0;
const options=(map,selected)=>Object.entries(map).map(([k,v])=>`<option value="${esc(k)}" ${selected===k?'selected':''}>${esc(v)}</option>`).join('');
const metric=(n,label)=>`<div class="metric"><span class="muted">${label}</span><strong>${n}</strong></div>`;
const progress=(n,t)=>`<div class="progress"><small>${n} de ${t} revisados</small><div class="rail"><i style="width:${pct(n,t)}%"></i></div></div>`;
let user, catalog, current, routeVersion=0, register=false;
let filter={text:'',group:'',status:'',steps:''};
const correctionFilter={text:'',validation:'',type:'',status:''};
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
function modal(title,fields,submit,handler,closeOnBackdrop=false){
  dialog.setAttribute('closedby',closeOnBackdrop?'any':'closerequest');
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
    <span class="status">${v.total-v.reviewed-v.retests} pendentes</span>${v.retests?'<span class="status retest">'+v.retests+' para retestar</span>':''}<span class="status ${v.failed?'fail':''}">${v.failed} não conformes</span>${progress(v.reviewed,v.total)}</article>`;
}
function dashboard(rows){
  current=null;
  const active=rows.filter(v=>!v.ended),closed=rows.filter(v=>v.ended);
  const total=active.reduce((sum,v)=>sum+v.total,0);
  const reviewed=active.reduce((sum,v)=>sum+v.reviewed,0);
  const retests=active.reduce((sum,v)=>sum+v.retests,0);
  const failed=active.reduce((sum,v)=>sum+v.failed,0);
  main.innerHTML=`<section class="hero"><span class="kicker">Clínica / Ambulatório · Estágio 1</span><h1>Painel inicial</h1><p>${user.role==='admin'?'Acompanhe todas as validações em andamento.':'Progresso das validações em que você participa.'}</p><button id="new">+ Nova validação</button></section>
    <div class="grid">${metric(active.length,"Em andamento")}${metric(total?pct(reviewed,total)+"%":"—","Progresso das ativas")}${metric(total-reviewed-retests,"Itens pendentes")}${metric(retests,"Para retestar")}${metric(failed,"Itens não conformes")}</div>
    <section class="panel"><div class="bar"><h2>Validações em andamento</h2><a class="source" href="/referencia.pdf" target="_blank" rel="noopener">Caderno SBIS 5.2</a></div>
    ${active.map(validationRow).join("")||'<p class="empty">Nenhuma validação em andamento para exibir.</p>'}</section>
    ${closed.length?`<details class="panel"><summary>Validações encerradas (${closed.length})</summary>${closed.map(validationRow).join("")}</details>`:""}
    ${correctionBoard(rows)}`;
  $('new').onclick=()=>modal('Nova validação','<label>Nome da validação<input name="title" required maxlength="120" placeholder="Ex.: Sistema clínico · versão 2.1"></label><p>O checklist inclui os 137 requisitos do estágio 1 de ECF, NGS1 e NGS2.</p>','Iniciar validação',async data=>{
    const v=await api('validations',{title:data.title});dialog.close();location.hash=v.id;
  });
  bindCorrectionBoard(rows);
}
const correctionTypes={requirement:'Não conformidade SBIS',issue:'Erro avulso'};
function correctionBoard(rows){
  if(!rows.some(v=>v.id===correctionFilter.validation)) correctionFilter.validation='';
  return `<section class="panel" aria-labelledby="correction-heading"><div class="bar correction-heading">
    <h2 id="correction-heading">Problemas para correção</h2><small id="correction-count" aria-live="polite"></small></div>
    <div class="filters" id="correction-filters">
      <label>Buscar<input name="text" type="search" placeholder="Título, código ou validação" value="${esc(correctionFilter.text)}"></label>
      <label>Situação<select name="status">${options({'':'Todas as situações',pending:'Pendentes',retest:'Para retestar',resolved:'Resolvidos e corrigidos'},correctionFilter.status)}</select></label>
      <label>Tipo<select name="type">${options({'':'Todos os tipos',...correctionTypes},correctionFilter.type)}</select></label>
      <label>Validação<select name="validation">${options({'':'Todas as validações',...Object.fromEntries(rows.map(v=>[v.id,v.title]))},correctionFilter.validation)}</select></label>
    </div><div id="correction-list" class="correction-grid"></div></section>`;
}
function bindCorrectionBoard(rows){
  const admin=user.role==='admin';
  const cards=rows.flatMap(v=>[
    ...v.corrections.map(item=>({v,item,type:'requirement',title:catalog.get(item.code)?.title||item.code,
      status:item.resolved?'resolved':item.status==='retest'?'retest':'pending'})),
    ...v.issues.map(item=>({v,item,type:'issue',title:item.title,status:item.status==='corrected'?'resolved':'pending'}))
  ]);
  const list=$('correction-list');
  function draw(){
    const {text,validation,type,status}=correctionFilter;
    const search=normalize(text.trim());
    const visible=cards.map((card,index)=>({card,index})).filter(({card})=>
      (!validation||card.v.id===validation)&&(!type||card.type===type)&&(!status||card.status===status)&&
      normalize([card.title,card.v.title,card.item.code,card.type==='issue'?'#'+card.item.id:''].join(' ')).includes(search));
    $('correction-count').textContent=visible.length===1?'1 problema':visible.length+' problemas';
    list.innerHTML=visible.map(({card,index})=>correctionCard(card,index,admin)).join('')||
      `<p class="empty">${cards.length?'Nenhum problema corresponde aos filtros.':'Nenhum problema registrado nas validações.'}</p>`;
  }
  $('correction-filters').oninput=e=>{
    correctionFilter[e.target.name]=e.target.value;
    draw();
  };
  list.onclick=e=>{
    const button=e.target.closest('button[data-action]');
    if(!button) return;
    const {v,item}=cards[Number(button.closest('[data-card]').dataset.card)];
    const action=button.dataset.action;
    if(action==='report')openIssue(v,item);
    else if(action==='issue-status')changeIssueStatus(v,item);
    else changeCorrection(v,item,action);
  };
  draw();
}
function correctionCard({v,item,type,title,status},index,admin){
  const issue=type==='issue';
  const identifier=issue?'#'+item.id:item.code;
  const badge=issue?issueStatus(item):`<span class="status ${status==='pending'?'correction-pending':status}">${{pending:'Pendente',retest:'Para retestar',resolved:'Resolvido'}[status]}</span>`;
  return `<article class="correction-card" data-card="${index}">
    <div class="correction-meta"><span class="code">${correctionTypes[type]} · ${esc(identifier)}</span>${badge}</div>
    <h3>${esc(title)}</h3>
    <small><a class="source" href="#${v.id}">${esc(v.title)}</a> · ${v.ended?'Encerrada':'Em andamento'}</small>
    ${issue?`<p class="correction-description">${esc(item.description)}</p><small>${issueHandoff(item)}</small>`:
      `<p class="correction-description">${esc(item.note||'Nenhuma observação ou evidência registrada.')}</p>`}
    <div class="correction-actions">
      ${issue?`<button type="button" class="secondary" data-action="report">Ver relato</button>${admin?issueStatusButton(item):''}`:
        admin?`${!v.ended&&status==='pending'?'<button type="button" class="secondary" data-action="adjust">Sinalizar ajuste</button>':''}
        <button type="button" class="${item.resolved?'secondary':''}" data-action="correction-status">${item.resolved?'Reabrir problema':'Marcar como resolvido'}</button>`:''}
    </div></article>`;
}
function changeCorrection(v,item,action){
  const {code,version,resolved}=item;
  const adjust=action==='adjust';
  const title=adjust?'Sinalizar ajuste':resolved?'Reabrir problema':'Marcar como resolvido';
  const message=adjust?'Requisito marcado para reteste.':resolved?'Problema reaberto.':'Problema marcado como resolvido.';
  const prompt=adjust?`O requisito <strong>${esc(code)}</strong> ficará disponível para reteste pela equipe.`:
    resolved?`O problema de <strong>${esc(code)}</strong> voltará à fila de correção.`:
      `O problema de <strong>${esc(code)}</strong> será marcado como resolvido na lista de correção. Situação atual no checklist · ${esc(situations[item.status])}.`;
  modal(title,`<p>${prompt}</p>`,adjust?'Marcar para reteste':title,async()=>{
    await api('validations/'+v.id+'/'+action,{code,version,...(adjust?{}:{resolved:!resolved})});
    dialog.close();await route();notify(message);
  });
}
const issueFields={title:'Título',description:'O que aconteceu?',module:'Tela ou módulo',steps:'Como reproduzir',expected:'Resultado esperado',evidence:'Link de evidência'};
const issueStatus=i=>i.status==='corrected'?'<span class="status resolved">Corrigido</span>':'<span class="status correction-pending">Pendente</span>';
const issueHandoff=i=>i.ticket?'Encaminhado · '+esc(i.ticket):'Aguardando encaminhamento';
const issueStatusButton=i=>`<button type="button" class="${i.status==='corrected'?'secondary':''}" data-action="issue-status">${i.status==='corrected'?'Marcar como pendente':'Marcar como corrigido'}</button>`;
function issueList(v){
  return v.issues.map(i=>`<article class="row" data-issue="${i.id}"><div><small>Erro #${i.id} · ${esc(i.author)} · ${date(i.created)}</small>
    <button type="button" class="textbtn item-title" data-action="report">${esc(i.title)}</button><small>${issueHandoff(i)}</small></div>
    ${issueStatus(i)}${user.role==='admin'?issueStatusButton(i):''}</article>`).join('');
}
function openIssue(v,i){
  const canForward=!i.ticket&&(v.is_member??!v.read_only);
  const fields=Object.entries(issueFields).filter(([key])=>i[key]);
  const report=[v.title+' · Erro #'+i.id,...fields.map(([key,label])=>label+': '+i[key])].join('\n\n');
  modal('Erro avulso #'+i.id,`<div class="description">${esc(report)}</div><div class="correction-meta">
    <small>${esc(i.author)} · ${date(i.created)} · ${issueHandoff(i)}</small>${issueStatus(i)}</div>
    <button type="button" class="secondary" id="copy-report">Copiar relato</button>
    ${canForward?'<label>Referência do chamado<input name="ticket" maxlength="240" required></label>':''}`,canForward?'Marcar como encaminhado':'Fechar',async data=>{
    if(canForward)await api('validations/'+v.id+'/forward',{issueId:i.id,ticket:data.ticket});
    dialog.close();if(canForward)await route();
  });
  $('copy-report').onclick=async()=>{
    try{await navigator.clipboard.writeText(report);$('copy-report').textContent='Relato copiado'}
    catch{dialog.querySelector('.error').textContent='Selecione o texto do relato e copie manualmente.'}
  };
}
function changeIssueStatus(v,i){
  const corrected=i.status==='corrected';
  const status=corrected?'pending':'corrected';
  const label=corrected?'pendente':'corrigido';
  const title='Marcar como '+label;
  modal(title,`<p>Marcar o erro <strong>${esc(i.title)}</strong> como ${label}?</p>`,title,async()=>{
    await api('validations/'+v.id+'/issue-status',{issueId:i.id,status});
    dialog.close();await route();notify('Erro avulso marcado como '+label+'.');
  });
}
function createIssue(v){
  modal('Registrar erro avulso',`<label>Título<input name="title" required maxlength="160"></label>
    <label>O que aconteceu?<textarea name="description" required maxlength="4000"></textarea></label>
    <label>Tela ou módulo<input name="module" maxlength="160"></label>
    <label>Como reproduzir<textarea name="steps" maxlength="4000"></textarea></label>
    <label>Resultado esperado<textarea name="expected" maxlength="4000"></textarea></label>
    <label>Link de evidência<input name="evidence" type="url" maxlength="2000"></label>`,'Registrar erro',async data=>{
    await api('validations/'+v.id+'/issue',data);dialog.close();await route();notify('Erro avulso registrado.');
  });
}
function detail(v){
  const issuesOpen=current?.id===v.id&&$('issue-list')?.open;
  current=v;
  const counts={pending:0,retest:0,pass:0,fail:0,na:0};
  for(const i of v.items) counts[i.status]++;
  const done=v.items.length-counts.pending-counts.retest;
  const owner=user.id===v.owner&&!v.ended;
  const admin=user.role==='admin';
  const removable=v.members.filter(m=>m.id!==v.owner);
  const minutes=Math.max(0,Math.floor(((v.ended?Date.parse(v.ended):Date.now())-Date.parse(v.started))/60000));
  const duration=minutes>=1440?Math.floor(minutes/1440)+' d '+Math.floor(minutes%1440/60)+' h':minutes>=60?Math.floor(minutes/60)+' h '+minutes%60+' min':minutes+' min';
  main.innerHTML=`<a class="back" href="#">‹ Minhas validações</a><section class="hero"><span class="kicker">Estágio 1 · ${v.ended?'Encerrada':'Em andamento'}</span><h1>${esc(v.title)}</h1>${admin?'<button id="rename" class="secondary">Alterar título</button> <button id="delete-validation" class="secondary">Excluir validação</button>':''}<p>Início em ${date(v.started)}${v.ended?' · Fim em '+date(v.ended):''} · Duração de ${duration}</p><strong>${pct(done,v.items.length)}% revisado</strong><p>${done} de ${v.items.length} requisitos · ${v.ngs2?'ECF, NGS1 e NGS2':'ECF e NGS1'}</p></section><div class="grid">${Object.entries(counts).map(([k,n])=>metric(n,situations[k])).join('')}</div><section class="panel"><div class="bar"><div><h2>Equipe</h2><span>${v.members.map(m=>esc(m.name)+(v.owner===m.id?' (responsável)':'')).join(' · ')}</span></div>${owner||admin?'<button class="secondary" id="share">Adicionar participante</button>':''}${admin&&removable.length?'<button class="secondary" id="remove-member">Remover participante</button>':''}</div></section><section class="panel"><div class="bar"><h2>Erros avulsos (${v.issues.length})</h2>${!v.ended&&!v.read_only?'<button id="new-issue">+ Registrar erro avulso</button>':''}</div><details id="issue-list"><summary>Ver relatos</summary>${issueList(v)||'<p>Nenhum erro avulso registrado.</p>'}</details></section><section class="panel"><div class="bar"><h2>Checklist</h2>${owner?'<button id="finish" class="secondary">Encerrar validação</button>':''}</div><div class="filters"><input id="search" aria-label="Buscar requisito" placeholder="Buscar código ou título" value="${esc(filter.text)}"><select id="group" aria-label="Conjunto de requisitos">${options({'':'Todos os conjuntos',ECF:'ECF',NGS1:'NGS1',...(v.ngs2?{NGS2:'NGS2'}:{})},filter.group)}</select><select id="status" aria-label="Filtrar situação">${options({'':'Todas as situações',...situations},filter.status)}</select><select id="steps-filter" aria-label="Filtrar passos de validação">${options({'':'Todos os passos',missing:'Sem passos',ready:'Com passos'},filter.steps)}</select></div><div id="items"></div></section>`;
  $('issue-list').open=Boolean(issuesOpen);
  $('issue-list').onclick=e=>{
    const button=e.target.closest('button[data-action]');
    if(!button) return;
    const i=v.issues.find(issue=>issue.id===Number(button.closest('[data-issue]').dataset.issue));
    if(button.dataset.action==='report')openIssue(v,i);
    else changeIssueStatus(v,i);
  };
  if(admin) $('delete-validation').onclick=()=>modal('Excluir validação',`<p>Excluir permanentemente <strong>${esc(v.title)}</strong>? Todas as revisões, os relatos de erros e os vínculos de equipe desta validação serão apagados.</p>`,'Excluir definitivamente',async()=>{
    await api('validations/'+v.id+'/delete',{});
    dialog.close();location.hash='';notify('Validação excluída.');
  });
  if($('new-issue')) $('new-issue').onclick=()=>createIssue(v);
  const outstanding=counts.pending+counts.retest;
  const unforwarded=v.issues.filter(i=>!i.ticket).length;
  async function saveChange(action,data,message){
    await api('validations/'+v.id+'/'+action,data);
    dialog.close();await route();notify(message);
  }
  if(admin) $('rename').onclick=()=>modal('Alterar título',`<label>Título da validação<input name="title" value="${esc(v.title)}" maxlength="120" required></label>`,'Salvar título',data=>saveChange('rename',data,'Título atualizado.'));
  if(owner||admin) $('share').onclick=()=>modal('Adicionar participante','<label>E-mail da conta cadastrada<input type="email" name="email" required></label>','Adicionar à equipe',data=>saveChange('share',data,'Equipe atualizada.'));
  if(admin&&removable.length) $('remove-member').onclick=()=>modal('Remover participante',`<label>Participante<select name="memberId" required><option value="">Selecione uma pessoa</option>${removable.map(m=>`<option value="${esc(m.id)}">${esc(m.name)} · ${esc(m.email)}</option>`).join('')}</select></label>`,'Remover da equipe',data=>saveChange('remove-member',data,'Participante removido.'));
  if(owner){
    $('finish').onclick=()=>{modal('Encerrar validação',outstanding?`<p>Requisitos pendentes: ${counts.pending}. Para retestar: ${counts.retest}. Revise-os para encerrar.</p>`:`<p>O encerramento bloqueia novas revisões neste checklist.</p>${unforwarded?`<p>Erros avulsos aguardando encaminhamento: ${unforwarded}.</p><button type="button" class="secondary" id="view-issues">Ver relatos</button>`:''}`,outstanding?'Voltar ao checklist':'Confirmar encerramento',async()=>{if(!outstanding)await api('validations/'+v.id+'/finish',{});dialog.close();await route()});
      if($('view-issues')) $('view-issues').onclick=()=>{dialog.close();$('issue-list').open=true;$('issue-list').scrollIntoView()};
    };
  }
  $('search').oninput=e=>{filter.text=e.target.value;drawItems()};
  $('group').onchange=e=>{filter.group=e.target.value;drawItems()};
  $('steps-filter').onchange=e=>{filter.steps=e.target.value;drawItems()};
  $('status').onchange=e=>{filter.status=e.target.value;drawItems()};
  drawItems();
}
function drawItems(){
  const list=current.items.filter(i=>{
    const r=catalog.get(i.code);
    if(filter.steps && filter.steps!==(i.steps?'ready':'missing')) return false;
    return (!filter.status||filter.status===i.status)&&(!filter.group||i.code.startsWith(filter.group))&&normalize(i.code+' '+r.title).includes(normalize(filter.text.trim()));
  });
  $('items').innerHTML=list.map(i=>`<article class="row"><div><span class="code">${i.code}</span><button class="textbtn item-title" data-code="${i.code}">${esc(catalog.get(i.code).title)}</button>${i.author?'<small>'+esc(i.author)+' · '+date(i.updated)+'</small>':''}</div><button class="step-button ${i.steps?'ready':'missing'}" data-steps="${i.code}" aria-label="${i.steps?'Ver passos':'Sem passos'} · ${i.code}" aria-haspopup="dialog"><span aria-hidden="true">☷</span> ${i.steps?'Ver passos':'Sem passos'}</button><span class="status ${i.status}">${situations[i.status]}</span></article>`).join('')||'<p class="empty">Nenhum requisito corresponde ao filtro.</p>';
  $('items').onclick=e=>{const steps=e.target.closest('[data-steps]');if(steps){openSteps(current.items.find(i=>i.code===steps.dataset.steps));return}const code=e.target.closest('[data-code]')?.dataset.code;if(code)openItem(current.items.find(i=>i.code===code))};
}
const markdown=window.markdownit({html:false,breaks:true});
function renderSteps(value){
  return markdown.render(value||'Sem passos cadastrados.');
}
function attachMarkdownEditor(input){
  const toolbar=document.createElement('div');
  toolbar.className='markdown-tools';
  toolbar.setAttribute('role','group');
  toolbar.setAttribute('aria-label','Formatação Markdown');
  const preview=document.createElement('div');
  preview.className='description markdown';
  const caption=document.createElement('strong');
  caption.textContent='Prévia';
  input.closest('label').before(toolbar);
  input.closest('label').after(caption,preview);
  const refresh=()=>{preview.innerHTML=markdown.render(input.value)||'A prévia dos passos aparecerá aqui.'};
  input.addEventListener('input',refresh);
  for(const [label,prefix,suffix,example] of [
    ['Título','## ','','Etapa'],['Negrito','**','**','texto'],['Lista','- ','','item'],['Numerar','1. ','','passo'],['Código','`','`','campo']
  ]){
    const button=document.createElement('button');
    button.type='button';button.className='secondary';button.textContent=label;
    button.onclick=()=>{
      const start=input.selectionStart,end=input.selectionEnd;
      const selected=input.value.slice(start,end)||example;
      const block=prefix.endsWith(' ');
      const newline=block&&start>0&&input.value[start-1]!=='\n'?'\n':'';
      const text=newline+prefix+(block?selected.split('\n').join('\n'+prefix):selected)+suffix;
      if(input.value.length-end+start+text.length>input.maxLength)return;
      input.setRangeText(text,start,end,'end');
      input.focus();refresh();
    };
    toolbar.append(button);
  }
  refresh();
  return refresh;
}
function openSteps(item){
  const v=current,readOnly=Boolean(v.ended||v.read_only);
  const fields=`<div><span class="code">${esc(item.code)}</span><h3>${esc(catalog.get(item.code).title)}</h3>
    <p class="muted">Estes passos são compartilhados em todas as validações deste requisito.</p></div>
    <label>Passos de validação em Markdown<textarea class="steps-editor" name="steps" maxlength="8000"
      placeholder="${readOnly?'Sem passos cadastrados.':'Descreva onde acessar o requisito no sistema, o que fazer e como verificar o resultado.'}"
      ${readOnly?'readonly':''}>${esc(item.steps)}</textarea></label>`;
  modal('Passos de validação',fields,readOnly?'Fechar':'Salvar passos',async data=>{
    if(!readOnly){
      await api('validations/'+v.id+'/steps',{code:item.code,steps:data.steps,version:item.steps_version});
      notify('Passos de validação salvos.');
    }
    dialog.close();
  });
  const input=dialog.querySelector('[name=steps]');
  if(readOnly){
    input.closest('label').outerHTML=`<div class="description markdown">${renderSteps(item.steps)}</div>`;
  }else attachMarkdownEditor(input);
  dialog.onclose=()=>{dialog.onclose=null;if(location.hash.slice(1)===v.id)route()};
}
function openItem(item){
  const v=current,r=catalog.get(item.code),readOnly=Boolean(v.ended||v.read_only);
  const steps=readOnly&&!item.steps?'':`<aside><h3>Passos de validação</h3>
    <div class="description markdown" id="steps-preview">${renderSteps(item.steps)}</div>
    ${readOnly?'':`<button type="button" class="secondary" id="edit-steps">${item.steps?'Editar passos':'Cadastrar passos'}</button>
    <div id="steps-inline" hidden>
      <label>Passos compartilhados em Markdown<textarea maxlength="8000" class="steps-editor" id="steps-text"></textarea></label>
      <p role="alert" id="steps-feedback"></p>
      <button type="button" id="save-steps">Salvar passos</button>
      <button type="button" class="secondary" id="cancel-steps">Cancelar</button>
    </div>`}</aside>`;
  const fields=`<div><span class="code">${esc(r.group)}</span><h3>${esc(r.title)}</h3><a class="source" href="/referencia.pdf#page=${r.page}" target="_blank" rel="noopener">Fonte · página ${r.page}</a></div><div class="item-reference"><section><h3>Requisito</h3><div class="description">${esc(r.description)}</div></section>${steps}</div><label>Situação<select name="status" required ${readOnly?'disabled':''}>${item.status==='retest'?'<option value="" disabled selected>Retestar · selecione o resultado</option>':''}${options(labels,item.status)}</select></label><label>Observações e evidências<textarea name="note" maxlength="4000" ${readOnly?'readonly':''}>${esc(item.note)}</textarea></label>`;
  modal(item.code,fields,readOnly?'Fechar':'Salvar revisão',async data=>{
    if(!readOnly)await api('validations/'+v.id+'/item',{...data,code:item.code,version:item.version});
    dialog.close();await route();
  },true);
  if(!readOnly){
    const edit=$('edit-steps'),preview=$('steps-preview'),panel=$('steps-inline');
    const input=$('steps-text'),save=$('save-steps'),cancel=$('cancel-steps'),feedback=$('steps-feedback');
    const refreshPreview=attachMarkdownEditor(input);
    function toggleEditor(open){
      panel.hidden=!open;
      edit.hidden=preview.hidden=open;
      feedback.textContent='';
      if(open){input.value=item.steps||'';refreshPreview();input.focus()}else{edit.focus()}
    }
    edit.onclick=()=>toggleEditor(true);
    cancel.onclick=()=>toggleEditor(false);
    save.onclick=async()=>{
      const steps=input.value.trim();
      save.disabled=cancel.disabled=input.disabled=true;
      try{
        await api('validations/'+v.id+'/steps',{code:item.code,steps,version:item.steps_version});
        item.steps=steps;
        item.steps_version++;
        preview.innerHTML=renderSteps(steps);
        edit.textContent=steps?'Editar passos':'Cadastrar passos';
        toggleEditor(false);
        if(current===v)drawItems();
        notify('Passos de validação salvos.');
      }catch(err){feedback.textContent=err.message}
      finally{save.disabled=cancel.disabled=input.disabled=false}
    };
  }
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
