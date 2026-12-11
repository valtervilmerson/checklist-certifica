import express from 'express';
import {randomUUID,randomBytes,createHash,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {readFileSync} from 'node:fs';
import path from 'node:path';

const root=import.meta.dirname;
export const catalog=JSON.parse(readFileSync(path.join(root,'catalog.json')));
const derive=promisify(scrypt);
const digest=s=>createHash('sha256').update(s).digest('hex');
const fail=(status,message)=>Object.assign(new Error(message),{status});
async function passwordHash(secret){
  if(typeof secret!=='string'||secret.length<10||secret.length>256) throw fail(400,'Use de 10 a 256 caracteres na senha.');
  const salt=randomBytes(16).toString('hex');
  return salt+'.'+(await derive(secret,salt,64)).toString('hex');
}
function field(value,max,label){
  if(typeof value!=='string'||!value.trim()||value.length>max) throw fail(400,'Confira '+label+'.');
  return value.trim();
}
function address(value){
  const email=field(value,254,'o e-mail').toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail(400,'E-mail inválido.');
  return email;
}
const issueQuery='SELECT i.*,u.name AS author FROM validation_issues i JOIN users_sbis u ON u.id=i.author_id';
export function createApp(db,secure=false){
  const app=express();
  app.disable('x-powered-by');
  app.use(express.json({limit:'32kb'}));
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(req.method==='POST'&&!req.is('application/json')) return res.sendStatus(415);
    next();
  });
  const cookie={httpOnly:true,secure,sameSite:'lax',path:'/'};
  const attempts=new Map();
  setInterval(()=>{for(const [key,a] of attempts) if(a.end<Date.now()) attempts.delete(key)},60000).unref();
  app.post(['/api/register','/api/login'],async(req,res)=>{
    const body=req.body||{};
    const email=address(body.email);
    let a=attempts.get(email);
    if(!a||a.end<Date.now()){a={count:0,end:Date.now()+900000};attempts.set(email,a)}
    if(++a.count>20) throw fail(429,'Muitas tentativas. Tente novamente em 15 minutos.');
    const secret=body.password;
    if(typeof secret!=='string'||!secret.length||secret.length>256) throw fail(400,'Confira a senha.');
    let user;
    if(req.path.endsWith('register')){
      const name=field(body.name,90,'o nome');
      const password=await passwordHash(secret);
      const r=await db.query('INSERT INTO users_sbis(id,name,email,password) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING id,name,role,password',[randomUUID(),name,email,password]);
      if(!r.rows.length) throw fail(409,'Já existe uma conta com esse e-mail.');
      user=r.rows[0];
    }else{
      const r=await db.query('SELECT * FROM users_sbis WHERE email=$1',[email]);
      user=r.rows[0];
      if(user?.reset_hash) return res.json({resetRequired:true});
      const [salt,stored]=user?.password.split('.')||['certifica','00'.repeat(64)];
      if(!timingSafeEqual(await derive(secret,salt,64),Buffer.from(stored,'hex'))||!user) throw fail(401,'E-mail ou senha incorretos.');
    }
    attempts.delete(email);
    const token=randomBytes(32).toString('hex');
    const session=await db.query(`INSERT INTO sessions_sbis SELECT $1,id,now()+interval '14 days' FROM
      (SELECT id FROM users_sbis WHERE id=$2 AND password=$3 AND reset_hash IS NULL FOR SHARE) u RETURNING user_id`,[digest(token),user.id,user.password]);
    if(!session.rows.length) throw fail(409,'As credenciais foram alteradas. Tente entrar novamente.');
    res.cookie('certifica',token,{...cookie,maxAge:14*86400000}).json({id:user.id,name:user.name,role:user.role});
  });
  app.post('/api/reset-password',async(req,res)=>{
    const email=address(req.body?.email);
    const code=field(req.body?.code,100,'o código de redefinição');
    const hash=digest(code);
    const match=await db.query('SELECT id FROM users_sbis WHERE email=$1 AND reset_hash=$2 AND reset_expires>now()',[email,hash]);
    if(!match.rows.length) throw fail(400,'Código inválido ou vencido. Solicite um novo ao administrador.');
    const password=await passwordHash(req.body.password);
    const result=await db.query('UPDATE users_sbis SET password=$1,reset_hash=NULL,reset_expires=NULL WHERE email=$2 AND reset_hash=$3 AND reset_expires>now() RETURNING id',[password,email,hash]);
    if(!result.rows.length) throw fail(409,'Código vencido ou já utilizado.');
    attempts.delete(email);
    res.json({ok:true});
  });
  app.get('/health',async(req,res)=>{await db.query('SELECT 1');res.json({ok:true})});
  app.use('/api',async(req,res,next)=>{
    const token=(req.headers.cookie||'').match(/(?:^|;\s*)certifica=([a-f0-9]{64})(?:;|$)/)?.[1];
    if(token){
      req.token=digest(token);
      const r=await db.query('SELECT u.id,u.name,u.role FROM sessions_sbis s JOIN users_sbis u ON u.id=s.user_id WHERE token=$1 AND expires>now() AND u.reset_hash IS NULL',[req.token]);
      req.user=r.rows[0];
    }
    if(!req.user) throw fail(401,'Entre para continuar.');
    next();
  });
  app.get('/api/me',(req,res)=>res.json(req.user));
  app.use('/api/admin',(req,res,next)=>{
    if(req.user.role!=='admin') throw fail(403,'Acesso exclusivo do administrador.');
    next();
  });
  app.get('/api/admin/users',async(req,res)=>{
    const r=await db.query('SELECT id,name,email,role,reset_hash IS NOT NULL AS pending FROM users_sbis ORDER BY lower(name),email');
    res.json(r.rows);
  });
  app.post('/api/admin/users/:id/reset',async(req,res)=>{
    const code=randomBytes(16).toString('base64url');
    await db.transaction(async q=>{
      const r=await q("UPDATE users_sbis SET reset_hash=$1,reset_expires=now()+interval '1 hour' WHERE id=$2 RETURNING id",[digest(code),req.params.id]);
      if(!r.rows.length) throw fail(404,'Usuário indisponível.');
      await q('DELETE FROM sessions_sbis WHERE user_id=$1',[req.params.id]);
    });
    res.json({code});
  });
  app.post('/api/logout',async(req,res)=>{await db.query('DELETE FROM sessions_sbis WHERE token=$1',[req.token]);res.clearCookie('certifica',cookie).json({ok:true})});
  app.get('/api/catalog',(req,res)=>res.json(catalog));
  app.get('/api/validations',async(req,res)=>{
    const r=await db.query(`SELECT v.*,EXISTS(SELECT 1 FROM members m WHERE m.validation_id=v.id AND m.user_id=$1) AS is_member,u.name AS author,count(*)::int AS total,
      count(*) FILTER(WHERE c.status NOT IN ('pending','retest'))::int AS reviewed,
      count(*) FILTER(WHERE c.status='retest')::int AS retests,
      count(*) FILTER(WHERE c.status='fail')::int AS failed,
      coalesce(jsonb_agg(jsonb_build_object('code',c.code,'note',c.note,'version',c.version,
        'status',c.status,'resolved',c.correction_resolved) ORDER BY c.code)
        FILTER(WHERE c.status IN ('fail','retest')),'[]'::jsonb) AS corrections,
      max(c.updated) AS last_review,
      (SELECT count(*)::int FROM members team WHERE team.validation_id=v.id) AS team_size
      FROM validations v JOIN users_sbis u ON u.id=v.owner JOIN checks c ON c.validation_id=v.id
      WHERE $2::boolean OR EXISTS
        (SELECT 1 FROM members m WHERE m.validation_id=v.id AND m.user_id=$1)
      GROUP BY v.id,u.name ORDER BY v.started DESC`,[req.user.id,req.user.role==='admin']);
    const groups=new Map(r.rows.map(v=>[v.id,[]]));
    const issues=await db.query(issueQuery+' WHERE i.validation_id=ANY($1::uuid[]) ORDER BY i.id DESC',[r.rows.map(v=>v.id)]);
    for(const issue of issues.rows) groups.get(issue.validation_id).push(issue);
    res.json(r.rows.map(v=>({...v,
      failures:v.corrections.filter(i=>i.status==='fail').map(({code,note,version})=>({code,note,version})),
      issues:groups.get(v.id)
    })));
  });
  app.post('/api/validations',async(req,res)=>{
    const title=field(req.body?.title,120,'o nome da validação');
    const id=randomUUID();
    await db.transaction(async q=>{
      await q('INSERT INTO validations(id,title,owner,ngs2) VALUES($1,$2,$3,true)',[id,title,req.user.id]);
      await q('INSERT INTO members VALUES($1,$2)',[id,req.user.id]);
      await q('INSERT INTO checks(validation_id,code) SELECT $1,unnest($2::text[])',[id,catalog.map(i=>i.id)]);
    });
    res.status(201).json({id});
  });
  app.use('/api/validations/:id',async(req,res,next)=>{
    if(!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(req.params.id)) throw fail(404,'Validação indisponível.');
    const adminView=req.user.role==='admin'&&(req.method==='GET'||(req.method==='POST'&&
      ['/adjust','/correction-status','/issue-status','/rename','/share','/remove-member','/delete'].includes(req.path)));
    const r=await db.query(`SELECT v.*,m.user_id IS NULL AS read_only FROM validations v
      LEFT JOIN members m ON m.validation_id=v.id AND m.user_id=$2
      WHERE v.id=$1 AND (m.user_id IS NOT NULL OR $3::boolean)`,[req.params.id,req.user.id,adminView]);
    if(!r.rows[0]) throw fail(404,'Validação indisponível.');
    req.validation=r.rows[0];next();
  });
  app.get('/api/validations/:id',async(req,res)=>{
    const id=req.validation.id;
    const items=await db.query(`SELECT c.*,u.name AS author,coalesce(s.steps,'') AS steps,
      coalesce(s.version,0) AS steps_version FROM checks c
      LEFT JOIN users_sbis u ON u.id=c.editor LEFT JOIN requirement_steps s ON s.code=c.code
      WHERE validation_id=$1 ORDER BY c.code`,[id]);
    const members=await db.query('SELECT u.id,u.name,CASE WHEN $2::boolean THEN u.email END AS email FROM users_sbis u JOIN members m ON m.user_id=u.id WHERE validation_id=$1 ORDER BY u.name,u.id',[id,req.user.role==='admin']);
    const issues=await db.query(issueQuery+' WHERE i.validation_id=$1 ORDER BY i.id DESC',[id]);
    res.json({...req.validation,issues:issues.rows,items:items.rows,members:members.rows});
  });
  app.post('/api/validations/:id/:action',async(req,res)=>{
    const {id,owner}=req.validation;
    await db.transaction(async q=>{
      const {rows:[v]}=await q('SELECT ended FROM validations WHERE id=$1 FOR UPDATE',[id]);
      if(!v) throw fail(404,'Validação indisponível.');
      const action=req.params.action;
      const admin=req.user.role==='admin';
      if(action==='delete'){
        if(!admin) throw fail(403,'Acesso exclusivo do administrador.');
        await q('DELETE FROM validation_issues WHERE validation_id=$1',[id]);
        await q('DELETE FROM checks WHERE validation_id=$1',[id]);
        await q('DELETE FROM members WHERE validation_id=$1',[id]);
        await q('DELETE FROM validations WHERE id=$1',[id]);
        return;
      }
      if(action==='rename'||action==='remove-member'){
        if(!admin) throw fail(403,'Acesso exclusivo do administrador.');
        if(action==='rename'){
          await q('UPDATE validations SET title=$1 WHERE id=$2',[field(req.body?.title,120,'o título da validação'),id]);
        }else{
          const memberId=field(req.body?.memberId,36,'o participante').toLowerCase();
          if(memberId===owner) throw fail(409,'O responsável deve permanecer na equipe.');
          await q('DELETE FROM members WHERE validation_id=$1 AND user_id::text=$2',[id,memberId]);
        }
        return;
      }
      if(action==='share'){
        if(!admin&&owner!==req.user.id) throw fail(403,'Apenas o responsável ou um administrador pode adicionar participantes.');
        if(v.ended&&!admin) throw fail(409,'Esta validação foi encerrada.');
        const u=await q('SELECT id FROM users_sbis WHERE email=$1',[address(req.body?.email)]);
        if(!u.rows.length) throw fail(404,'Peça à pessoa para criar uma conta com esse e-mail.');
        await q('INSERT INTO members VALUES($1,$2) ON CONFLICT DO NOTHING',[id,u.rows[0].id]);
        return;
      }
      if(action==='correction-status'||action==='issue-status'){
        if(!admin) throw fail(403,'Acesso exclusivo do administrador.');
        if(action==='issue-status'){
          const {issueId,status}=req.body||{};
          if(!Number.isSafeInteger(issueId)||!['pending','corrected'].includes(status)) throw fail(400,'Situação do relato inválida.');
          const r=await q('UPDATE validation_issues SET status=$1 WHERE validation_id=$2 AND id=$3 RETURNING id',[status,id,issueId]);
          if(!r.rows.length) throw fail(404,'Relato indisponível.');
        }else{
          const {code,version,resolved}=req.body||{};
          if(typeof code!=='string'||!Number.isInteger(version)||typeof resolved!=='boolean') throw fail(400,'Requisito inválido.');
          const r=await q(`UPDATE checks SET correction_resolved=$1,version=version+1
            WHERE validation_id=$2 AND code=$3 AND version=$4 AND status IN ('fail','retest') RETURNING code`,[resolved,id,code,version]);
          if(!r.rows.length) throw fail(409,'A revisão mudou. Atualize o relatório.');
        }
        return;
      }
      if(!(admin&&action==='adjust')){
        const member=await q('SELECT 1 FROM members WHERE validation_id=$1 AND user_id=$2',[id,req.user.id]);
        if(!member.rows.length) throw fail(404,'Validação indisponível.');
      }
      if(action==='forward'){
        const {issueId,ticket}=req.body||{};
        if(!Number.isSafeInteger(issueId)) throw fail(400,'Relato inválido.');
        const r=await q('UPDATE validation_issues SET ticket=$1 WHERE validation_id=$2 AND id=$3 AND ticket IS NULL RETURNING id',[field(ticket,240,'a referência do chamado'),id,issueId]);
        if(!r.rows.length) throw fail(409,'Relato indisponível para encaminhamento. Atualize a página.');
        return;
      }
      if(v.ended) throw fail(409,'Esta validação foi encerrada.');
      if(action==='adjust'){
        if(req.user.role!=='admin') throw fail(403,'Apenas administradores podem sinalizar ajustes.');
        const {code,version}=req.body||{};
        if(typeof code!=='string'||!Number.isInteger(version)) throw fail(400,'Requisito inválido.');
        const r=await q("UPDATE checks SET status='retest',editor=$1,updated=now(),version=version+1 WHERE validation_id=$2 AND code=$3 AND status='fail' AND NOT correction_resolved AND version=$4 RETURNING code",[req.user.id,id,code,version]);
        if(!r.rows.length) throw fail(409,'A revisão mudou. Atualize o relatório.');
      }else if(action==='issue'){
        const input=req.body||{};
        const optional=(key,max)=>input[key]==null||input[key]===''?'':field(input[key],max,key);
        const evidence=optional('evidence',2000);
        if(evidence&&!/^https?:\/\//i.test(evidence)) throw fail(400,'Informe um link HTTP ou HTTPS.');
        await q(`INSERT INTO validation_issues(validation_id,author_id,title,description,module,steps,expected,evidence)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,req.user.id,field(input.title,160,'o título'),field(input.description,4000,'a descrição'),optional('module',160),optional('steps',4000),optional('expected',4000),evidence]);
      }else if(action==='item'){
        const {code,status,note,version}=req.body||{};
        if(!['pending','pass','fail','na'].includes(status)||typeof note!=='string'||note.length>4000||!Number.isInteger(version)) throw fail(400,'Resposta inválida.');
        if(status==='na'&&!note.trim()) throw fail(400,'Descreva o motivo da inaplicabilidade.');
        const r=await q(`UPDATE checks SET status=$1,note=$2,editor=$3,updated=now(),version=version+1,
          correction_resolved=(correction_resolved AND status='fail' AND $1='fail')
          WHERE validation_id=$4 AND code=$5 AND version=$6 RETURNING code`,[status,note.trim(),req.user.id,id,code,version]);
        if(!r.rows.length) throw fail(409,'O item foi atualizado. Feche e reabra o requisito para revisar a versão atual.');
      }else if(action==='steps'){
        const {code,steps,version}=req.body||{};
        if(typeof steps!=='string'||steps.length>8000||!Number.isSafeInteger(version)||version<0)
          throw fail(400,'Confira os passos de validação.');
        const item=await q('SELECT 1 FROM checks WHERE validation_id=$1 AND code=$2',[id,code]);
        if(!item.rows.length) throw fail(404,'Requisito fora desta validação.');
        const args=[code,steps.trim()];
        const saved=version===0
          ?await q('INSERT INTO requirement_steps(code,steps,version) VALUES($1,$2,1) ON CONFLICT DO NOTHING RETURNING version',args)
          :await q('UPDATE requirement_steps SET steps=$2,version=version+1 WHERE code=$1 AND version=$3 RETURNING version',[...args,version]);
        if(!saved.rows.length) throw fail(409,'Outra pessoa atualizou estes passos. Feche e reabra para consultar a versão atual.');
      }else{
        if(owner!==req.user.id) throw fail(403,'Apenas quem criou a validação pode fazer isso.');
        if(action==='finish'){
          const pending=await q("SELECT 1 FROM checks WHERE validation_id=$1 AND status IN ('pending','retest') LIMIT 1",[id]);
          if(pending.rows.length) throw fail(409,'Revise os itens pendentes antes de encerrar.');
          await q('UPDATE validations SET ended=now() WHERE id=$1',[id]);
        }else throw fail(404,'Ação indisponível.');
      }
    });
    res.json({ok:true});
  });
  app.get('/referencia.pdf',(req,res)=>res.sendFile(path.join(root,'Requisitos_Certificacao_SBIS_PEP_ClinicaAmbulatorio_V5.2.pdf')));
  app.get('/markdown-it.js',(req,res)=>res.sendFile(path.join(root,'node_modules/markdown-it/dist/markdown-it.min.js')));
  app.use(express.static(path.join(root,'public')));
  app.use((err,req,res,next)=>{
    const status=err.status||500;
    if(status===500) console.error('Erro de aplicação',err.code||err.name);
    res.status(status).json({error:status>=500?'Falha ao acessar o sistema. Tente novamente.':err.message});
  });
  return app;
}
