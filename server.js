import pg from 'pg';
import {readFileSync} from 'node:fs';
import {createApp} from './app.js';
if(!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL com a conexão do Neon.');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:8,connectionTimeoutMillis:15000});
await pool.query(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
const db={
  query:(sql,args)=>pool.query(sql,args),
  async transaction(work){
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      await work((sql,args)=>client.query(sql,args));
      await client.query('COMMIT');
    }catch(err){await client.query('ROLLBACK');throw err}
    finally{client.release()}
  }
};
const port=process.env.PORT||3000;
const server=createApp(db,process.env.NODE_ENV==='production'||Boolean(process.env.RAILWAY_ENVIRONMENT)).listen(port,'0.0.0.0',()=>console.log('Certifica disponível na porta '+port));
process.on('SIGTERM',()=>server.close(()=>pool.end()));
