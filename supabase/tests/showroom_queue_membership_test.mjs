import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Capture the actual route's SQL so the same queue predicates can be tested in PostgreSQL.
const dir=fs.mkdtempSync(join(tmpdir(),'woodland-queue-'));
try {
  const base=new URL('../functions/woodland-management/',import.meta.url);
  fs.copyFileSync(new URL('sales-access.ts',base),join(dir,'sales-access.ts'));
  fs.writeFileSync(join(dir,'showroom.ts'),fs.readFileSync(new URL('showroom.ts',base),'utf8')
    .replace('import { createClient } from "npm:@supabase/supabase-js@2.57.0";','const createClient=()=>{throw Error("Unexpected storage call")};'));
  const {showroom}=await import(pathToFileURL(join(dir,'showroom.ts')));
  const url=new URL('https://example.invalid/?view=frames');
  let captured;
  const reply=await showroom(new Request(url),url,'showroom_orders',{id:'qa',role:'owner'},async(sql)=>{
    if(sql.includes('count(*)::int total')) return [{total:0}];
    captured=sql;return [];
  },(data,status=200)=>Response.json(data,{status}),'https://example.invalid');
  assert.equal(reply.status,200);
  const predicate=captured.match(/and (case \$3[\s\S]*?else true end)\s+and \(\$4/)[1];
  assert.match(predicate,/when 'frames' then[\s\S]+?in \('draft','received','pending'\)/);
  assert.match(predicate,/when 'fabric' then[\s\S]+?in \('draft','received','pending'\)/);
  // Fictional orders use unfinished work flags even as their overall stages change.
  const sql=`with fixtures(label,sales_type,status,operational_status,fabrication_status,frame_work_status,fabric_required,fabric_bought,payment_arrangement,expected) as (
    values
    ('received','custom','confirmed','received','pending','pending',true,false,'deposit',array['all','fabric','frames']),
    ('pending','custom','confirmed','pending','pending','in_progress',true,false,'deposit',array['all','fabric','frames']),
    ('pending fabrication','custom','confirmed','production','pending','pending',true,false,'deposit',array['all','production']),
    ('in fabrication','custom','confirmed','production','in_progress','pending',true,false,'deposit',array['all','fabrication']),
    ('ready with stale flags','custom','draft','ready','pending','pending',true,false,'deposit',array['all','ready']),
    ('delivered with stale flags','custom','Delivered','ready','pending','pending',true,false,'deposit',array['all','delivered']),
    ('cancelled','custom','cancelled','production','pending','pending',true,false,'deposit',array['all']),
    ('deferred on hold','deferred','confirmed','pending','not_required','pending',true,false,'deposit',array['all']),
    ('completed prep','custom','confirmed','pending','pending','completed',true,true,'deposit',array['all']),
    ('legacy in production',null,'in production',null,null,'pending',true,false,'deposit',array['all','production']),
    ('installment ready','custom','confirmed','ready','completed','pending',true,false,'installments',array['all','installments','ready'])
  ), queues(v) as (values ('all'),('fabric'),('frames'),('production'),('fabrication'),('ready'),('installments'),('delivered')),
  tested as (select o.label,o.expected,array_agg(q.v order by q.v) filter (where ${predicate.replaceAll('$3','q.v')}) actual
  from fixtures o cross join queues q group by o.label,o.expected)
  select label, expected, actual, actual=(select array_agg(x order by x) from unnest(expected) x) as pass from tested order by label;`;
  if(process.argv.includes('--sql')) console.log(sql);else console.log('PASS: actual route contains lifecycle-aware preparation queue filters');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
